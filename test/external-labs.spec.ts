import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { SampleType } from "../src/master-data/entities/sample-type.entity.js";
import { Test as LabTest } from "../src/master-data/entities/test.entity.js";
import {
  createTestingApp,
  dataOf,
  errorOf,
  httpServer,
  seedColleague,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

interface LaboratoryRow {
  laboratory: {
    id: string;
    name: string;
    code: string;
    status: string;
    allBranches: boolean;
    defaultTurnaroundMinutes: number | null;
    version: number;
  };
  branchIds: string[];
}

interface MappingRow {
  id: string;
  testId: string;
  externalLaboratoryId: string;
  externalTestName: string;
  externalTestCode: string | null;
  cost: string;
  turnaroundMinutes: number | null;
  isPreferred: boolean;
  status: string;
}

interface ReferralRow {
  id: string;
  referralNumber: string;
  status: string;
  branchId: string;
  orderItemId: string;
  externalTestName: string;
  externalTestCode: string | null;
  turnaroundMinutes: number | null;
  expectedResultAt: string | null;
  externalReferenceNumber: string | null;
  overdue: boolean;
  resultStage: string;
  rejectionReason: string | null;
  notes: string | null;
  sample: { id: string; barcode: string; receivedAt: string | null } | null;
  test: { id: string; name: string; code: string } | null;
  laboratory: { id: string; name: string } | null;
  order: { id: string; orderNumber: string } | null;
  cost?: {
    quotedCost: string;
    actualCost: string | null;
    patientCharge: string | null;
    costStatus: string;
  };
}

interface ReferralEventRow {
  id: string;
  eventType: string;
  eventTime: string;
  notes: string | null;
  performedBy: { id: string; name: string; email: string } | null;
}

interface OrderRow {
  id: string;
  status: string;
  netAmount: string;
  items: { id: string; testId: string | null; packageId: string | null; status: string }[];
}

interface SampleRow {
  id: string;
  barcode: string;
  status: string;
  items?: { orderItemId: string }[];
}

/**
 * Phase 19 — external laboratory management, Stage 2
 * (docs/PHASES.md Phase 19, docs/API.md §22).
 *
 * The module's whole premise is that an outsourced test is an **ordinary
 * ordered test with a referral attached** — so most of what follows is about
 * what did *not* change: the order's status, the ordered line's status, the
 * specimen that was already drawn, and the result lifecycle. Several cases
 * here would pass trivially against a mocked database and prove nothing: the
 * live-referral rule is a partial unique index, the specimen agreement is a
 * composite foreign key onto `sample_items`, and the status/timestamp
 * agreement is a set of CHECK constraints. They run against real PostgreSQL
 * for that reason.
 */
describe("external laboratories", () => {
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

  // ------------------------------------------------------------------ seeding

  let serum: SampleType;
  let edta: SampleType;
  let hormone: LabTest;
  let cbc: LabTest;
  let interpretation: LabTest;
  let visitId: string;

  const seedTest = async (
    fixture: TenantFixture,
    name: string,
    code: string,
    sampleTypeId: string | null,
    requiresSpecimen = true,
  ) =>
    dataSource.getRepository(LabTest).save({
      tenantId: fixture.tenant.id,
      departmentId: fixture.department.id,
      name,
      code,
      price: "1200.00",
      requiresSpecimen,
      sampleTypeId,
      containerId: null,
      status: "ACTIVE" as const,
      version: 1,
    });

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    token = await login(alpha);
    betaToken = await login(beta);

    serum = await dataSource.getRepository(SampleType).save({
      tenantId: alpha.tenant.id,
      name: "Serum",
      code: "SER",
      status: "ACTIVE" as const,
    });
    edta = await dataSource.getRepository(SampleType).save({
      tenantId: alpha.tenant.id,
      name: "EDTA Whole Blood",
      code: "EDTA",
      status: "ACTIVE" as const,
    });

    // Different specimen types on purpose: an order for both plans two
    // tubes, so "the referral reuses the specimen already drawn" is a
    // statement about the *right* tube rather than about the only one.
    hormone = await seedTest(alpha, "Specialised Hormone Assay", "HORM", serum.id);
    cbc = await seedTest(alpha, "Complete Blood Count", "CBC", edta.id);
    // A test that needs no specimen: it cannot be referred, because every
    // referral past DRAFT names a specimen this laboratory received.
    interpretation = await seedTest(alpha, "Report Interpretation", "INTERP", null, false);

    const patient = await request(httpServer(app))
      .post("/api/v1/patients")
      .set(auth(token))
      .send({ firstName: "Ramesh", lastName: "Kumar", gender: "MALE" })
      .expect(201);

    const visit = await request(httpServer(app))
      .post("/api/v1/visits")
      .set(auth(token))
      .send({ patientId: dataOf<{ id: string }>(patient).id })
      .expect(201);

    visitId = dataOf<{ id: string }>(visit).id;
  });

  // ------------------------------------------------------------------ helpers

  const createLab = async (
    body: Record<string, unknown> = {},
    t: string = token,
    expectStatus = 201,
  ) => {
    const response = await request(httpServer(app))
      .post("/api/v1/external-laboratories")
      .set(auth(t))
      .send({ name: "Acme Reference Laboratory", code: "ACME", ...body })
      .expect(expectStatus);
    return response;
  };

  const createMapping = async (
    labId: string,
    body: Record<string, unknown> = {},
    t: string = token,
    expectStatus = 201,
  ) => {
    const response = await request(httpServer(app))
      .post(`/api/v1/external-laboratories/${labId}/tests`)
      .set(auth(t))
      .send({
        testId: hormone.id,
        externalTestName: "HORMONE PANEL (LC-MS)",
        externalTestCode: "ACM-9001",
        cost: "450.00",
        ...body,
      })
      .expect(expectStatus);
    return response;
  };

  const placeOrder = async (testIds: readonly string[], t: string = token): Promise<OrderRow> => {
    const response = await request(httpServer(app))
      .post("/api/v1/orders")
      .set(auth(t))
      .send({ visitId, items: testIds.map((testId) => ({ testId })) })
      .expect(201);
    return dataOf<OrderRow>(response);
  };

  const samplesOf = async (orderId: string): Promise<SampleRow[]> => {
    const response = await request(httpServer(app))
      .get(`/api/v1/orders/${orderId}/samples`)
      .set(auth(token))
      .expect(200);
    return dataOf<SampleRow[]>(response);
  };

  /** Walk every specimen on an order to RECEIVED, which referral needs. */
  const receiveAll = async (orderId: string): Promise<SampleRow[]> => {
    const samples = await samplesOf(orderId);
    for (const sample of samples) {
      await request(httpServer(app))
        .post(`/api/v1/samples/${sample.id}/collect`)
        .set(auth(token))
        .send({})
        .expect(200);
      await request(httpServer(app))
        .post(`/api/v1/samples/${sample.id}/receive`)
        .set(auth(token))
        .send({})
        .expect(200);
    }
    return samplesOf(orderId);
  };

  const refer = async (
    orderItemId: string,
    body: Record<string, unknown>,
    t: string = token,
    expectStatus = 201,
  ) => {
    const response = await request(httpServer(app))
      .post(`/api/v1/order-items/${orderItemId}/referral`)
      .set(auth(t))
      .send(body)
      .expect(expectStatus);
    return response;
  };

  const lineFor = (order: OrderRow, test: LabTest) => {
    const line = order.items.find((item) => item.testId === test.id);
    if (!line) throw new Error(`no order line for ${test.code}`);
    return line;
  };

  /**
   * An order with its hormone specimen received and a laboratory mapped —
   * the state from which a referral can actually be raised.
   */
  const readyToRefer = async () => {
    const lab = dataOf<LaboratoryRow>(await createLab({ defaultTurnaroundMinutes: 4320 }));
    await createMapping(lab.laboratory.id);

    const order = await placeOrder([hormone.id, cbc.id]);
    await receiveAll(order.id);

    return { lab, order, line: lineFor(order, hormone) };
  };

  // ------------------------------------------------------- the laboratory master

  describe("the laboratory master", () => {
    it("creates one, available at every branch until told otherwise", async () => {
      const response = await createLab({ defaultTurnaroundMinutes: 2880 });
      const created = dataOf<LaboratoryRow>(response);

      expect(created.laboratory.code).toBe("ACME");
      expect(created.laboratory.status).toBe("ACTIVE");
      // The default is "everywhere", because that is the ordinary case and
      // the alternative needs branches nobody has chosen yet.
      expect(created.laboratory.allBranches).toBe(true);
      expect(created.branchIds).toEqual([]);
    });

    it("refuses a duplicate code within the laboratory", async () => {
      await createLab();
      const response = await createLab({ name: "Acme Again" }, token, 409);

      expect(errorOf(response).code).toBe("CONFLICT");
    });

    it("lets another tenant use the same code — uniqueness is tenant-scoped", async () => {
      await createLab();
      await createLab({}, betaToken, 201);
    });

    it("does not accept allBranches directly — it is derived from the branch list", async () => {
      // Two ways to set it would disagree: `allBranches: true` would open a
      // laboratory while leaving its branch rows behind, so the stored
      // restriction and the flag deciding whether anything reads it would
      // say different things. `forbidNonWhitelisted` refuses it outright.
      const response = await createLab({ allBranches: false }, token, 400);

      expect(errorOf(response).code).toBe("VALIDATION_FAILED");
    });

    it("restricts to named branches, and back again", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());

      const restricted = await request(httpServer(app))
        .put(`/api/v1/external-laboratories/${lab.laboratory.id}/branches`)
        .set(auth(token))
        .send({ branchIds: [alpha.branch.id] })
        .expect(200);

      const after = dataOf<LaboratoryRow>(restricted);
      expect(after.laboratory.allBranches).toBe(false);
      expect(after.branchIds).toEqual([alpha.branch.id]);

      // An empty list is the only way back to "available everywhere".
      const opened = await request(httpServer(app))
        .put(`/api/v1/external-laboratories/${lab.laboratory.id}/branches`)
        .set(auth(token))
        .send({ branchIds: [] })
        .expect(200);

      expect(dataOf<LaboratoryRow>(opened).laboratory.allBranches).toBe(true);
    });

    it("refuses a branch belonging to another laboratory, as not found", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());

      const response = await request(httpServer(app))
        .put(`/api/v1/external-laboratories/${lab.laboratory.id}/branches`)
        .set(auth(token))
        // Beta's branch. A 403 would confirm it exists.
        .send({ branchIds: [beta.branch.id] })
        .expect(404);

      expect(errorOf(response).code).toBe("NOT_FOUND");
    });

    it("refuses allBranches on an update too", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());

      const response = await request(httpServer(app))
        .patch(`/api/v1/external-laboratories/${lab.laboratory.id}`)
        .set(auth(token))
        .send({ allBranches: false })
        .expect(400);

      expect(errorOf(response).code).toBe("VALIDATION_FAILED");

      // And the branch endpoint leaves no rows behind when it opens one up,
      // so "available everywhere" never has a stale restriction under it.
      await request(httpServer(app))
        .put(`/api/v1/external-laboratories/${lab.laboratory.id}/branches`)
        .set(auth(token))
        .send({ branchIds: [alpha.branch.id] })
        .expect(200);

      const opened = await request(httpServer(app))
        .put(`/api/v1/external-laboratories/${lab.laboratory.id}/branches`)
        .set(auth(token))
        .send({ branchIds: [] })
        .expect(200);

      expect(dataOf<LaboratoryRow>(opened).laboratory.allBranches).toBe(true);
      expect(dataOf<LaboratoryRow>(opened).branchIds).toEqual([]);
    });

    it("hides retired laboratories from the default listing", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());

      await request(httpServer(app))
        .put(`/api/v1/external-laboratories/${lab.laboratory.id}/status`)
        .set(auth(token))
        .send({ status: "INACTIVE" })
        .expect(200);

      const active = await request(httpServer(app))
        .get("/api/v1/external-laboratories")
        .set(auth(token))
        .expect(200);
      expect(dataOf<unknown[]>(active)).toHaveLength(0);

      const all = await request(httpServer(app))
        .get("/api/v1/external-laboratories?status=ALL")
        .set(auth(token))
        .expect(200);
      expect(dataOf<unknown[]>(all)).toHaveLength(1);
    });

    it("refuses to delete a laboratory a referral references", async () => {
      const { lab, line } = await readyToRefer();
      await refer(line.id, { externalLaboratoryId: lab.laboratory.id });

      // ON DELETE RESTRICT, surfaced as a conflict naming retirement — the
      // brief's own requirement, and the rule every master follows.
      const response = await request(httpServer(app))
        .delete(`/api/v1/external-laboratories/${lab.laboratory.id}`)
        .set(auth(token))
        .expect(409);

      expect(errorOf(response).code).toBe("CONFLICT");
      expect(errorOf(response).message).toContain("INACTIVE");
    });

    it("deletes one nothing references", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());

      await request(httpServer(app))
        .delete(`/api/v1/external-laboratories/${lab.laboratory.id}`)
        .set(auth(token))
        .expect(200);
    });
  });

  // -------------------------------------------------------------- the mappings

  describe("test mappings", () => {
    it("maps an internal test to one laboratory's catalogue", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());
      const mapping = dataOf<MappingRow>(await createMapping(lab.laboratory.id));

      expect(mapping.externalTestName).toBe("HORMONE PANEL (LC-MS)");
      expect(mapping.cost).toBe("450.00");
      expect(mapping.isPreferred).toBe(false);
    });

    it("refuses a second mapping for the same laboratory and test", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());
      await createMapping(lab.laboratory.id);

      const response = await createMapping(
        lab.laboratory.id,
        { externalTestName: "HORMONES v2" },
        token,
        409,
      );
      expect(errorOf(response).code).toBe("CONFLICT");
    });

    it("lets two laboratories map the same internal test", async () => {
      const first = dataOf<LaboratoryRow>(await createLab());
      const second = dataOf<LaboratoryRow>(
        await createLab({ name: "Beacon Labs", code: "BEACON" }),
      );

      await createMapping(first.laboratory.id);
      await createMapping(second.laboratory.id, { externalTestName: "HORMONE (CLIA)" });

      const options = await request(httpServer(app))
        .get(`/api/v1/tests/${hormone.id}/external-options?branchId=${alpha.branch.id}`)
        .set(auth(token))
        .expect(200);

      expect(dataOf<unknown[]>(options)).toHaveLength(2);
    });

    it("moves the preferred flag rather than refusing the second claim", async () => {
      const first = dataOf<LaboratoryRow>(await createLab());
      const second = dataOf<LaboratoryRow>(
        await createLab({ name: "Beacon Labs", code: "BEACON" }),
      );

      const a = dataOf<MappingRow>(await createMapping(first.laboratory.id, { isPreferred: true }));
      const b = dataOf<MappingRow>(
        await createMapping(second.laboratory.id, {
          externalTestName: "HORMONE (CLIA)",
          isPreferred: true,
        }),
      );

      expect(b.isPreferred).toBe(true);

      // The partial unique index allows one. Claiming it stands the previous
      // holder down inside the same transaction rather than erroring.
      const previous = await request(httpServer(app))
        .get(`/api/v1/external-test-mappings/${a.id}`)
        .set(auth(token))
        .expect(200);
      expect(dataOf<MappingRow>(previous).isPreferred).toBe(false);
    });

    it("offers the preferred laboratory first", async () => {
      const first = dataOf<LaboratoryRow>(await createLab({ name: "Zed Labs", code: "ZED" }));
      const second = dataOf<LaboratoryRow>(await createLab({ name: "Acme", code: "ACME2" }));

      await createMapping(first.laboratory.id, { isPreferred: true });
      await createMapping(second.laboratory.id, { externalTestName: "HORMONE (CLIA)" });

      const options = await request(httpServer(app))
        .get(`/api/v1/tests/${hormone.id}/external-options?branchId=${alpha.branch.id}`)
        .set(auth(token))
        .expect(200);

      const rows = dataOf<{ laboratory: { code: string } }[]>(options);
      // Preferred first, not alphabetical — "Zed" would otherwise be last.
      expect(rows[0]?.laboratory.code).toBe("ZED");
    });

    it("clears the preferred flag when the mapping is retired", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());
      const mapping = dataOf<MappingRow>(
        await createMapping(lab.laboratory.id, { isPreferred: true }),
      );

      const retired = await request(httpServer(app))
        .put(`/api/v1/external-test-mappings/${mapping.id}/status`)
        .set(auth(token))
        .send({ status: "INACTIVE" })
        .expect(200);

      // Otherwise a retired row would hold a preference the index's own
      // predicate ignores, and nothing could take it or clear it.
      expect(dataOf<MappingRow>(retired).isPreferred).toBe(false);
    });

    it("omits retired mappings and retired laboratories from the options", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());
      const mapping = dataOf<MappingRow>(await createMapping(lab.laboratory.id));

      await request(httpServer(app))
        .put(`/api/v1/external-test-mappings/${mapping.id}/status`)
        .set(auth(token))
        .send({ status: "INACTIVE" })
        .expect(200);

      const options = await request(httpServer(app))
        .get(`/api/v1/tests/${hormone.id}/external-options?branchId=${alpha.branch.id}`)
        .set(auth(token))
        .expect(200);

      // Offering a retired arrangement would end in a refusal at the point
      // of referral, which is the worst place to discover it.
      expect(dataOf<unknown[]>(options)).toHaveLength(0);
    });

    it("refuses to map a retired internal test", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());
      await dataSource
        .getRepository(LabTest)
        .update({ id: hormone.id }, { status: "INACTIVE" as const });

      const response = await createMapping(lab.laboratory.id, {}, token, 400);
      expect(errorOf(response).code).toBe("VALIDATION_FAILED");
    });
  });

  // ------------------------------------------------------------- the referral

  describe("raising a referral", () => {
    it("refers one test and leaves the rest of the order alone", async () => {
      const { lab, order, line } = await readyToRefer();

      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      expect(referral.status).toBe("AWAITING_DISPATCH");
      expect(referral.referralNumber).toMatch(/^REF-\d{4}-\d{6}$/);
      expect(referral.laboratory?.id).toBe(lab.laboratory.id);
      expect(referral.test?.code).toBe("HORM");

      // The order and every one of its lines are untouched. No new
      // order-item status exists, and nothing here writes one: an outsourced
      // line is IN_PROGRESS like any other being worked.
      const after = await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}`)
        .set(auth(token))
        .expect(200);
      const reread = dataOf<OrderRow>(after);

      expect(reread.status).toBe("IN_PROGRESS");
      expect(reread.items.every((item) => item.status !== "CANCELLED")).toBe(true);
      expect(lineFor(reread, hormone).status).toBe("IN_PROGRESS");
      expect(lineFor(reread, cbc).status).toBe("IN_PROGRESS");
      // And the money on the order is exactly what it was.
      expect(reread.netAmount).toBe(order.netAmount);
    });

    it("reuses the specimen already drawn rather than creating a second", async () => {
      const { lab, order, line } = await readyToRefer();
      const before = await samplesOf(order.id);

      // Two tubes: serum for the hormone assay, EDTA for the blood count.
      expect(before).toHaveLength(2);

      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      const after = await samplesOf(order.id);
      // The brief's rule: no duplicate specimen record for a dispatch.
      expect(after).toHaveLength(2);

      // And it is the tube that actually carried this test, resolved through
      // `sample_items` — the serum one, not whichever came first.
      const carrying = before.find((sample) =>
        (sample.items ?? []).some((item) => item.orderItemId === line.id),
      );
      expect(carrying).toBeDefined();
      expect(referral.sample?.id).toBe(carrying?.id);
      expect(referral.sample?.receivedAt).not.toBeNull();
    });

    it("snapshots the external name, code and cost from the mapping", async () => {
      const { lab, line } = await readyToRefer();
      const mappings = await request(httpServer(app))
        .get(`/api/v1/external-laboratories/${lab.laboratory.id}/tests`)
        .set(auth(token))
        .expect(200);
      const mapping = dataOf<MappingRow[]>(mappings)[0];

      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      expect(referral.externalTestName).toBe("HORMONE PANEL (LC-MS)");
      expect(referral.cost?.quotedCost).toBe("450.00");

      // Renegotiating the rate must not rewrite what this referral was
      // quoted (docs/DATABASE.md §43).
      await request(httpServer(app))
        .patch(`/api/v1/external-test-mappings/${mapping?.id}`)
        .set(auth(token))
        .send({ cost: "999.00", externalTestName: "HORMONE PANEL v2" })
        .expect(200);

      const reread = await request(httpServer(app))
        .get(`/api/v1/referrals/${referral.id}`)
        .set(auth(token))
        .expect(200);

      expect(dataOf<ReferralRow>(reread).cost?.quotedCost).toBe("450.00");
      expect(dataOf<ReferralRow>(reread).externalTestName).toBe("HORMONE PANEL (LC-MS)");
    });

    it("computes an expected date from the promised turnaround", async () => {
      const { lab, line } = await readyToRefer();

      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      // 4320 minutes — three days — from the laboratory's default.
      expect(referral.turnaroundMinutes).toBe(4320);
      expect(referral.expectedResultAt).not.toBeNull();
      expect(referral.overdue).toBe(false);
    });

    it("leaves the expected date null where nobody promised a turnaround", async () => {
      // No default on the laboratory, none on the mapping.
      const lab = dataOf<LaboratoryRow>(await createLab());
      await createMapping(lab.laboratory.id);
      const order = await placeOrder([hormone.id]);
      await receiveAll(order.id);

      const referral = dataOf<ReferralRow>(
        await refer(lineFor(order, hormone).id, { externalLaboratoryId: lab.laboratory.id }),
      );

      // Honestly not overdue, rather than overdue against a number nobody
      // agreed. A CHECK constraint ties the pair together.
      expect(referral.turnaroundMinutes).toBeNull();
      expect(referral.expectedResultAt).toBeNull();
      expect(referral.overdue).toBe(false);
    });

    it("prefers the mapping's turnaround over the laboratory's default", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab({ defaultTurnaroundMinutes: 4320 }));
      await createMapping(lab.laboratory.id, { turnaroundMinutes: 60 });

      const order = await placeOrder([hormone.id]);
      await receiveAll(order.id);

      const referral = dataOf<ReferralRow>(
        await refer(lineFor(order, hormone).id, { externalLaboratoryId: lab.laboratory.id }),
      );

      expect(referral.turnaroundMinutes).toBe(60);
    });

    it("records who raised it, as an event", async () => {
      const { lab, line } = await readyToRefer();
      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      const events = await request(httpServer(app))
        .get(`/api/v1/referrals/${referral.id}/events`)
        .set(auth(token))
        .expect(200);

      const rows = dataOf<ReferralEventRow[]>(events);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.eventType).toBe("CREATED");
      expect(rows[0]?.performedBy?.id).toBe(alpha.user.id);
      // The performer is joined by column list, so no password hash escapes.
      expect(JSON.stringify(rows)).not.toContain("passwordHash");
    });

    it("is idempotent on a client-minted id", async () => {
      const { lab, line } = await readyToRefer();
      const id = "11111111-2222-4333-8444-555555555555";

      const first = dataOf<ReferralRow>(
        await refer(line.id, { id, externalLaboratoryId: lab.laboratory.id }),
      );
      const second = dataOf<ReferralRow>(
        await refer(line.id, { id, externalLaboratoryId: lab.laboratory.id }),
      );

      expect(second.id).toBe(first.id);
      expect(second.referralNumber).toBe(first.referralNumber);
    });
  });

  // ------------------------------------------------------- what is refused

  describe("what cannot be referred", () => {
    it("refuses a test whose specimen has not been received", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());
      await createMapping(lab.laboratory.id);
      const order = await placeOrder([hormone.id]);
      // Planned, never collected.

      const response = await refer(
        lineFor(order, hormone).id,
        { externalLaboratoryId: lab.laboratory.id },
        token,
        409,
      );

      expect(errorOf(response).code).toBe("CONFLICT");
      expect(errorOf(response).message).toContain("has not reached the laboratory");
    });

    it("refuses a test whose every specimen was rejected", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());
      await createMapping(lab.laboratory.id);
      const order = await placeOrder([hormone.id]);
      const [planned] = await samplesOf(order.id);

      await request(httpServer(app))
        .post(`/api/v1/samples/${planned?.id}/collect`)
        .set(auth(token))
        .send({})
        .expect(200);
      await request(httpServer(app))
        .post(`/api/v1/samples/${planned?.id}/reject`)
        .set(auth(token))
        .send({ reason: "Haemolysed", recollect: false })
        .expect(200);

      const response = await refer(
        lineFor(order, hormone).id,
        { externalLaboratoryId: lab.laboratory.id },
        token,
        409,
      );
      expect(errorOf(response).message).toContain("rejected");
    });

    it("refuses a test configured as needing no specimen", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());
      await createMapping(lab.laboratory.id, { testId: interpretation.id });
      const order = await placeOrder([interpretation.id]);

      const response = await refer(
        lineFor(order, interpretation).id,
        { externalLaboratoryId: lab.laboratory.id },
        token,
        409,
      );

      // A referral always sends a specimen this laboratory received, and
      // there is no aliquot model to express anything else.
      expect(errorOf(response).message).toContain("needing no specimen");
    });

    it("refuses a laboratory with no mapping for the test", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());
      // Mapped for CBC, not for the hormone assay.
      await createMapping(lab.laboratory.id, { testId: cbc.id, externalTestName: "CBC" });

      const order = await placeOrder([hormone.id]);
      await receiveAll(order.id);

      const response = await refer(
        lineFor(order, hormone).id,
        { externalLaboratoryId: lab.laboratory.id },
        token,
        409,
      );
      expect(errorOf(response).message).toContain("no mapping for this test");
    });

    it("refuses a retired laboratory", async () => {
      const { lab, line } = await readyToRefer();

      await request(httpServer(app))
        .put(`/api/v1/external-laboratories/${lab.laboratory.id}/status`)
        .set(auth(token))
        .send({ status: "INACTIVE" })
        .expect(200);

      const response = await refer(
        line.id,
        { externalLaboratoryId: lab.laboratory.id },
        token,
        400,
      );
      expect(errorOf(response).message).toContain("retired");
    });

    it("refuses a laboratory not available at the order's branch", async () => {
      const { lab, line } = await readyToRefer();

      // Restrict it to a second branch, which this order is not in.
      const other = await request(httpServer(app))
        .post("/api/v1/branches")
        .set(auth(token))
        .send({ name: "Satellite", code: "SAT" })
        .expect(201);

      await request(httpServer(app))
        .put(`/api/v1/external-laboratories/${lab.laboratory.id}/branches`)
        .set(auth(token))
        .send({ branchIds: [dataOf<{ id: string }>(other).id] })
        .expect(200);

      const response = await refer(
        line.id,
        { externalLaboratoryId: lab.laboratory.id },
        token,
        400,
      );
      expect(errorOf(response).message).toContain("not available at this branch");
    });

    it("refuses a package charge line", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());
      await createMapping(lab.laboratory.id);

      const pkg = await request(httpServer(app))
        .post("/api/v1/packages")
        .set(auth(token))
        .send({ name: "Bundle", code: "BNDL", price: "1500.00", testIds: [hormone.id] })
        .expect(201);

      const order = await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ packageId: dataOf<{ id: string }>(pkg).id }] })
        .expect(201);

      const charge = dataOf<OrderRow>(order).items.find(
        (item) => item.testId === null && item.packageId !== null,
      );

      const response = await refer(
        charge?.id ?? "",
        { externalLaboratoryId: lab.laboratory.id },
        token,
        400,
      );
      expect(errorOf(response).message).toContain("package charge");
    });

    it("refuses a second live referral for one ordered test", async () => {
      const { lab, line } = await readyToRefer();
      const second = dataOf<LaboratoryRow>(
        await createLab({ name: "Beacon Labs", code: "BEACON" }),
      );
      await createMapping(second.laboratory.id, { externalTestName: "HORMONE (CLIA)" });

      await refer(line.id, { externalLaboratoryId: lab.laboratory.id });

      // The partial unique index is what prevents it; this is the message.
      const response = await refer(
        line.id,
        { externalLaboratoryId: second.laboratory.id },
        token,
        409,
      );
      expect(errorOf(response).message).toContain("already been referred");
    });

    it("allows a fresh referral once the first is cancelled", async () => {
      const { lab, line } = await readyToRefer();
      const second = dataOf<LaboratoryRow>(
        await createLab({ name: "Beacon Labs", code: "BEACON" }),
      );
      await createMapping(second.laboratory.id, { externalTestName: "HORMONE (CLIA)" });

      const first = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      await request(httpServer(app))
        .post(`/api/v1/referrals/${first.id}/cancel`)
        .set(auth(token))
        .send({ reason: "Patient asked for a different laboratory" })
        .expect(200);

      // The index excludes cancelled referrals, which is what makes the
      // test referrable again while the first record survives.
      const replacement = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: second.laboratory.id }),
      );
      expect(replacement.laboratory?.id).toBe(second.laboratory.id);

      const cancelled = await request(httpServer(app))
        .get(`/api/v1/referrals/${first.id}`)
        .set(auth(token))
        .expect(200);
      expect(dataOf<ReferralRow>(cancelled).status).toBe("CANCELLED");
    });

    it("refuses a cancelled order's test", async () => {
      const { lab, order, line } = await readyToRefer();

      await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set(auth(token))
        .expect(200);

      const response = await refer(
        line.id,
        { externalLaboratoryId: lab.laboratory.id },
        token,
        409,
      );
      expect(errorOf(response).message).toContain("cancelled");
    });
  });

  // ------------------------------------------------------------ the lifecycle

  describe("the lifecycle", () => {
    it("raises a draft, which names no specimen until it is committed", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());
      await createMapping(lab.laboratory.id);
      const order = await placeOrder([hormone.id]);

      // No specimen received yet — a draft is still allowed, which is the
      // whole reason DRAFT exists.
      const draft = dataOf<ReferralRow>(
        await refer(lineFor(order, hormone).id, {
          externalLaboratoryId: lab.laboratory.id,
          status: "DRAFT",
        }),
      );

      expect(draft.status).toBe("DRAFT");
      expect(draft.sample).toBeNull();

      // Committing it before the tube arrives is refused.
      const early = await request(httpServer(app))
        .post(`/api/v1/referrals/${draft.id}/commit`)
        .set(auth(token))
        .expect(409);
      expect(errorOf(early).message).toContain("has not reached the laboratory");

      await receiveAll(order.id);

      const committed = await request(httpServer(app))
        .post(`/api/v1/referrals/${draft.id}/commit`)
        .set(auth(token))
        .expect(200);

      expect(dataOf<ReferralRow>(committed).status).toBe("AWAITING_DISPATCH");
      expect(dataOf<ReferralRow>(committed).sample).not.toBeNull();
    });

    it("refuses an illegal transition, naming what is possible", async () => {
      const { lab, line } = await readyToRefer();
      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      // Already committed: there is no draft to commit.
      const response = await request(httpServer(app))
        .post(`/api/v1/referrals/${referral.id}/commit`)
        .set(auth(token))
        .expect(400);

      expect(errorOf(response).code).toBe("VALIDATION_FAILED");
      expect(errorOf(response).message).toContain("dispatched");
    });

    it("keeps a cancelled referral terminal", async () => {
      const { lab, line } = await readyToRefer();
      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      await request(httpServer(app))
        .post(`/api/v1/referrals/${referral.id}/cancel`)
        .set(auth(token))
        .send({ reason: "Sent in error" })
        .expect(200);

      const again = await request(httpServer(app))
        .post(`/api/v1/referrals/${referral.id}/cancel`)
        .set(auth(token))
        .send({ reason: "Again" })
        .expect(400);

      expect(errorOf(again).message).toContain("final state");
    });

    it("records a follow-up without moving the referral", async () => {
      const { lab, line } = await readyToRefer();
      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      const events = await request(httpServer(app))
        .post(`/api/v1/referrals/${referral.id}/follow-up`)
        .set(auth(token))
        .send({ eventType: "DELAY_NOTED", notes: "Analyser down until Tuesday." })
        // 200, not 201: it acts on a referral that already exists, the same
        // shape `POST /samples/:id/collect` uses.
        .expect(200);

      const rows = dataOf<ReferralEventRow[]>(events);
      expect(rows.map((row) => row.eventType)).toEqual(["CREATED", "DELAY_NOTED"]);

      const unchanged = await request(httpServer(app))
        .get(`/api/v1/referrals/${referral.id}`)
        .set(auth(token))
        .expect(200);
      expect(dataOf<ReferralRow>(unchanged).status).toBe("AWAITING_DISPATCH");
    });

    it("filters on overdue, and the flag agrees with the filter", async () => {
      const { lab, line } = await readyToRefer();
      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      // Three days out by the laboratory's default: not overdue yet.
      expect(referral.overdue).toBe(false);

      const notYet = await request(httpServer(app))
        .get("/api/v1/referrals?overdue=true")
        .set(auth(token))
        .expect(200);
      expect(dataOf<ReferralRow[]>(notYet)).toHaveLength(0);

      // The laboratory has revised the date, and the revised date has passed.
      await request(httpServer(app))
        .patch(`/api/v1/referrals/${referral.id}`)
        .set(auth(token))
        .send({ expectedResultAt: "2020-01-01T00:00:00.000Z" })
        .expect(200);

      const overdue = await request(httpServer(app))
        .get("/api/v1/referrals?overdue=true")
        .set(auth(token))
        .expect(200);

      const rows = dataOf<ReferralRow[]>(overdue);
      expect(rows).toHaveLength(1);
      // The filter and the projected flag are one predicate evaluated in the
      // same statement, so a filtered list cannot disagree with its flags.
      expect(rows[0]?.overdue).toBe(true);

      const fresh = await request(httpServer(app))
        .get("/api/v1/referrals?overdue=false")
        .set(auth(token))
        .expect(200);
      expect(dataOf<ReferralRow[]>(fresh)).toHaveLength(0);
    });

    it("stops counting a cancelled referral as overdue", async () => {
      const { lab, line } = await readyToRefer();
      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      await request(httpServer(app))
        .patch(`/api/v1/referrals/${referral.id}`)
        .set(auth(token))
        .send({ expectedResultAt: "2020-01-01T00:00:00.000Z" })
        .expect(200);

      await request(httpServer(app))
        .post(`/api/v1/referrals/${referral.id}/cancel`)
        .set(auth(token))
        .send({ reason: "No longer required" })
        .expect(200);

      // Only a chaseable referral can be overdue. Leaving a cancelled one on
      // the overdue list would point the chasing at nobody.
      const overdue = await request(httpServer(app))
        .get("/api/v1/referrals?overdue=true")
        .set(auth(token))
        .expect(200);
      expect(dataOf<ReferralRow[]>(overdue)).toHaveLength(0);

      const read = await request(httpServer(app))
        .get(`/api/v1/referrals/${referral.id}`)
        .set(auth(token))
        .expect(200);
      expect(dataOf<ReferralRow>(read).overdue).toBe(false);
    });

    it("lists outstanding referrals across several statuses", async () => {
      const { lab, order, line } = await readyToRefer();
      await refer(line.id, { externalLaboratoryId: lab.laboratory.id });

      // A second, left as a draft, so OUTSTANDING spans two statuses.
      await createMapping(lab.laboratory.id, { testId: cbc.id, externalTestName: "CBC (ACME)" });
      const cbcLine = lineFor(order, cbc);
      await refer(cbcLine.id, {
        externalLaboratoryId: lab.laboratory.id,
        status: "DRAFT",
      });

      const outstanding = await request(httpServer(app))
        .get("/api/v1/referrals?status=OUTSTANDING")
        .set(auth(token))
        .expect(200);
      expect(dataOf<ReferralRow[]>(outstanding)).toHaveLength(2);

      // A filter on one status still narrows to it.
      const drafts = await request(httpServer(app))
        .get("/api/v1/referrals?status=DRAFT")
        .set(auth(token))
        .expect(200);
      expect(dataOf<ReferralRow[]>(drafts)).toHaveLength(1);
    });

    it("records their reference number without moving the referral", async () => {
      const { lab, line } = await readyToRefer();
      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      const updated = await request(httpServer(app))
        .patch(`/api/v1/referrals/${referral.id}`)
        .set(auth(token))
        .send({ externalReferenceNumber: "ACME-55231" })
        .expect(200);

      expect(dataOf<ReferralRow>(updated).externalReferenceNumber).toBe("ACME-55231");
      expect(dataOf<ReferralRow>(updated).status).toBe("AWAITING_DISPATCH");
    });
  });

  // --------------------------------------------------- results stay the result's

  describe("the result lifecycle is untouched", () => {
    it("reports the clinical state separately from the referral's", async () => {
      const { lab, line } = await readyToRefer();
      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      // Logistics say the specimen is waiting to go; the finding says
      // nothing has been entered. Two questions, two answers, and the
      // referral stores only the first.
      expect(referral.status).toBe("AWAITING_DISPATCH");
      expect(referral.resultStage).toBe("NOT_ENTERED");
    });

    it("leaves the internal worklist listing the outsourced line", async () => {
      const { lab, line } = await readyToRefer();
      await refer(line.id, { externalLaboratoryId: lab.laboratory.id });

      const worklist = await request(httpServer(app))
        .get("/api/v1/worklist")
        .set(auth(token))
        .expect(200);

      // The worklist is the only list of waiting work. A verifier still has
      // to sign an external finding, so removing the line would make that
      // list lie — it is marked as outsourced, not hidden.
      const rows = dataOf<{ orderItemId: string }[]>(worklist);
      expect(rows.map((row) => row.orderItemId)).toContain(line.id);
    });
  });

  // ----------------------------------------------------------- tenant isolation

  describe("tenant isolation", () => {
    it("hides another laboratory's external laboratories", async () => {
      await createLab();

      const listed = await request(httpServer(app))
        .get("/api/v1/external-laboratories")
        .set(auth(betaToken))
        .expect(200);

      expect(dataOf<unknown[]>(listed)).toHaveLength(0);
    });

    it("answers 404, never 403, for another laboratory's record", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());

      const response = await request(httpServer(app))
        .get(`/api/v1/external-laboratories/${lab.laboratory.id}`)
        .set(auth(betaToken))
        .expect(404);

      // A 403 would confirm it exists (AGENTS.md, non-negotiable rules).
      expect(errorOf(response).code).toBe("NOT_FOUND");
    });

    it("refuses to modify another laboratory's record", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());

      await request(httpServer(app))
        .patch(`/api/v1/external-laboratories/${lab.laboratory.id}`)
        .set(auth(betaToken))
        .send({ name: "Taken over" })
        .expect(404);

      await request(httpServer(app))
        .put(`/api/v1/external-laboratories/${lab.laboratory.id}/status`)
        .set(auth(betaToken))
        .send({ status: "INACTIVE" })
        .expect(404);

      await request(httpServer(app))
        .delete(`/api/v1/external-laboratories/${lab.laboratory.id}`)
        .set(auth(betaToken))
        .expect(404);
    });

    it("hides another laboratory's referrals, by id and in the listing", async () => {
      const { lab, line } = await readyToRefer();
      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      await request(httpServer(app))
        .get(`/api/v1/referrals/${referral.id}`)
        .set(auth(betaToken))
        .expect(404);

      await request(httpServer(app))
        .get(`/api/v1/referrals/${referral.id}/events`)
        .set(auth(betaToken))
        .expect(404);

      const listed = await request(httpServer(app))
        .get("/api/v1/referrals")
        .set(auth(betaToken))
        .expect(200);
      expect(dataOf<unknown[]>(listed)).toHaveLength(0);
    });

    it("refuses to refer one laboratory's test to another's external laboratory", async () => {
      const alphaLab = dataOf<LaboratoryRow>(await createLab());
      await createMapping(alphaLab.laboratory.id);
      const order = await placeOrder([hormone.id]);
      await receiveAll(order.id);

      // Beta's own external laboratory, named from Alpha's session.
      const betaLab = dataOf<LaboratoryRow>(await createLab({ code: "BETALAB" }, betaToken));

      const response = await refer(
        lineFor(order, hormone).id,
        { externalLaboratoryId: betaLab.laboratory.id },
        token,
        404,
      );
      expect(errorOf(response).code).toBe("NOT_FOUND");
    });

    it("refuses to map another laboratory's test", async () => {
      const lab = dataOf<LaboratoryRow>(await createLab());

      // Beta creates a test; Alpha tries to map it to Alpha's laboratory.
      const betaTest = await dataSource.getRepository(LabTest).save({
        tenantId: beta.tenant.id,
        departmentId: beta.department.id,
        name: "Beta Only",
        code: "BETAONLY",
        price: "10.00",
        requiresSpecimen: false,
        sampleTypeId: null,
        containerId: null,
        status: "ACTIVE" as const,
        version: 1,
      });

      const response = await createMapping(lab.laboratory.id, { testId: betaTest.id }, token, 404);
      expect(errorOf(response).code).toBe("NOT_FOUND");
    });
  });

  // -------------------------------------------------------------- permissions

  describe("permissions", () => {
    /** A member of Alpha holding exactly the codes named. */
    const narrow = async (code: string, permissions: readonly string[]) => {
      const fixture = await seedTenant(dataSource, passwords, code, permissions);
      return { fixture, token: await login(fixture) };
    };

    it("refuses a reader the right to create a laboratory", async () => {
      const reader = await narrow("READER", ["externallab:read", "patient:read", "order:read"]);

      await request(httpServer(app))
        .post("/api/v1/external-laboratories")
        .set(auth(reader.token))
        .send({ name: "Sneaky", code: "SNEAK" })
        .expect(403);
    });

    it("refuses a referral to somebody who may only read them", async () => {
      const { lab, line } = await readyToRefer();
      const reader = await narrow("VIEWER", ["referral:read", "externallab:read"]);

      // Their own tenant has no such order line, so this would be 404 — the
      // point is that the permission guard refuses first, with 403.
      await request(httpServer(app))
        .post(`/api/v1/order-items/${line.id}/referral`)
        .set(auth(reader.token))
        .send({ externalLaboratoryId: lab.laboratory.id })
        .expect(403);
    });

    it("omits the cost rather than zeroing it for a caller who may not see it", async () => {
      const { lab, line } = await readyToRefer();
      const referral = dataOf<ReferralRow>(
        await refer(line.id, { externalLaboratoryId: lab.laboratory.id }),
      );

      // The caller holding the full catalogue sees the money.
      expect(referral.cost?.quotedCost).toBe("450.00");

      // A colleague in the **same** laboratory, on the same branch, who may
      // read referrals but not costs: the `cost` key is absent entirely.
      // A zero would read as "this cost nothing", which is the reason
      // DashboardService omits a figure rather than zeroing it.
      const bench = await seedColleague(dataSource, passwords, alpha, "BENCH", [
        "referral:read",
        "externallab:read",
      ]);

      const benchToken = dataOf<TokenResponse>(
        await request(httpServer(app))
          .post("/api/v1/auth/login")
          .send({ email: bench.user.email, password: bench.password })
          .expect(200),
      ).accessToken;

      const read = await request(httpServer(app))
        .get(`/api/v1/referrals/${referral.id}`)
        .set(auth(benchToken))
        .expect(200);

      const seen = dataOf<ReferralRow>(read);
      // They can see the referral — it is their laboratory's work.
      expect(seen.id).toBe(referral.id);
      expect(seen.status).toBe("AWAITING_DISPATCH");
      // And not what it cost.
      expect(seen.cost).toBeUndefined();
      expect(JSON.stringify(seen)).not.toContain("450.00");

      // The same omission on the listing, which is a separate code path.
      const listed = await request(httpServer(app))
        .get("/api/v1/referrals")
        .set(auth(benchToken))
        .expect(200);
      expect(dataOf<ReferralRow[]>(listed)[0]?.cost).toBeUndefined();
    });
  });
});
