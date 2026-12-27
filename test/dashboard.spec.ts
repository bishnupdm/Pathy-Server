import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { SampleType } from "../src/master-data/entities/sample-type.entity.js";
import { TestParameter } from "../src/master-data/entities/test-parameter.entity.js";
import { Test as LabTest } from "../src/master-data/entities/test.entity.js";
import { createTestingApp, dataOf, httpServer, seedTenant, truncateAll } from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

interface DashboardSummary {
  date: string;
  branchIds: string[];
  orders?: {
    today: number;
    active: number;
    urgent: { orderNumber: string; priority: string; patientName: string | null }[];
  };
  samples?: {
    awaitingCollection: number;
    awaitingReception: number;
    /** Absent, not zero, for a caller who cannot read results. */
    awaitingResults?: number;
    oldestPending: { barcode: string; priority: string | null; patientName: string | null }[];
  };
  billing?: {
    outstanding: string;
    unpaidCount: number;
    unpaid: { invoiceNumber: string; balanceAmount: string }[];
    /** Absent without `payment:read`. */
    recentPayments?: { amount: string; status: string; patientName: string | null }[];
  };
  /** The owner's, while the laboratory is new. */
  setup?: { details: boolean; tests: boolean; team: boolean; firstCase: boolean };
}

/**
 * The operational dashboard (docs/PHASES.md §25).
 *
 * What is worth testing here is not the arithmetic — it is that the three
 * rules §25 states actually hold: the figures are tenant-scoped,
 * branch-scoped, and shaped by the caller's permissions rather than by an
 * all-or-nothing gate on the endpoint.
 */
