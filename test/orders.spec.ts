import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { PackageTest } from "../src/master-data/entities/package-test.entity.js";
import { Package } from "../src/master-data/entities/package.entity.js";
import { SampleType } from "../src/master-data/entities/sample-type.entity.js";
import { Test as LabTest } from "../src/master-data/entities/test.entity.js";
import {
  createTestingApp,
  dataOf,
  errorOf,
  httpServer,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

interface OrderItemRow {
  id: string;
  testId: string | null;
  packageId: string | null;
  price: string;
  discount: string;
  netAmount: string;
  status: string;
  test: { id: string; name: string } | null;
}

interface OrderRow {
  id: string;
  orderNumber: string;
  branchId: string;
  patientId: string;
  visitId: string;
  status: string;
  priority: string;
  totalAmount: string;
  discountAmount: string;
  netAmount: string;
  version: number;
  items: OrderItemRow[];
}

/**
 * Phase 8 — orders (docs/PHASES.md §14).
 *
 * The phase's central requirement is that an order's pricing stops depending
 * on master data the moment it is placed, so a good proportion of what
 * follows repricies or retires a test *after* ordering it and checks that
 * nothing moved.
 *
 * Driven through HTTP against real PostgreSQL. Both matter here: the totals
 * are summed by the database in NUMERIC and `order_items.net_amount` is a
 * generated column, so a mocked database would be testing arithmetic this
 * code deliberately does not do.
 */
describe("orders", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let beta: TenantFixture;
  let token: string;
  let betaToken: string;

  beforeAll(async () => {
    const moduleRef = await createTestingApp();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix("api", { exclude: ["health"] });
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();

    dataSource = moduleRef.get(DataSource);
    passwords = moduleRef.get(PasswordService);
  });

  afterAll(async () => {
    await app.close();
  });

  const login = async (fixture: TenantFixture) => {
    const response = await request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email: fixture.user.email, password: fixture.password })
      .expect(200);
    return dataOf<TokenResponse>(response).accessToken;
  };

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  /**
   * A test in the catalogue, at a known price.
   *
   * It names a specimen type because an orderable test has to: a test that
   * needs a specimen and names none is refused at order placement
   * (`docs/DATABASE.md` §11.1), and every case in this file places orders.
   * This spec is about money and the order lifecycle, so the specimen is
   * fixture scaffolding rather than its subject — `samples.spec.ts` owns the
   * planning rules.
   */
  const seedTest = async (fixture: TenantFixture, name: string, code: string, price: string) =>
    dataSource.getRepository(LabTest).save({
      tenantId: fixture.tenant.id,
      departmentId: fixture.department.id,
      name,
      code,
      price,
      sampleTypeId: sampleTypeOf(fixture),
      status: "ACTIVE" as const,
      version: 1,
    });

  /** One specimen type per laboratory, seeded in `beforeEach`. */
  const sampleTypes = new Map<string, string>();
  const sampleTypeOf = (fixture: TenantFixture) => sampleTypes.get(fixture.tenant.id) ?? null;

  const seedSampleType = async (fixture: TenantFixture) => {
    const row = await dataSource.getRepository(SampleType).save({
      tenantId: fixture.tenant.id,
      name: "Serum",
      code: "SERUM",
      status: "ACTIVE" as const,
    });
    sampleTypes.set(fixture.tenant.id, row.id);
  };

  /** A package at a known price, containing the given tests. */
  const seedPackage = async (
    fixture: TenantFixture,
    name: string,
    code: string,
    price: string,
    testIds: readonly string[],
  ) => {
    const bundle = await dataSource.getRepository(Package).save({
      tenantId: fixture.tenant.id,
      name,
      code,
      price,
      status: "ACTIVE" as const,
    });
    await dataSource
      .getRepository(PackageTest)
      .save(
        testIds.map((testId) => ({ tenantId: fixture.tenant.id, packageId: bundle.id, testId })),
      );
    return bundle;
  };

  let patientId: string;
  let visitId: string;
  let cbc: LabTest;
  let lipid: LabTest;

  const registerPatientAndVisit = async (t: string) => {
    const patient = await request(httpServer(app))
      .post("/api/v1/patients")
      .set(auth(t))
      .send({ firstName: "Ramesh", lastName: "Kumar", gender: "MALE" })
      .expect(201);
    const pid = dataOf<{ id: string }>(patient).id;

    const visit = await request(httpServer(app))
      .post("/api/v1/visits")
      .set(auth(t))
      .send({ patientId: pid })
      .expect(201);

    return { patientId: pid, visitId: dataOf<{ id: string }>(visit).id };
  };

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    token = await login(alpha);
    betaToken = await login(beta);

    sampleTypes.clear();
    await seedSampleType(alpha);
    await seedSampleType(beta);

    cbc = await seedTest(alpha, "Complete Blood Count", "CBC", "300.00");
    lipid = await seedTest(alpha, "Lipid Profile", "LIPID", "500.00");

    ({ patientId, visitId } = await registerPatientAndVisit(token));
  });

  const placeOrder = async (
    body: Record<string, unknown>,
    t: string = token,
    expectStatus = 201,
  ): Promise<OrderRow> => {
    const response = await request(httpServer(app))
      .post("/api/v1/orders")
      .set(auth(t))
      .send({ visitId, ...body })
      .expect(expectStatus);
    return dataOf<OrderRow>(response);
  };

  describe("placing an order", () => {
    it("assigns a branch-scoped order number and derives patient and branch from the visit", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });

      expect(order.orderNumber).toMatch(/^\d{7}$/);
      expect(order.patientId).toBe(patientId);
      expect(order.branchId).toBe(alpha.branch.id);
      expect(order.visitId).toBe(visitId);
      expect(order.status).toBe("CONFIRMED");
      expect(order.priority).toBe("ROUTINE");
    });

    it("totals the lines in the database", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }, { testId: lipid.id }] });

      expect(order.totalAmount).toBe("800.00");
      expect(order.discountAmount).toBe("0.00");
      expect(order.netAmount).toBe("800.00");
    });

    it("applies a per-line discount and nets it off", async () => {
      const order = await placeOrder({
        items: [{ testId: cbc.id, discount: "50.00" }, { testId: lipid.id }],
      });

      expect(order.totalAmount).toBe("800.00");
      expect(order.discountAmount).toBe("50.00");
      expect(order.netAmount).toBe("750.00");

      const line = order.items.find((item) => item.testId === cbc.id);
      expect(line?.netAmount).toBe("250.00");
    });

    it("keeps two decimal places exactly, where a float would not", async () => {
      // 0.1 + 0.2 is the canonical double-precision failure. Through NUMERIC
      // it is 0.30 and nothing else.
      const cheap = await seedTest(alpha, "Cheap", "CHEAP", "0.10");
      const cheaper = await seedTest(alpha, "Cheaper", "CHEAPER", "0.20");

      const order = await placeOrder({ items: [{ testId: cheap.id }, { testId: cheaper.id }] });

      expect(order.netAmount).toBe("0.30");
    });

    it("refuses an order with no lines", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [] })
        .expect(400);

      expect(errorOf(response).code).toBe("VALIDATION_FAILED");
    });

    it("refuses a line naming both a test and a package", async () => {
      const bundle = await seedPackage(alpha, "Health Check", "HC", "700.00", [cbc.id]);

      const response = await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ testId: lipid.id, packageId: bundle.id }] })
        .expect(400);

      expect(errorOf(response).message).toContain("either a test or a package");
    });

    it("refuses an order against a visit that is no longer open", async () => {
      await request(httpServer(app))
        .put(`/api/v1/visits/${visitId}/status`)
        .set(auth(token))
        .send({ status: "CANCELLED" })
        .expect(200);

      const response = await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ testId: cbc.id }] })
        .expect(409);

      expect(errorOf(response).message).toContain("cancelled");
    });

    it("treats a replayed client-minted id as the same order", async () => {
      const id = "44444444-4444-4444-8444-444444444444";
      const first = await placeOrder({ id, items: [{ testId: cbc.id }] });
      const replay = await placeOrder({ id, items: [{ testId: cbc.id }] });

      expect(replay.orderNumber).toBe(first.orderNumber);
      expect(replay.items).toHaveLength(1);
    });
  });

  describe("the price snapshot", () => {
    it("does not follow a later change to the catalogue price", async () => {
      // The requirement docs/PHASES.md §14 states outright.
      const order = await placeOrder({ items: [{ testId: cbc.id }] });
      expect(order.netAmount).toBe("300.00");

      await request(httpServer(app))
        .patch(`/api/v1/tests/${cbc.id}`)
        .set(auth(token))
        .send({ price: "999.00" })
        .expect(200);

      const reread = await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}`)
        .set(auth(token))
        .expect(200);

      expect(dataOf<OrderRow>(reread).netAmount).toBe("300.00");
      expect(dataOf<OrderRow>(reread).items[0]?.price).toBe("300.00");
    });

    it("refuses to order a test that has been retired", async () => {
      await request(httpServer(app))
        .put(`/api/v1/tests/${cbc.id}/status`)
        .set(auth(token))
        .send({ status: "INACTIVE" })
        .expect(200);

      const response = await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ testId: cbc.id }] })
        .expect(409);

      expect(errorOf(response).message).toContain("retired");
    });

    it("keeps an already-placed order intact when its test is retired afterwards", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });

      await request(httpServer(app))
        .put(`/api/v1/tests/${cbc.id}/status`)
        .set(auth(token))
        .send({ status: "INACTIVE" })
        .expect(200);

      const reread = await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}`)
        .set(auth(token))
        .expect(200);

      expect(dataOf<OrderRow>(reread).items).toHaveLength(1);
      expect(dataOf<OrderRow>(reread).netAmount).toBe("300.00");
    });
  });

  describe("packages", () => {
    it("charges the package price once and records the tests it contained", async () => {
      const bundle = await seedPackage(alpha, "Health Check", "HC", "700.00", [cbc.id, lipid.id]);

      const order = await placeOrder({ items: [{ packageId: bundle.id }] });

      // One charge line plus one line per test: the price is on the bundle,
      // the contents are recorded so Phases 10 and 11 know what to do.
      expect(order.items).toHaveLength(3);
      expect(order.netAmount).toBe("700.00");

      const charge = order.items.find((item) => item.testId === null);
      expect(charge?.price).toBe("700.00");

      const contained = order.items.filter((item) => item.testId !== null);
      expect(contained.map((item) => item.price)).toEqual(["0.00", "0.00"]);
      expect(contained.every((item) => item.packageId === bundle.id)).toBe(true);
    });

    it("does not acquire a test added to the package after the order was placed", async () => {
      const bundle = await seedPackage(alpha, "Health Check", "HC", "700.00", [cbc.id]);
      const order = await placeOrder({ items: [{ packageId: bundle.id }] });
      expect(order.items).toHaveLength(2);

      // The package gains a test tomorrow.
      await dataSource.getRepository(PackageTest).save({
        tenantId: alpha.tenant.id,
        packageId: bundle.id,
        testId: lipid.id,
      });

      const reread = await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}`)
        .set(auth(token))
        .expect(200);

      expect(dataOf<OrderRow>(reread).items).toHaveLength(2);
    });

    it("refuses a package whose test is already on the order, and says which", async () => {
      const bundle = await seedPackage(alpha, "Health Check", "HC", "700.00", [cbc.id, lipid.id]);

      const response = await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ testId: cbc.id }, { packageId: bundle.id }] })
        .expect(409);

      expect(errorOf(response).message).toContain("Complete Blood Count");
      expect(errorOf(response).message).toContain("Health Check");
    });

    it("refuses an empty package", async () => {
      const bundle = await seedPackage(alpha, "Empty", "EMPTY", "100.00", []);

      const response = await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ packageId: bundle.id }] })
        .expect(409);

      expect(errorOf(response).message).toContain("no tests");
    });
  });

  describe("duplicate prevention", () => {
    it("refuses the same test twice in one request", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ testId: cbc.id }, { testId: cbc.id }] })
        .expect(409);

      expect(errorOf(response).message).toContain("already on this order");
    });

    it("refuses a test already added by an earlier request", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });

      await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/items`)
        .set(auth(token))
        .send({ items: [{ testId: cbc.id }] })
        .expect(409);
    });

    it("allows the same test on a different order", async () => {
      await placeOrder({ items: [{ testId: cbc.id }] });

      const second = await placeOrder({ items: [{ testId: cbc.id }] });

      expect(second.items).toHaveLength(1);
    });
  });

  describe("changing an order", () => {
    it("adds lines and re-totals", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });

      const response = await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/items`)
        .set(auth(token))
        .send({ items: [{ testId: lipid.id, discount: "100.00" }] })
        .expect(201);

      const updated = dataOf<OrderRow>(response);
      expect(updated.items).toHaveLength(2);
      expect(updated.totalAmount).toBe("800.00");
      expect(updated.discountAmount).toBe("100.00");
      expect(updated.netAmount).toBe("700.00");
    });

    it("cancelling a line reduces what is owed but keeps the line", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }, { testId: lipid.id }] });
      const line = order.items.find((item) => item.testId === lipid.id);

      const response = await request(httpServer(app))
        .put(`/api/v1/orders/${order.id}/items/${line?.id ?? ""}/status`)
        .set(auth(token))
        .send({ status: "CANCELLED" })
        .expect(200);

      const updated = dataOf<OrderRow>(response);
      expect(updated.netAmount).toBe("300.00");
      // Still there — the record that it was ordered and withdrawn.
      expect(updated.items).toHaveLength(2);
    });

    it("cancelling a package's charge withdraws the tests it paid for", async () => {
      const bundle = await seedPackage(alpha, "Health Check", "HC", "700.00", [cbc.id, lipid.id]);
      const order = await placeOrder({ items: [{ packageId: bundle.id }] });
      const charge = order.items.find((item) => item.testId === null);

      const response = await request(httpServer(app))
        .put(`/api/v1/orders/${order.id}/items/${charge?.id ?? ""}/status`)
        .set(auth(token))
        .send({ status: "CANCELLED" })
        .expect(200);

      const updated = dataOf<OrderRow>(response);
      expect(updated.netAmount).toBe("0.00");
      expect(updated.items.every((item) => item.status === "CANCELLED")).toBe(true);
    });

    it("changes a line's discount and re-totals", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });
      const line = order.items[0];

      const response = await request(httpServer(app))
        .patch(`/api/v1/orders/${order.id}/items/${line?.id ?? ""}`)
        .set(auth(token))
        .send({ discount: "25.50" })
        .expect(200);

      expect(dataOf<OrderRow>(response).netAmount).toBe("274.50");
    });

    it("refuses a discount larger than the line it applies to", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });
      const line = order.items[0];

      const response = await request(httpServer(app))
        .patch(`/api/v1/orders/${order.id}/items/${line?.id ?? ""}`)
        .set(auth(token))
        .send({ discount: "400.00" })
        .expect(400);

      expect(errorOf(response).message).toContain("cannot exceed the price");
    });

    it("refuses a discount that is not a two-decimal amount", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });

      await request(httpServer(app))
        .patch(`/api/v1/orders/${order.id}/items/${order.items[0]?.id ?? ""}`)
        .set(auth(token))
        .send({ discount: "10.005" })
        .expect(400);
    });

    it("refuses an update made against a stale version", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });

      await request(httpServer(app))
        .patch(`/api/v1/orders/${order.id}`)
        .set(auth(token))
        .send({ priority: "URGENT", expectedVersion: order.version })
        .expect(200);

      await request(httpServer(app))
        .patch(`/api/v1/orders/${order.id}`)
        .set(auth(token))
        .send({ priority: "STAT", expectedVersion: order.version })
        .expect(409);
    });
  });

  describe("order status", () => {
    it("moves through its lifecycle and refuses an impossible transition", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });

      await request(httpServer(app))
        .put(`/api/v1/orders/${order.id}/status`)
        .set(auth(token))
        .send({ status: "IN_PROGRESS" })
        .expect(200);

      await request(httpServer(app))
        .put(`/api/v1/orders/${order.id}/status`)
        .set(auth(token))
        .send({ status: "COMPLETED" })
        .expect(200);

      // Completed is terminal: the results were reported.
      await request(httpServer(app))
        .put(`/api/v1/orders/${order.id}/status`)
        .set(auth(token))
        .send({ status: "IN_PROGRESS" })
        .expect(400);
    });

    it("will not cancel through the status route — that is a separate permission", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });

      await request(httpServer(app))
        .put(`/api/v1/orders/${order.id}/status`)
        .set(auth(token))
        .send({ status: "CANCELLED" })
        .expect(400);
    });

    it("cancels an order without erasing what it was worth", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }, { testId: lipid.id }] });

      const response = await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set(auth(token))
        .expect(200);

      const cancelled = dataOf<OrderRow>(response);
      expect(cancelled.status).toBe("CANCELLED");
      // The lines and the totals stand: this is a record of something asked
      // for and withdrawn, not of nothing.
      expect(cancelled.netAmount).toBe("800.00");
      expect(cancelled.items.every((item) => item.status === "PENDING")).toBe(true);
    });

    it("refuses to change a cancelled order", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });
      await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set(auth(token))
        .expect(200);

      await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/items`)
        .set(auth(token))
        .send({ items: [{ testId: lipid.id }] })
        .expect(409);
    });
  });

  describe("the list", () => {
    interface ListRow extends OrderRow {
      tests: { name: string }[];
      lines: { total: number; reported: number };
      bill?: { id: string; status: string; balanceAmount: string } | null;
    }
    const get = (path: string, query: object = {}, as = token) =>
      request(httpServer(app)).get(`/api/v1/orders${path}`).query(query).set(auth(as));
    const listed = async (query: object = {}, as = token) =>
      dataOf<ListRow[]>(await get("", query, as).expect(200));

    /** This laboratory's owner of the token, also allowed to read and make bills. */
    const billing = async () => {
      const clerk = await seedTenant(dataSource, passwords, "CLERK", [
        "patient:create",
        "visit:create",
        "order:create",
        "order:read",
        "billing:read",
        "billing:create",
      ]);
      await seedSampleType(clerk);
      const test = await seedTest(clerk, "CBC", "CBC", "300.00");
      const as = await login(clerk);
      const place = async () => {
        const visit = await registerPatientAndVisit(as);
        const response = await request(httpServer(app))
          .post("/api/v1/orders")
          .set(auth(as))
          .send({ visitId: visit.visitId, items: [{ testId: test.id }] })
          .expect(201);
        return dataOf<OrderRow>(response);
      };
      return { as, place };
    };

    it("names the tests and counts what is reported", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }, { testId: lipid.id }] });
      await dataSource.query(
        "UPDATE order_items SET status = 'COMPLETED' WHERE order_id = $1 AND test_id = $2",
        [order.id, cbc.id],
      );

      const [row] = await listed();
      expect(row?.tests).toHaveLength(2);
      expect(row?.lines).toEqual({ total: 2, reported: 1 });
    });

    it("counts each status, whichever one is being shown", async () => {
      const first = await placeOrder({ items: [{ testId: cbc.id }] });
      await placeOrder({ items: [{ testId: lipid.id }] });
      await request(httpServer(app))
        .post(`/api/v1/orders/${first.id}/cancel`)
        .set(auth(token))
        .expect(200);

      const summary = dataOf(await get("/summary", { status: "CANCELLED" }).expect(200));
      expect(summary).toEqual({
        total: 2,
        counts: { CONFIRMED: 1, IN_PROGRESS: 0, COMPLETED: 0, CANCELLED: 1 },
      });
      expect(await listed({ status: "CANCELLED" })).toHaveLength(1);
      expect(dataOf(await get("/summary", {}, betaToken).expect(200))).toMatchObject({ total: 0 });
    });

    it("puts urgent cases first, and pages without repeating a row", async () => {
      const routine = await placeOrder({ items: [{ testId: cbc.id }] });
      const stat = await placeOrder({ items: [{ testId: cbc.id }], priority: "STAT" });

      const ids = async (query: object) => (await listed(query)).map((row) => row.id);
      expect(await ids({ sort: "URGENT" })).toEqual([stat.id, routine.id]);
      expect(await ids({ sort: "OLDEST" })).toEqual([routine.id, stat.id]);
      expect(await ids({})).toEqual([stat.id, routine.id]);
      expect(await ids({ sort: "URGENT", pageSize: 1, page: 2 })).toEqual([routine.id]);
    });

    it("finds a case by the patient's phone number", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });
      await dataSource.query("UPDATE patients SET phone = '98765 43210' WHERE id = $1", [
        order.patientId,
      ]);

      expect(await listed({ search: "+91 9876543210" })).toHaveLength(1);
      expect(await listed({ search: "9999999999" })).toHaveLength(0);
    });

    it("states the bill, and filters by it, for a caller who may read bills", async () => {
      const { as, place } = await billing();
      const billed = await place();
      const unbilled = await place();
      await request(httpServer(app))
        .post("/api/v1/invoices")
        .set(auth(as))
        .send({ orderId: billed.id })
        .expect(201);

      const rows = await listed({}, as);
      expect(rows.find((row) => row.id === billed.id)?.bill).toMatchObject({
        status: "ISSUED",
        balanceAmount: "300.00",
      });
      expect(rows.find((row) => row.id === unbilled.id)?.bill).toBeNull();
      expect((await listed({ bill: "DUE" }, as)).map((row) => row.id)).toEqual([billed.id]);
      expect((await listed({ bill: "NONE" }, as)).map((row) => row.id)).toEqual([unbilled.id]);
    });

    it("says nothing about bills to a caller who may not read them", async () => {
      const reader = await seedTenant(dataSource, passwords, "READER", ["order:read"]);
      const as = await login(reader);
      await get("", { bill: "DUE" }, as).expect(403);
      await get("/summary", { bill: "NONE" }, as).expect(403);
    });
  });

  describe("isolation", () => {
    it("never lists another laboratory's orders", async () => {
      await placeOrder({ items: [{ testId: cbc.id }] });

      const response = await request(httpServer(app))
        .get("/api/v1/orders")
        .set(auth(betaToken))
        .expect(200);

      expect(dataOf<OrderRow[]>(response)).toHaveLength(0);
    });

    it("another laboratory's order is 404, never 403", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });

      await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}`)
        .set(auth(betaToken))
        .expect(404);
    });

    it("refuses an order for another laboratory's visit", async () => {
      const theirs = await registerPatientAndVisit(betaToken);

      await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId: theirs.visitId, items: [{ testId: cbc.id }] })
        .expect(404);
    });

    it("refuses a line naming another laboratory's test", async () => {
      const theirTest = await seedTest(beta, "Theirs", "THEIRS", "100.00");

      await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ testId: theirTest.id }] })
        .expect(404);
    });

    it("filters the list to the patient asked for", async () => {
      await placeOrder({ items: [{ testId: cbc.id }] });
      const other = await registerPatientAndVisit(token);
      await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId: other.visitId, items: [{ testId: lipid.id }] })
        .expect(201);

      const response = await request(httpServer(app))
        .get("/api/v1/orders")
        .query({ patientId })
        .set(auth(token))
        .expect(200);

      expect(dataOf<OrderRow[]>(response)).toHaveLength(1);
    });
  });

  describe("authorisation", () => {
    it("refuses placing an order without order:create", async () => {
      const reader = await seedTenant(dataSource, passwords, "READER", [
        "order:read",
        "patient:create",
        "visit:create",
      ]);
      const readerToken = await login(reader);

      const response = await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(readerToken))
        .send({ visitId, items: [{ testId: cbc.id }] })
        .expect(403);

      expect(errorOf(response).message).toContain("order:create");
    });

    it("refuses cancelling to a caller who may update but not cancel", async () => {
      const order = await placeOrder({ items: [{ testId: cbc.id }] });

      const updater = await seedTenant(dataSource, passwords, "UPDATER", [
        "order:read",
        "order:update",
      ]);
      const updaterToken = await login(updater);

      const response = await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set(auth(updaterToken))
        .expect(403);

      expect(errorOf(response).message).toContain("order:cancel");
    });

    it("refuses every order route to an unauthenticated caller", async () => {
      await request(httpServer(app)).get("/api/v1/orders").expect(401);
    });
  });
});
