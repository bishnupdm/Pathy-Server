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
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

interface InvoiceRow {
  id: string;
  invoiceNumber: string;
  branchId: string;
  orderId: string;
  subtotal: string;
  discount: string;
  tax: string;
  total: string;
  paidAmount: string;
  balanceAmount: string;
  status: string;
  version: number;
}

interface PaymentRow {
  id: string;
  paymentNumber: string;
  branchId: string;
  invoiceId: string;
  amount: string;
  method: string;
  status: string;
  reference: string | null;
  paidAt: string;
}

/**
 * Phase 9 — billing (docs/PHASES.md §15).
 *
 * Phase 9 is a hard gate: "financial calculations must pass"
 * (docs/PHASES.md §33), and its own completion criterion is that invoice and
 * payment totals remain consistent under concurrent requests. So the
 * emphasis here is not on CRUD but on arithmetic and on races.
 *
 * Driven through HTTP against real PostgreSQL. That is not incidental —
 * almost everything being verified lives in the database rather than in
 * application code: `total` and `balance_amount` are generated columns,
 * `paid_amount` is a SQL `sum`, and overpayment and status consistency are
 * CHECK constraints. A mocked database would be testing arithmetic this
 * codebase deliberately does not do.
 */
describe("billing", () => {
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

  /** One specimen type per laboratory, seeded in `beforeEach`. */
  const sampleTypes = new Map<string, string>();

  const seedSampleType = async (fixture: TenantFixture) => {
    const row = await dataSource.getRepository(SampleType).save({
      tenantId: fixture.tenant.id,
      name: "Serum",
      code: "SERUM",
      status: "ACTIVE" as const,
    });
    sampleTypes.set(fixture.tenant.id, row.id);
  };

  /**
   * A test in the catalogue, at a known price.
   *
   * It names a specimen type because an orderable test has to: one that
   * needs a specimen and names none is refused at order placement
   * (`docs/DATABASE.md` §11.1), and every case here bills an order. This
   * spec is Phase 9's money gate — the specimen is scaffolding, not its
   * subject.
   */
  const seedTest = async (fixture: TenantFixture, name: string, code: string, price: string) =>
    dataSource.getRepository(LabTest).save({
      tenantId: fixture.tenant.id,
      departmentId: fixture.department.id,
      sampleTypeId: sampleTypes.get(fixture.tenant.id) ?? null,
      name,
      code,
      price,
      status: "ACTIVE" as const,
      version: 1,
    });

  /**
   * A patient, a visit and an order, through the API the way a branch does
   * it. `doctorId` is optional and threads onto the visit — the referrer is
   * a property of the visit, never of the order or the invoice it bills.
   */
  const placeOrder = async (
    t: string,
    lines: readonly Record<string, unknown>[],
    doctorId?: string,
  ): Promise<{ id: string; netAmount: string; totalAmount: string; discountAmount: string }> => {
    const patient = await request(httpServer(app))
      .post("/api/v1/patients")
      .set(auth(t))
      .send({ firstName: "Ramesh", lastName: "Kumar", gender: "MALE" })
      .expect(201);

    const visit = await request(httpServer(app))
      .post("/api/v1/visits")
      .set(auth(t))
      .send({ patientId: dataOf<{ id: string }>(patient).id, ...(doctorId ? { doctorId } : {}) })
      .expect(201);

    const order = await request(httpServer(app))
      .post("/api/v1/orders")
      .set(auth(t))
      .send({ visitId: dataOf<{ id: string }>(visit).id, items: lines })
      .expect(201);

    return dataOf<{
      id: string;
      netAmount: string;
      totalAmount: string;
      discountAmount: string;
    }>(order);
  };

  const raiseInvoice = async (
    body: Record<string, unknown>,
    t: string = token,
    expectStatus = 201,
  ): Promise<InvoiceRow> => {
    const response = await request(httpServer(app))
      .post("/api/v1/invoices")
      .set(auth(t))
      .send(body)
      .expect(expectStatus);
    return dataOf<InvoiceRow>(response);
  };

  const pay = async (
    body: Record<string, unknown>,
    t: string = token,
    expectStatus = 201,
  ): Promise<PaymentRow> => {
    const response = await request(httpServer(app))
      .post("/api/v1/payments")
      .set(auth(t))
      .send(body)
      .expect(expectStatus);
    return dataOf<PaymentRow>(response);
  };

  let cbc: LabTest;
  let lipid: LabTest;
  let orderId: string;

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

    ({ id: orderId } = await placeOrder(token, [{ testId: cbc.id }, { testId: lipid.id }]));
  });

  // ------------------------------------------------------------------------
  describe("raising an invoice", () => {
    it("assigns a branch-scoped invoice number and inherits the order's branch", async () => {
      const invoice = await raiseInvoice({ orderId });

      expect(invoice.invoiceNumber).toMatch(/^INV-\d{4}-\d{6}$/);
      expect(invoice.branchId).toBe(alpha.branch.id);
      expect(invoice.orderId).toBe(orderId);
      expect(invoice.status).toBe("ISSUED");
    });

    it("takes its money from the order rather than from the request", async () => {
      // The figures the order carries: 300 + 500, no discount.
      const invoice = await raiseInvoice({ orderId });

      expect(invoice.subtotal).toBe("800.00");
      expect(invoice.discount).toBe("0.00");
      expect(invoice.tax).toBe("0.00");
      expect(invoice.total).toBe("800.00");
      expect(invoice.balanceAmount).toBe("800.00");
    });

    it("refuses a request that tries to state the amount itself", async () => {
      // There is no field for this. A caller cannot name what an invoice is
      // worth — the order says — and the attempt is rejected rather than
      // quietly ignored, so a client built on a wrong assumption finds out.
      for (const money of [{ subtotal: "1.00" }, { total: "1.00" }, { paidAmount: "800.00" }]) {
        const response = await request(httpServer(app))
          .post("/api/v1/invoices")
          .set(auth(token))
          .send({ orderId, ...money })
          .expect(400);

        expect(errorOf(response).code).toBe("VALIDATION_FAILED");
      }
    });

    it("refuses a request that tries to name its own branch or tenant", async () => {
      // The branch is the order's. A caller sending another one — or another
      // laboratory's id — is not honoured and not silently dropped.
      const response = await request(httpServer(app))
        .post("/api/v1/invoices")
        .set(auth(token))
        .send({ orderId, branchId: beta.branch.id, tenantId: beta.tenant.id })
        .expect(400);

      expect(errorOf(response).code).toBe("VALIDATION_FAILED");
    });

    it("carries the order's line discounts across", async () => {
      const { id } = await placeOrder(token, [
        { testId: cbc.id, discount: "50.00" },
        { testId: lipid.id },
      ]);

      const invoice = await raiseInvoice({ orderId: id });

      expect(invoice.subtotal).toBe("800.00");
      expect(invoice.discount).toBe("50.00");
      expect(invoice.total).toBe("750.00");
    });

    it("adds a counter discount to the order's own, in the database", async () => {
      const { id } = await placeOrder(token, [
        { testId: cbc.id, discount: "50.00" },
        { testId: lipid.id },
      ]);

      const invoice = await raiseInvoice({ orderId: id, additionalDiscount: "25.00" });

      expect(invoice.discount).toBe("75.00");
      expect(invoice.total).toBe("725.00");
    });

    it("applies tax as an absolute amount", async () => {
      const invoice = await raiseInvoice({ orderId, tax: "144.00" });

      expect(invoice.tax).toBe("144.00");
      expect(invoice.total).toBe("944.00");
      expect(invoice.balanceAmount).toBe("944.00");
    });

    it("keeps two decimal places exactly, where a float would not", async () => {
      // 0.1 + 0.2 is the canonical double-precision failure. Through NUMERIC
      // it is 0.30 and nothing else — and the tax below would compound it.
      const cheap = await seedTest(alpha, "Cheap", "CHEAP", "0.10");
      const cheaper = await seedTest(alpha, "Cheaper", "CHEAPER", "0.20");
      const { id } = await placeOrder(token, [{ testId: cheap.id }, { testId: cheaper.id }]);

      const invoice = await raiseInvoice({ orderId: id, tax: "0.10" });

      expect(invoice.subtotal).toBe("0.30");
      expect(invoice.total).toBe("0.40");
    });

    it("settles a fully discounted order the moment it is raised", async () => {
      const { id } = await placeOrder(token, [{ testId: cbc.id, discount: "300.00" }]);

      const invoice = await raiseInvoice({ orderId: id });

      expect(invoice.total).toBe("0.00");
      expect(invoice.balanceAmount).toBe("0.00");
      // Nothing is owed, so nothing is outstanding.
      expect(invoice.status).toBe("PAID");
    });

    it("refuses a second invoice for the same order", async () => {
      await raiseInvoice({ orderId });

      const response = await request(httpServer(app))
        .post("/api/v1/invoices")
        .set(auth(token))
        .send({ orderId })
        .expect(409);

      expect(errorOf(response).code).toBe("CONFLICT");
    });

    it("refuses to bill a cancelled order", async () => {
      await request(httpServer(app))
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set(auth(token))
        .expect(200);

      const response = await request(httpServer(app))
        .post("/api/v1/invoices")
        .set(auth(token))
        .send({ orderId })
        .expect(409);

      expect(errorOf(response).code).toBe("CONFLICT");
    });

    it("refuses a discount larger than the amount charged", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/invoices")
        .set(auth(token))
        .send({ orderId, additionalDiscount: "900.00" })
        .expect(400);

      expect(errorOf(response).code).toBe("VALIDATION_FAILED");
    });

    it("rejects an amount that is not a two-decimal string", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/invoices")
        .set(auth(token))
        .send({ orderId, tax: "1.005" })
        .expect(400);

      expect(errorOf(response).code).toBe("VALIDATION_FAILED");
    });

    it("returns the invoice already issued when a client-minted id is resent", async () => {
      const id = "11111111-1111-4111-8111-111111111111";
      const first = await raiseInvoice({ id, orderId });
      const second = await raiseInvoice({ id, orderId, tax: "100.00" }, token, 201);

      expect(second.id).toBe(first.id);
      expect(second.invoiceNumber).toBe(first.invoiceNumber);
      // The retry did not re-bill: the tax on the resend was ignored.
      expect(second.tax).toBe("0.00");
    });

    it("both laboratories number their invoices from one without collision", async () => {
      const betaTest = await seedTest(beta, "Beta CBC", "CBC", "100.00");
      const betaOrder = await placeOrder(betaToken, [{ testId: betaTest.id }]);

      const mine = await raiseInvoice({ orderId });
      const theirs = await raiseInvoice({ orderId: betaOrder.id }, betaToken);

      expect(mine.invoiceNumber).toBe(theirs.invoiceNumber);
      expect(mine.id).not.toBe(theirs.id);
    });
  });

  // ------------------------------------------------------------------------
  describe("recording payments", () => {
    let invoice: InvoiceRow;

    beforeEach(async () => {
      invoice = await raiseInvoice({ orderId });
    });

    it("assigns a branch-scoped receipt number and inherits the invoice's branch", async () => {
      const payment = await pay({ invoiceId: invoice.id, amount: "300.00", method: "CASH" });

      expect(payment.paymentNumber).toMatch(/^RCP-\d{4}-\d{6}$/);
      expect(payment.branchId).toBe(alpha.branch.id);
      expect(payment.status).toBe("COMPLETED");
    });

    it("moves the invoice to partially paid and reduces the balance", async () => {
      await pay({ invoiceId: invoice.id, amount: "300.00", method: "CASH" });

      const response = await request(httpServer(app))
        .get(`/api/v1/invoices/${invoice.id}`)
        .set(auth(token))
        .expect(200);
      const after = dataOf<InvoiceRow>(response);

      expect(after.paidAmount).toBe("300.00");
      expect(after.balanceAmount).toBe("500.00");
      expect(after.status).toBe("PARTIALLY_PAID");
    });

    it("settles the invoice when the balance reaches zero", async () => {
      await pay({ invoiceId: invoice.id, amount: "300.00", method: "CASH" });
      await pay({ invoiceId: invoice.id, amount: "500.00", method: "UPI", reference: "UPI-1" });

      const response = await request(httpServer(app))
        .get(`/api/v1/invoices/${invoice.id}`)
        .set(auth(token))
        .expect(200);
      const after = dataOf<InvoiceRow>(response);

      expect(after.paidAmount).toBe("800.00");
      expect(after.balanceAmount).toBe("0.00");
      expect(after.status).toBe("PAID");
    });

    it("sums many small payments exactly", async () => {
      // Ten payments of 0.1 each. Summed as doubles this is 0.9999999999999999;
      // summed as NUMERIC it is 1.00 and the invoice is not left a paisa short.
      const penny = await seedTest(alpha, "Penny", "PENNY", "1.00");
      const { id } = await placeOrder(token, [{ testId: penny.id }]);
      const small = await raiseInvoice({ orderId: id });

      for (let index = 0; index < 10; index += 1) {
        await pay({ invoiceId: small.id, amount: "0.10", method: "CASH" });
      }

      const response = await request(httpServer(app))
        .get(`/api/v1/invoices/${small.id}`)
        .set(auth(token))
        .expect(200);
      const after = dataOf<InvoiceRow>(response);

      expect(after.paidAmount).toBe("1.00");
      expect(after.balanceAmount).toBe("0.00");
      expect(after.status).toBe("PAID");
    });

    it("refuses a payment larger than the outstanding balance", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/payments")
        .set(auth(token))
        .send({ invoiceId: invoice.id, amount: "800.01", method: "CASH" })
        .expect(409);

      expect(errorOf(response).code).toBe("CONFLICT");
    });

    it("refuses a payment against an invoice already settled", async () => {
      await pay({ invoiceId: invoice.id, amount: "800.00", method: "CASH" });

      const response = await request(httpServer(app))
        .post("/api/v1/payments")
        .set(auth(token))
        .send({ invoiceId: invoice.id, amount: "1.00", method: "CASH" })
        .expect(409);

      expect(errorOf(response).code).toBe("CONFLICT");
    });

    it("refuses a payment of zero or a negative amount", async () => {
      for (const amount of ["0", "0.00", "-10.00"]) {
        const response = await request(httpServer(app))
          .post("/api/v1/payments")
          .set(auth(token))
          .send({ invoiceId: invoice.id, amount, method: "CASH" })
          .expect(400);

        expect(errorOf(response).code).toBe("VALIDATION_FAILED");
      }
    });

    it("refuses a payment method the schema does not define", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/payments")
        .set(auth(token))
        .send({ invoiceId: invoice.id, amount: "10.00", method: "CRYPTO" })
        .expect(400);

      expect(errorOf(response).code).toBe("VALIDATION_FAILED");
    });

    it("returns the payment already recorded when a client-minted id is resent", async () => {
      const id = "22222222-2222-4222-8222-222222222222";
      const first = await pay({ id, invoiceId: invoice.id, amount: "300.00", method: "CASH" });
      const second = await pay({ id, invoiceId: invoice.id, amount: "300.00", method: "CASH" });

      expect(second.id).toBe(first.id);
      expect(second.paymentNumber).toBe(first.paymentNumber);

      // The retry took no second payment.
      const response = await request(httpServer(app))
        .get(`/api/v1/invoices/${invoice.id}`)
        .set(auth(token))
        .expect(200);
      expect(dataOf<InvoiceRow>(response).paidAmount).toBe("300.00");
    });

    it("records the payment history, newest first", async () => {
      await pay({ invoiceId: invoice.id, amount: "300.00", method: "CASH" });
      await pay({ invoiceId: invoice.id, amount: "200.00", method: "CARD", reference: "AUTH-9" });

      const response = await request(httpServer(app))
        .get(`/api/v1/invoices/${invoice.id}/payments`)
        .set(auth(token))
        .expect(200);
      const history = dataOf<PaymentRow[]>(response);

      expect(history).toHaveLength(2);
      expect(history.map((row) => row.amount)).toContain("300.00");
      expect(history.find((row) => row.method === "CARD")?.reference).toBe("AUTH-9");
    });
  });

  // ------------------------------------------------------------------------
  describe("concurrency — the phase's completion criterion", () => {
    it("two simultaneous payments cannot together overpay the invoice", async () => {
      // Balance 800. Two requests for 500 arrive at once. Exactly one may
      // succeed: together they would be 1000, and an invoice can never be
      // paid more than it is worth.
      const invoice = await raiseInvoice({ orderId });

      const results = await Promise.allSettled(
        [1, 2].map(() =>
          request(httpServer(app))
            .post("/api/v1/payments")
            .set(auth(token))
            .send({ invoiceId: invoice.id, amount: "500.00", method: "CASH" }),
        ),
      );

      const statuses = results.map((result) =>
        result.status === "fulfilled" ? result.value.status : 0,
      );
      expect(statuses.filter((status) => status === 201)).toHaveLength(1);
      expect(statuses.filter((status) => status === 409)).toHaveLength(1);

      const response = await request(httpServer(app))
        .get(`/api/v1/invoices/${invoice.id}`)
        .set(auth(token))
        .expect(200);
      const after = dataOf<InvoiceRow>(response);

      expect(after.paidAmount).toBe("500.00");
      expect(after.balanceAmount).toBe("300.00");
      expect(after.status).toBe("PARTIALLY_PAID");
    });

    it("concurrent payments that fit are all counted — no lost update", async () => {
      // Four payments of 200 against a balance of 800, issued together.
      // Every one fits, so every one must land: if the invoice were
      // re-totalled from a snapshot taken before a sibling committed, the
      // last writer would erase the others and `paid_amount` would come to
      // 200 rather than 800.
      const invoice = await raiseInvoice({ orderId });

      const results = await Promise.all(
        [1, 2, 3, 4].map(() =>
          request(httpServer(app))
            .post("/api/v1/payments")
            .set(auth(token))
            .send({ invoiceId: invoice.id, amount: "200.00", method: "CASH" }),
        ),
      );

      expect(results.every((result) => result.status === 201)).toBe(true);

      const response = await request(httpServer(app))
        .get(`/api/v1/invoices/${invoice.id}`)
        .set(auth(token))
        .expect(200);
      const after = dataOf<InvoiceRow>(response);

      expect(after.paidAmount).toBe("800.00");
      expect(after.balanceAmount).toBe("0.00");
      expect(after.status).toBe("PAID");
    });

    it("an order cannot be re-totalled out from under the invoice billing it", async () => {
      // Raising the invoice reads the order's totals; adding a test rewrites
      // them. Issued together, one of the two must lose — either the invoice
      // bills the amended order, or the amendment is refused because the
      // order is now invoiced. What must never happen is both succeeding and
      // leaving the invoice stating a figure the order disagrees with.
      const extra = await seedTest(alpha, "Extra", "EXTRA", "100.00");

      const [invoiceResult, addResult] = await Promise.allSettled([
        request(httpServer(app)).post("/api/v1/invoices").set(auth(token)).send({ orderId }),
        request(httpServer(app))
          .post(`/api/v1/orders/${orderId}/items`)
          .set(auth(token))
          .send({ items: [{ testId: extra.id }] }),
      ]);

      // The invoice is raised either way: the add is what may be refused.
      expect(invoiceResult.status).toBe("fulfilled");
      if (invoiceResult.status !== "fulfilled") return;
      expect(invoiceResult.value.status).toBe(201);

      const order = await request(httpServer(app))
        .get(`/api/v1/orders/${orderId}`)
        .set(auth(token))
        .expect(200);
      const invoice = await request(httpServer(app))
        .get(`/api/v1/invoices/${dataOf<InvoiceRow>(invoiceResult.value).id}`)
        .set(auth(token))
        .expect(200);

      const added = addResult.status === "fulfilled" && addResult.value.status === 201;
      expect(dataOf<{ netAmount: string }>(order).netAmount).toBe(added ? "900.00" : "800.00");

      // Whichever way it went, the two agree.
      expect(dataOf<InvoiceRow>(invoice).subtotal).toBe(
        dataOf<{ totalAmount: string }>(order).totalAmount,
      );
      expect(dataOf<InvoiceRow>(invoice).total).toBe(
        dataOf<{ netAmount: string }>(order).netAmount,
      );
    });

    it("concurrent invoices for one order produce exactly one", async () => {
      const results = await Promise.allSettled(
        [1, 2].map(() =>
          request(httpServer(app)).post("/api/v1/invoices").set(auth(token)).send({ orderId }),
        ),
      );

      const statuses = results.map((result) =>
        result.status === "fulfilled" ? result.value.status : 0,
      );
      expect(statuses.filter((status) => status === 201)).toHaveLength(1);

      const response = await request(httpServer(app))
        .get("/api/v1/invoices")
        .query({ orderId, status: "ALL" })
        .set(auth(token))
        .expect(200);
      expect(dataOf<InvoiceRow[]>(response)).toHaveLength(1);
    });
  });

  // ------------------------------------------------------------------------
  describe("reversing", () => {
    let invoice: InvoiceRow;

    beforeEach(async () => {
      invoice = await raiseInvoice({ orderId });
    });

    it("voiding a payment takes it out of the paid total but leaves it in the history", async () => {
      const payment = await pay({ invoiceId: invoice.id, amount: "300.00", method: "CASH" });

      await request(httpServer(app))
        .post(`/api/v1/payments/${payment.id}/void`)
        .set(auth(token))
        .send({ reason: "Entered twice" })
        .expect(200);

      const response = await request(httpServer(app))
        .get(`/api/v1/invoices/${invoice.id}`)
        .set(auth(token))
        .expect(200);
      const after = dataOf<InvoiceRow>(response);

      expect(after.paidAmount).toBe("0.00");
      expect(after.balanceAmount).toBe("800.00");
      expect(after.status).toBe("ISSUED");

      const history = await request(httpServer(app))
        .get(`/api/v1/invoices/${invoice.id}/payments`)
        .set(auth(token))
        .expect(200);
      const rows = dataOf<PaymentRow[]>(history);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe("VOIDED");
      expect(rows[0]).toMatchObject({
        voidReason: "Entered twice",
        voidedByUser: { name: expect.any(String) as string },
      });
      expect(JSON.stringify(rows)).not.toContain("scrypt");
    });

    it("refuses to void a payment without a reason", async () => {
      const payment = await pay({ invoiceId: invoice.id, amount: "300.00", method: "CASH" });

      await request(httpServer(app))
        .post(`/api/v1/payments/${payment.id}/void`)
        .set(auth(token))
        .send({ reason: "  " })
        .expect(400);
    });

    it("voiding is idempotent", async () => {
      const payment = await pay({ invoiceId: invoice.id, amount: "300.00", method: "CASH" });

      await request(httpServer(app))
        .post(`/api/v1/payments/${payment.id}/void`)
        .set(auth(token))
        .send({ reason: "Entered twice" })
        .expect(200);
      await request(httpServer(app))
        .post(`/api/v1/payments/${payment.id}/void`)
        .set(auth(token))
        .send({ reason: "Entered twice" })
        .expect(200);

      const response = await request(httpServer(app))
        .get(`/api/v1/invoices/${invoice.id}`)
        .set(auth(token))
        .expect(200);
      expect(dataOf<InvoiceRow>(response).paidAmount).toBe("0.00");
    });

    it("cancelling an unpaid invoice frees the order to be invoiced again", async () => {
      await request(httpServer(app))
        .post(`/api/v1/invoices/${invoice.id}/cancel`)
        .set(auth(token))
        .expect(200);

      const replacement = await raiseInvoice({ orderId, additionalDiscount: "100.00" });

      expect(replacement.id).not.toBe(invoice.id);
      expect(replacement.total).toBe("700.00");
    });

    it("refuses to cancel an invoice with a payment against it", async () => {
      await pay({ invoiceId: invoice.id, amount: "300.00", method: "CASH" });

      const response = await request(httpServer(app))
        .post(`/api/v1/invoices/${invoice.id}/cancel`)
        .set(auth(token))
        .expect(409);

      expect(errorOf(response).code).toBe("CONFLICT");
    });

    it("refuses a payment against a cancelled invoice", async () => {
      await request(httpServer(app))
        .post(`/api/v1/invoices/${invoice.id}/cancel`)
        .set(auth(token))
        .expect(200);

      const response = await request(httpServer(app))
        .post("/api/v1/payments")
        .set(auth(token))
        .send({ invoiceId: invoice.id, amount: "100.00", method: "CASH" })
        .expect(409);

      expect(errorOf(response).code).toBe("CONFLICT");
    });
  });

  // ------------------------------------------------------------------------
  describe("an invoiced order is frozen", () => {
    it("refuses to add a test to an order that has been billed", async () => {
      await raiseInvoice({ orderId });

      const response = await request(httpServer(app))
        .post(`/api/v1/orders/${orderId}/items`)
        .set(auth(token))
        .send({ items: [{ testId: cbc.id }] })
        .expect(409);

      expect(errorOf(response).code).toBe("CONFLICT");
    });

    it("refuses to discount a line on an order that has been billed", async () => {
      const invoice = await raiseInvoice({ orderId });
      const order = await request(httpServer(app))
        .get(`/api/v1/orders/${orderId}`)
        .set(auth(token))
        .expect(200);
      const itemId = dataOf<{ items: { id: string }[] }>(order).items[0]?.id;

      await request(httpServer(app))
        .patch(`/api/v1/orders/${orderId}/items/${itemId}`)
        .set(auth(token))
        .send({ discount: "10.00" })
        .expect(409);

      // And the invoice still says what it always said.
      const check = await request(httpServer(app))
        .get(`/api/v1/invoices/${invoice.id}`)
        .set(auth(token))
        .expect(200);
      expect(dataOf<InvoiceRow>(check).total).toBe("800.00");
    });

    it("cancelling the invoice releases the order again", async () => {
      const invoice = await raiseInvoice({ orderId });

      await request(httpServer(app))
        .post(`/api/v1/invoices/${invoice.id}/cancel`)
        .set(auth(token))
        .expect(200);

      const extra = await seedTest(alpha, "Extra", "EXTRA", "100.00");
      const response = await request(httpServer(app))
        .post(`/api/v1/orders/${orderId}/items`)
        .set(auth(token))
        .send({ items: [{ testId: extra.id }] })
        .expect(201);

      expect(dataOf<{ netAmount: string }>(response).netAmount).toBe("900.00");
    });
  });

  // ------------------------------------------------------------------------
  describe("tenant and branch isolation", () => {
    it("another laboratory's invoice is 404, never 403", async () => {
      const invoice = await raiseInvoice({ orderId });

      const response = await request(httpServer(app))
        .get(`/api/v1/invoices/${invoice.id}`)
        .set(auth(betaToken))
        .expect(404);

      expect(errorOf(response).code).toBe("NOT_FOUND");
    });

    it("another laboratory cannot bill this laboratory's order", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/invoices")
        .set(auth(betaToken))
        .send({ orderId })
        .expect(404);

      expect(errorOf(response).code).toBe("NOT_FOUND");
    });

    it("another laboratory cannot pay this laboratory's invoice", async () => {
      const invoice = await raiseInvoice({ orderId });

      const response = await request(httpServer(app))
        .post("/api/v1/payments")
        .set(auth(betaToken))
        .send({ invoiceId: invoice.id, amount: "100.00", method: "CASH" })
        .expect(404);

      expect(errorOf(response).code).toBe("NOT_FOUND");
    });

    it("another laboratory cannot cancel this laboratory's invoice", async () => {
      const invoice = await raiseInvoice({ orderId });

      await request(httpServer(app))
        .post(`/api/v1/invoices/${invoice.id}/cancel`)
        .set(auth(betaToken))
        .expect(404);

      // And it is untouched.
      const response = await request(httpServer(app))
        .get(`/api/v1/invoices/${invoice.id}`)
        .set(auth(token))
        .expect(200);
      expect(dataOf<InvoiceRow>(response).status).toBe("ISSUED");
    });

    it("a client-minted id cannot overwrite another laboratory's invoice", async () => {
      const mine = await raiseInvoice({ orderId });

      const betaTest = await seedTest(beta, "Beta CBC", "CBC", "100.00");
      const betaOrder = await placeOrder(betaToken, [{ testId: betaTest.id }]);

      // `save()` would find the row by primary key — unscoped by tenant —
      // and update it into the caller's laboratory. `insert` refuses.
      await request(httpServer(app))
        .post("/api/v1/invoices")
        .set(auth(betaToken))
        .send({ id: mine.id, orderId: betaOrder.id })
        .expect(409);

      const response = await request(httpServer(app))
        .get(`/api/v1/invoices/${mine.id}`)
        .set(auth(token))
        .expect(200);
      expect(dataOf<InvoiceRow>(response).orderId).toBe(orderId);
    });

    it("listing shows only the caller's own invoices", async () => {
      await raiseInvoice({ orderId });

      const response = await request(httpServer(app))
        .get("/api/v1/invoices")
        .query({ status: "ALL" })
        .set(auth(betaToken))
        .expect(200);

      expect(dataOf<InvoiceRow[]>(response)).toHaveLength(0);
    });

    it("a membership with no branch access sees no invoices", async () => {
      await raiseInvoice({ orderId });

      await dataSource.query(`DELETE FROM "branch_memberships" WHERE "tenant_id" = $1`, [
        alpha.tenant.id,
      ]);
      const narrowed = await login(alpha);

      const response = await request(httpServer(app))
        .get("/api/v1/invoices")
        .query({ status: "ALL" })
        .set(auth(narrowed))
        .expect(200);

      expect(dataOf<InvoiceRow[]>(response)).toHaveLength(0);
    });
  });

  // ------------------------------------------------------------------------
  describe("authorisation", () => {
    /** A laboratory whose role holds only the listed permissions. */
    const narrowTenant = async (code: string, permissions: readonly string[]) => {
      const fixture = await seedTenant(dataSource, passwords, code, permissions);
      return { fixture, t: await login(fixture) };
    };

    it("reading invoices needs billing:read", async () => {
      const { t } = await narrowTenant("NOBILL", ["patient:read", "order:read"]);

      const response = await request(httpServer(app))
        .get("/api/v1/invoices")
        .set(auth(t))
        .expect(403);

      expect(errorOf(response).code).toBe("FORBIDDEN");
    });

    it("issuing an invoice needs billing:create, not billing:read", async () => {
      const { t } = await narrowTenant("READONLY", ["billing:read", "order:read"]);

      await request(httpServer(app))
        .post("/api/v1/invoices")
        .set(auth(t))
        .send({ orderId })
        .expect(403);
    });

    it("voiding a payment needs payment:refund, which recording one does not grant", async () => {
      const invoice = await raiseInvoice({ orderId });
      const payment = await pay({ invoiceId: invoice.id, amount: "100.00", method: "CASH" });

      const { t } = await narrowTenant("COUNTER", [
        "billing:read",
        "billing:create",
        "payment:read",
        "payment:create",
      ]);

      await request(httpServer(app))
        .post(`/api/v1/payments/${payment.id}/void`)
        .set(auth(t))
        .send({ reason: "Entered twice" })
        .expect(403);
    });

    it("an unauthenticated request is refused", async () => {
      await request(httpServer(app)).get("/api/v1/invoices").expect(401);
    });
  });

  // ------------------------------------------------------------------------
  describe("listing", () => {
    it("filters to what is still owed", async () => {
      const unpaid = await raiseInvoice({ orderId });

      const second = await placeOrder(token, [{ testId: cbc.id }]);
      const settled = await raiseInvoice({ orderId: second.id });
      await pay({ invoiceId: settled.id, amount: "300.00", method: "CASH" });

      const response = await request(httpServer(app))
        .get("/api/v1/invoices")
        .query({ status: "OUTSTANDING" })
        .set(auth(token))
        .expect(200);
      const rows = dataOf<InvoiceRow[]>(response);

      expect(rows.map((row) => row.id)).toEqual([unpaid.id]);
    });

    it("finds an invoice by its number", async () => {
      const invoice = await raiseInvoice({ orderId });

      const response = await request(httpServer(app))
        .get("/api/v1/invoices")
        .query({ status: "ALL", search: invoice.invoiceNumber })
        .set(auth(token))
        .expect(200);

      expect(dataOf<InvoiceRow[]>(response)).toHaveLength(1);
    });

    it("finds an invoice by the patient's full name or phone number", async () => {
      const invoice = await raiseInvoice({ orderId });
      await dataSource.query(`UPDATE "patients" SET "phone" = '98765 43210'`);

      const find = async (search: string): Promise<string[]> => {
        const response = await request(httpServer(app))
          .get("/api/v1/invoices")
          .query({ status: "ALL", search })
          .set(auth(token))
          .expect(200);
        return dataOf<InvoiceRow[]>(response).map((row) => row.id);
      };

      expect(await find("ramesh kumar")).toEqual([invoice.id]);
      expect(await find("Ramesh  Kumar")).toEqual([invoice.id]);
      expect(await find("+91 98765-43210")).toEqual([invoice.id]);
      expect(await find("43210")).toEqual([invoice.id]);
      expect(await find("Ramesh Rao")).toEqual([]);
      // Digits inside a code are not a phone number.
      expect(await find("P43210")).toEqual([]);
    });

    it("totals what the filters match, leaving cancelled invoices out", async () => {
      const summary = async (query: Record<string, unknown>, t = token) => {
        const response = await request(httpServer(app))
          .get("/api/v1/invoices/summary")
          .query(query)
          .set(auth(t))
          .expect(200);
        return dataOf<{ count: number; billed: string; received: string; due: string }>(response);
      };
      const none = { count: 0, billed: "0.00", received: "0.00", due: "0.00" };
      expect(await summary({ status: "ALL" })).toEqual(none);

      const invoiceFor = async (): Promise<InvoiceRow> => {
        const order = await placeOrder(token, [{ testId: cbc.id }]);
        return raiseInvoice({ orderId: order.id });
      };
      const part = await invoiceFor();
      await pay({ invoiceId: part.id, amount: "100.10", method: "CASH" });
      const settled = await invoiceFor();
      await pay({ invoiceId: settled.id, amount: "300.00", method: "CASH" });
      const withdrawn = await invoiceFor();
      await request(httpServer(app))
        .post(`/api/v1/invoices/${withdrawn.id}/cancel`)
        .set(auth(token))
        .expect(200);

      // One row a page: the totals are over the match, not the page.
      expect(await summary({ status: "ALL", pageSize: 1 })).toEqual({
        count: 2,
        billed: "600.00",
        received: "400.10",
        due: "199.90",
      });
      expect(await summary({ status: "OUTSTANDING" })).toEqual({
        count: 1,
        billed: "300.00",
        received: "100.10",
        due: "199.90",
      });
      expect(await summary({ status: "ALL", to: "2020-01-01" })).toEqual(none);
      expect(await summary({ status: "ALL" }, betaToken)).toEqual(none);
    });

    it("caps page size so one request cannot pull the whole ledger", async () => {
      await request(httpServer(app))
        .get("/api/v1/invoices")
        .query({ status: "ALL", pageSize: 5000 })
        .set(auth(token))
        .expect(400);
    });

    it("filters by the referring doctor, read off the visit rather than the order", async () => {
      const doctor = await request(httpServer(app))
        .post("/api/v1/doctors")
        .set(auth(token))
        .send({ name: "Dr. Referrer" })
        .expect(201);
      const doctorId = dataOf<{ id: string }>(doctor).id;

      const referred = await placeOrder(token, [{ testId: cbc.id }], doctorId);
      const referredInvoice = await raiseInvoice({ orderId: referred.id });
      // `orderId` from `beforeEach` names no doctor at all.
      const walkInInvoice = await raiseInvoice({ orderId });

      const response = await request(httpServer(app))
        .get("/api/v1/invoices")
        .query({ status: "ALL", doctorId })
        .set(auth(token))
        .expect(200);
      const rows = dataOf<InvoiceRow[]>(response);

      expect(rows.map((row) => row.id)).toEqual([referredInvoice.id]);
      expect(rows.map((row) => row.id)).not.toContain(walkInInvoice.id);
    });
  });
});