describe("dashboard", () => {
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

  /** A test that names a specimen, so ordering it plans a sample. */
  const seedTest = async (fixture: TenantFixture, code: string, price: string) => {
    const sampleType = await dataSource.getRepository(SampleType).save({
      tenantId: fixture.tenant.id,
      name: "Serum",
      code: `SER-${code}`,
      status: "ACTIVE" as const,
    });

    return dataSource.getRepository(LabTest).save({
      tenantId: fixture.tenant.id,
      departmentId: fixture.department.id,
      sampleTypeId: sampleType.id,
      name: `Test ${code}`,
      code,
      price,
      status: "ACTIVE" as const,
      version: 1,
    });
  };

  const placeOrder = async (
    t: string,
    testId: string,
    extra: Record<string, unknown> = {},
  ): Promise<{ id: string; orderNumber: string }> => {
    const patient = await request(httpServer(app))
      .post("/api/v1/patients")
      .set(auth(t))
      .send({ firstName: "Ramesh", lastName: "Kumar", gender: "MALE" })
      .expect(201);

    const visit = await request(httpServer(app))
      .post("/api/v1/visits")
      .set(auth(t))
      .send({ patientId: dataOf<{ id: string }>(patient).id })
      .expect(201);

    const order = await request(httpServer(app))
      .post("/api/v1/orders")
      .set(auth(t))
      .send({ visitId: dataOf<{ id: string }>(visit).id, items: [{ testId }], ...extra })
      .expect(201);

    return dataOf<{ id: string; orderNumber: string }>(order);
  };

  const summary = async (t: string, query = ""): Promise<DashboardSummary> => {
    const response = await request(httpServer(app))
      .get(`/api/v1/dashboard${query}`)
      .set(auth(t))
      .expect(200);
    return dataOf<DashboardSummary>(response);
  };

  const makeOwner = (fixture: TenantFixture) =>
    dataSource.query(`UPDATE "tenant_memberships" SET "is_owner" = true WHERE "tenant_id" = $1`, [
      fixture.tenant.id,
    ]);

  const guide = async (t: string): Promise<Record<string, boolean>> =>
    dataOf<Record<string, boolean>>(
      await request(httpServer(app))
        .get("/api/v1/dashboard/getting-started")
        .set(auth(t))
        .expect(200),
    );

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    token = await login(alpha);
    betaToken = await login(beta);
  });

  describe("counts what the caller may see", () => {
    it("counts today's orders and the samples they planned", async () => {
      const test = await seedTest(alpha, "CBC", "300.00");
      await placeOrder(token, test.id);

      const result = await summary(token);

      expect(result.orders?.today).toBe(1);
      expect(result.orders?.active).toBe(1);
      expect(result.samples?.awaitingCollection).toBe(1);
      expect(result.samples?.awaitingReception).toBe(0);
    });

    it("counts nothing belonging to another laboratory", async () => {
      const test = await seedTest(beta, "CBC", "300.00");
      await placeOrder(betaToken, test.id);

      const result = await summary(token);

      expect(result.orders?.today).toBe(0);
      expect(result.samples?.awaitingCollection).toBe(0);
    });

    it("sums an outstanding balance in SQL, as a string", async () => {
      const test = await seedTest(alpha, "CBC", "300.00");
      const order = await placeOrder(token, test.id);

      await request(httpServer(app))
        .post("/api/v1/invoices")
        .set(auth(token))
        .send({ orderId: order.id })
        .expect(201);

      const result = await summary(token);

      expect(result.billing?.outstanding).toBe("300.00");
      expect(typeof result.billing?.outstanding).toBe("string");
      expect(result.billing?.unpaidCount).toBe(1);
      expect(result.billing?.unpaid[0]?.balanceAmount).toBe("300.00");
    });

    it("reports zero outstanding as a decimal string, not a bare zero", async () => {
      const result = await summary(token);

      // A screen formats this straight through `Intl`, so "0" would render
      // as "₹0" beside every other figure's "₹0.00".
      expect(result.billing?.outstanding).toBe("0.00");
    });

    it("excludes a cancelled order and its specimens", async () => {
      const test = await seedTest(alpha, "CBC", "300.00");
      const order = await placeOrder(token, test.id);

      await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set(auth(token))
        .send({ reason: "Patient left" })
        .expect(200);

      const result = await summary(token);

      expect(result.orders?.today).toBe(0);
      expect(result.samples?.awaitingCollection).toBe(0);
    });
  });

  describe("what needs attention", () => {
    it("lists urgent and STAT orders, oldest first, and not routine ones", async () => {
      const test = await seedTest(alpha, "CBC", "300.00");
      await placeOrder(token, test.id);
      await placeOrder(token, test.id, { priority: "STAT" });

      const result = await summary(token);

      expect(result.orders?.urgent).toHaveLength(1);
      expect(result.orders?.urgent[0]?.priority).toBe("STAT");
      expect(result.orders?.urgent[0]?.patientName).toBe("Ramesh Kumar");
    });

    it("puts a STAT specimen ahead of a routine one whatever the order of arrival", async () => {
      const test = await seedTest(alpha, "CBC", "300.00");
      await placeOrder(token, test.id);
      await placeOrder(token, test.id, { priority: "STAT" });

      const result = await summary(token);

      expect(result.samples?.oldestPending[0]?.priority).toBe("STAT");
      expect(result.samples?.oldestPending).toHaveLength(2);
    });
  });

  describe("recent payments", () => {
    const pay = async (t: string, testId: string, amounts: string[]) => {
      const order = await placeOrder(t, testId);
      const invoice = dataOf<{ id: string }>(
        await request(httpServer(app))
          .post("/api/v1/invoices")
          .set(auth(t))
          .send({ orderId: order.id })
          .expect(201),
      );
      const ids: string[] = [];
      for (const amount of amounts) {
        const paid = await request(httpServer(app))
          .post("/api/v1/payments")
          .set(auth(t))
          .send({ invoiceId: invoice.id, amount, method: "CASH" })
          .expect(201);
        ids.push(dataOf<{ id: string }>(paid).id);
      }
      return ids;
    };

    it("lists this laboratory's, newest first, and keeps a voided one", async () => {
      const mine = await seedTest(alpha, "CBC", "300.00");
      const theirs = await seedTest(beta, "CBC", "300.00");
      const [first] = await pay(token, mine.id, ["100.00", "50.00"]);
      await pay(betaToken, theirs.id, ["300.00"]);

      await request(httpServer(app))
        .post(`/api/v1/payments/${String(first)}/void`)
        .set(auth(token))
        .send({ reason: "Entered twice" })
        .expect(200);

      const { billing } = await summary(token);
      expect(
        billing?.recentPayments?.map(({ amount, status, patientName }) => ({
          amount,
          status,
          patientName,
        })),
      ).toEqual([
        { amount: "50.00", status: "COMPLETED", patientName: "Ramesh Kumar" },
        { amount: "100.00", status: "VOIDED", patientName: "Ramesh Kumar" },
      ]);
    });

    it("leaves them out for somebody who may not read payments", async () => {
      const clerk = await seedTenant(dataSource, passwords, "CLERK", [
        "dashboard:read",
        "billing:read",
      ]);

      const { billing } = await summary(await login(clerk));
      expect(billing).toBeDefined();
      expect(billing?.recentPayments).toBeUndefined();
    });
  });

  describe("a new laboratory's first steps", () => {
    it("tells the owner alone, and ticks each from this laboratory's own records", async () => {
      // Another laboratory's work is not this one's.
      await placeOrder(betaToken, (await seedTest(beta, "GLU", "100.00")).id);
      expect((await summary(token)).setup).toBeUndefined();

      await makeOwner(alpha);
      expect((await summary(token)).setup).toEqual({
        details: false,
        tests: false,
        team: false,
        firstCase: false,
      });

      await request(httpServer(app))
        .put("/api/v1/branding")
        .set(auth(token))
        .send({ phone: "+91 98765 43210" })
        .expect(200);
      await placeOrder(token, (await seedTest(alpha, "CBC", "300.00")).id);
      expect((await summary(token)).setup).toEqual({
        details: true,
        tests: true,
        team: false,
        firstCase: true,
      });

      // Still sent with all four done: the owner closes it, the server does not.
      await dataSource.query(
        `INSERT INTO "tenant_memberships" ("tenant_id", "user_id", "status") VALUES ($1, $2, 'ACTIVE')`,
        [alpha.tenant.id, beta.user.id],
      );
      expect((await summary(token)).setup).toEqual({
        details: true,
        tests: true,
        team: true,
        firstCase: true,
      });
    });

    it("stops once the laboratory is no longer new", async () => {
      await makeOwner(alpha);
      await dataSource.query(
        `UPDATE "tenant_memberships" SET "created_at" = now() - interval '31 days'
         WHERE "tenant_id" = $1`,
        [alpha.tenant.id],
      );
      expect((await summary(token)).setup).toBeUndefined();
    });
  });

  describe("the Getting started guide", () => {
    const nothing = {
      details: false,
      logo: false,
      signatory: false,
      tests: false,
      prices: false,
      doctor: false,
      team: false,
      firstCase: false,
      payment: false,
      results: false,
      report: false,
    };

    it("ticks each step from this laboratory's own records, and no other's", async () => {
      // Their one member is the owner, who is not a team.
      await makeOwner(alpha);
      await makeOwner(beta);
      expect(await guide(token)).toEqual(nothing);

      const order = await placeOrder(token, (await seedTest(alpha, "CBC", "300.00")).id);
      const invoice = dataOf<{ id: string }>(
        await request(httpServer(app))
          .post("/api/v1/invoices")
          .set(auth(token))
          .send({ orderId: order.id })
          .expect(201),
      );
      const paid = dataOf<{ id: string }>(
        await request(httpServer(app))
          .post("/api/v1/payments")
          .set(auth(token))
          .send({ invoiceId: invoice.id, amount: "300.00", method: "CASH" })
          .expect(201),
      );
      await request(httpServer(app))
        .post("/api/v1/doctors")
        .set(auth(token))
        .send({ name: "Dr Meera Iyer" })
        .expect(201);
      await dataSource.query(
        `INSERT INTO "report_signatories" ("tenant_id", "branch_id", "name") VALUES ($1, $2, 'Dr Rao')`,
        [alpha.tenant.id, alpha.branch.id],
      );
      await dataSource.query(
        `INSERT INTO "reports" ("tenant_id", "branch_id", "patient_id", "order_id", "report_number")
         SELECT "tenant_id", "branch_id", "patient_id", "id", 'R1' FROM "orders" WHERE "id" = $1`,
        [order.id],
      );
      // A report that was made has not gone to anybody.
      const soFar = {
        ...nothing,
        signatory: true,
        tests: true,
        prices: true,
        doctor: true,
        firstCase: true,
        payment: true,
      };
      expect(await guide(token)).toEqual(soFar);

      await dataSource.query(`UPDATE "reports" SET "status" = 'RELEASED', "released_at" = now()`);
      await request(httpServer(app))
        .post(`/api/v1/payments/${paid.id}/void`)
        .set(auth(token))
        .send({ reason: "Entered twice" })
        .expect(200);
      expect(await guide(token)).toEqual({ ...soFar, payment: false, report: true });

      expect(await guide(betaToken)).toEqual(nothing);
    });

    it("counts the tests as checked once each one in use has a price and a specimen", async () => {
      await seedTest(alpha, "CBC", "300.00");
      expect(await guide(token)).toMatchObject({ tests: true, prices: true });

      const free = await seedTest(alpha, "ESR", "0");
      expect(await guide(token)).toMatchObject({ tests: true, prices: false });

      const tests = dataSource.getRepository(LabTest);
      await tests.update(free.id, { price: "0.50" });
      expect(await guide(token)).toMatchObject({ prices: true });

      await tests.update(free.id, { sampleTypeId: null });
      expect(await guide(token)).toMatchObject({ prices: false });

      // Off the list, so nobody can be billed for it.
      await tests.update(free.id, { status: "INACTIVE" });
      expect(await guide(token)).toMatchObject({ prices: true });
    });

    it("leaves the report out where the plan makes none", async () => {
      await dataSource.query(`UPDATE "tenants" SET "reports_included" = false WHERE "id" = $1`, [
        alpha.tenant.id,
      ]);
      expect(await guide(token)).not.toHaveProperty("report");
    });

    it("is for whoever may change the laboratory's settings", async () => {
      const clerk = await seedTenant(dataSource, passwords, "CLERK", ["dashboard:read"]);
      await request(httpServer(app))
        .get("/api/v1/dashboard/getting-started")
        .set(auth(await login(clerk)))
        .expect(403);
    });
  });

  describe("branch scope", () => {
    it("counts nothing when the membership has no branch access", async () => {
      const test = await seedTest(alpha, "CBC", "300.00");
      await placeOrder(token, test.id);

      await dataSource.query(`DELETE FROM "branch_memberships" WHERE "tenant_id" = $1`, [
        alpha.tenant.id,
      ]);

      const result = await summary(await login(alpha));

      expect(result.branchIds).toHaveLength(0);
      expect(result.orders?.today).toBe(0);
      expect(result.samples?.awaitingCollection).toBe(0);
      expect(result.billing?.outstanding).toBe("0.00");
    });

    it("asking for a branch outside the grant narrows to nothing, never widens", async () => {
      const test = await seedTest(alpha, "CBC", "300.00");
      await placeOrder(token, test.id);

      const result = await summary(token, `?branchId=${beta.branch.id}`);

      expect(result.branchIds).toHaveLength(0);
      expect(result.orders?.today).toBe(0);
    });
  });

  describe("permissions shape the answer", () => {
    it("needs dashboard:read to open at all", async () => {
      const nobody = await seedTenant(dataSource, passwords, "NOBODY", ["patient:read"]);

      await request(httpServer(app))
        .get("/api/v1/dashboard")
        .set(auth(await login(nobody)))
        .expect(403);
    });

    it("omits a section the caller could not open the screen for", async () => {
      const collector = await seedTenant(dataSource, passwords, "COLLECT", [
        "dashboard:read",
        "sample:read",
      ]);

      const result = await summary(await login(collector));

      expect(result.samples).toBeDefined();
      // Not zero — absent. A figure this role cannot see must not be
      // reported as an empty queue.
      expect(result.orders).toBeUndefined();
      expect(result.billing).toBeUndefined();
      // The same rule one level down: the figure is about specimens, but
      // the screen behind it is the result sheet, which this role cannot
      // open.
      expect(result.samples?.awaitingResults).toBeUndefined();
    });

    it("gives a full-permission role every section", async () => {
      const result = await summary(token);

      expect(result.orders).toBeDefined();
      expect(result.samples).toBeDefined();
      expect(result.billing).toBeDefined();
      expect(result.samples?.awaitingResults).toBe(0);
    });
  });

  /**
   * The tile Phase 11.2 was owed (docs/PHASES.md §25).
   *
   * It counts received specimens with at least one test nothing has been
   * reported for. A draft does not count as reported — it is working state
   * nobody has stated, and treating it as progress would tell a supervisor
   * the bench was further along than it is.
   */
  describe("samples awaiting results", () => {
    it("counts a received specimen until its tests have been reported", async () => {
      const test = await seedTest(alpha, "CBC", "300.00");
      const parameter = await dataSource.getRepository(TestParameter).save({
        tenantId: alpha.tenant.id,
        testId: test.id,
        name: "Haemoglobin",
        code: "HB",
        dataType: "NUMERIC" as const,
        unit: "g/dL",
        isCalculated: false,
        formula: null,
        displayOrder: 1,
      });

      const order = await placeOrder(token, test.id);
      const samples = dataOf<{ id: string }[]>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/samples`)
          .set(auth(token))
          .expect(200),
      );
      const sampleId = samples[0]?.id as string;

      // Planned, not yet drawn: not waiting on the bench.
      expect((await summary(token)).samples?.awaitingResults).toBe(0);

      await request(httpServer(app))
        .post(`/api/v1/samples/${sampleId}/collect`)
        .set(auth(token))
        .send({})
        .expect(200);
      await request(httpServer(app))
        .post(`/api/v1/samples/${sampleId}/receive`)
        .set(auth(token))
        .send({})
        .expect(200);

      expect((await summary(token)).samples?.awaitingResults).toBe(1);

      const items = dataOf<{ items: { id: string; testId: string | null }[] }>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}`)
          .set(auth(token))
          .expect(200),
      ).items;
      const line = items.find((item) => item.testId === test.id)?.id as string;

      // A draft is not a reported value.
      await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results`)
        .set(auth(token))
        .send({ values: [{ testParameterId: parameter.id, value: "13.2" }] })
        .expect(200);

      expect((await summary(token)).samples?.awaitingResults).toBe(1);
      expect((await guide(token)).results).toBe(false);

      await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/submit`)
        .set(auth(token))
        .send({})
        .expect(200);

      expect((await summary(token)).samples?.awaitingResults).toBe(0);
      expect((await guide(token)).results).toBe(true);
    });
  });
});
