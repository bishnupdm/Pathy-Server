import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import cookieParser from "cookie-parser";
import request from "supertest";
import { DataSource } from "typeorm";

import { PasswordService } from "../src/auth/password.service.js";
import { bucketStarts, dayBefore, granularityFor, spanDays } from "../src/business/periods.js";
import { Branch } from "../src/branch/entities/branch.entity.js";
import type {
  BusinessAnalysis,
  DailyBusiness,
  ReferralRow,
  ReferralSummary,
} from "../src/business/business.service.js";
import type { ExpenseSummary, ExpenseView } from "../src/expenses/expenses.service.js";
import { Doctor } from "../src/doctors/entities/doctor.entity.js";
import { Test as LabTest } from "../src/master-data/entities/test.entity.js";
import type { OrderMoney } from "../src/orders/orders.service.js";
import type { InvoiceAgeing } from "../src/billing/billing.service.js";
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

/** The Business menu's figures (docs/UI_IMPLEMENTATION_PLAN.md §AZ). */
describe("business figures", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let beta: TenantFixture;
  let token: string;
  let betaToken: string;
  let cbc: LabTest;
  let doctor: Doctor;

  const today = new Date().toISOString().slice(0, 10);
  const window = `from=${today}&to=${today}`;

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

  const login = async (email: string, password: string): Promise<string> =>
    dataOf<TokenResponse>(
      await request(httpServer(app)).post("/api/v1/auth/login").send({ email, password }),
    ).accessToken;

  const get = async <T>(path: string, as = token): Promise<T> =>
    dataOf<T>(
      await request(httpServer(app))
        .get(`/api/v1/${path}`)
        .set({ Authorization: `Bearer ${as}` })
        .expect(200),
    );

  const send = (method: "post" | "put", path: string, body: object = {}, as = token) =>
    (method === "post"
      ? request(httpServer(app)).post(`/api/v1/${path}`)
      : request(httpServer(app)).put(`/api/v1/${path}`)
    )
      .set({ Authorization: `Bearer ${as}` })
      .send(body);

  const post = async <T>(path: string, body: object = {}, as = token): Promise<T> => {
    const response = await send("post", path, body, as);
    expect(response.status, JSON.stringify(response.body)).toBeLessThan(300);
    return dataOf<T>(response);
  };

  const seedTest = (fixture: TenantFixture) =>
    dataSource.getRepository(LabTest).save({
      tenantId: fixture.tenant.id,
      departmentId: fixture.department.id,
      requiresSpecimen: false,
      name: "Blood Count",
      code: "CBC",
      price: "1000.00",
      status: "ACTIVE" as const,
      version: 1,
    });

  /** One case, optionally billed and paid towards. */
  const makeCase = async (options: { doctorId?: string; bill?: boolean; pay?: string } = {}) => {
    const patient = await post<{ id: string }>("patients", {
      firstName: "Sample",
      lastName: "Patient",
      gender: "MALE",
    });
    const visit = await post<{ id: string }>("visits", {
      patientId: patient.id,
      ...(options.doctorId ? { doctorId: options.doctorId } : {}),
    });
    const order = await post<{ id: string }>("orders", {
      visitId: visit.id,
      items: [{ testId: cbc.id }],
    });
    if (!options.bill) return { order, invoice: null, payment: null };

    const invoice = await post<{ id: string }>("invoices", {
      orderId: order.id,
      additionalDiscount: "100.00",
    });
    const payment = options.pay
      ? await post<{ id: string }>("payments", {
          invoiceId: invoice.id,
          amount: options.pay,
          method: "UPI",
        })
      : null;
    return { order, invoice, payment };
  };

  const expense = (changes: object = {}) => ({
    branchId: alpha.branch.id,
    expenseDate: today,
    category: "REAGENTS",
    amount: "250.50",
    method: "CASH",
    ...changes,
  });

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    token = await login(alpha.user.email, alpha.password);
    betaToken = await login(beta.user.email, beta.password);
    cbc = await seedTest(alpha);
    doctor = await dataSource.getRepository(Doctor).save({
      tenantId: alpha.tenant.id,
      name: "Dr Sample",
      status: "ACTIVE" as const,
    });
  });

  it("adds up the day the same way on every page", async () => {
    const paid = await makeCase({ doctorId: doctor.id, bill: true, pay: "600.10" });
    const voided = await makeCase({ bill: true, pay: "50.00" });
    await post(`payments/${voided.payment?.id ?? ""}/void`, { reason: "Entered twice" });
    await makeCase();
    const gone = await makeCase({ bill: true });
    await post(`invoices/${gone.invoice?.id ?? ""}/cancel`);
    await post(`orders/${gone.order.id}/cancel`);
    await post("expenses", expense());
    const wrong = await post<ExpenseView>("expenses", expense({ amount: "9999.00" }));
    await post(`expenses/${wrong.id}/void`, { reason: "Entered twice" });

    const totals = {
      cases: 3,
      billed: "1800.00",
      received: "600.10",
      spent: "250.50",
      net: "349.60",
    };

    const daily = await get<DailyBusiness>(`business/daily?${window}`);
    expect(daily.totals).toEqual(totals);
    expect(daily.days).toEqual([{ day: today, ...totals }]);
    expect(daily.methods).toEqual([{ method: "UPI", count: 1, amount: "600.10" }]);
    expect(daily.collectors).toEqual([{ name: "ALPHA User", count: 1, amount: "600.10" }]);
    expect(daily.categories).toEqual([{ category: "REAGENTS", count: 1, amount: "250.50" }]);

    const analysis = await get<BusinessAnalysis>(`business/analysis?${window}`);
    expect(analysis.totals).toEqual(totals);
    expect(analysis.trend).toEqual([{ start: today, ...totals }]);
    expect(analysis.previous).toMatchObject({
      from: dayBefore(today, 1),
      to: dayBefore(today, 1),
      totals: { cases: 0, billed: "0.00" },
      // Nothing before is not a rise of any percentage.
      change: { billed: null },
    });
    expect(analysis.patients).toEqual({ total: 3, new: 3 });
    expect(analysis.tests).toEqual([{ name: "Blood Count", count: 3, value: "3000.00" }]);
    expect(analysis.departments).toEqual([{ name: "Biochemistry", count: 3, value: "3000.00" }]);
    expect(analysis.packages).toEqual([]);
    expect(analysis.branches).toEqual([{ id: alpha.branch.id, name: "ALPHA Main", ...totals }]);

    // By doctor, and "came by themselves" as a row of its own.
    const referrals = await get<ReferralRow[]>(`business/referrals?${window}`);
    expect(referrals.map((row) => [row.doctor?.name ?? null, row.cases, row.billed])).toEqual([
      ["Dr Sample", 1, "900.00"],
      [null, 2, "900.00"],
    ]);
    expect(referrals[0]).toMatchObject({
      patients: 1,
      received: "600.10",
      due: "299.90",
      share: "50.0",
    });
    expect(await get<ReferralSummary>(`business/referrals/summary?${window}`)).toEqual({
      doctors: 1,
      cases: 3,
      referredCases: 1,
      billed: "1800.00",
      referredBilled: "900.00",
      received: "600.10",
      due: "1199.90",
    });
    // Searching for one doctor does not make them the whole business.
    const [found, ...others] = await get<ReferralRow[]>(
      `business/referrals?${window}&search=sample`,
    );
    expect(others).toEqual([]);
    expect(found?.share).toBe("50.0");

    // The case report is the cases list, and its totals.
    expect(await get<OrderMoney>(`orders/money?${window}&status=LIVE`)).toEqual({
      cases: 3,
      price: "3000.00",
      discount: "200.00",
      value: "2800.00",
      received: "600.10",
      due: "1199.90",
      notBilled: { cases: 1, value: "1000.00" },
    });
    expect(await get<OrderMoney>(`orders/money?${window}&doctorId=${doctor.id}`)).toMatchObject({
      cases: 1,
      value: "900.00",
    });
    const live = await get<{ id: string; bill: { total: string } | null }[]>(
      `orders?${window}&status=LIVE`,
    );
    expect(live).toHaveLength(3);
    expect(live.find((row) => row.id === paid.order.id)?.bill).toMatchObject({
      total: "900.00",
      discount: "100.00",
      paidAmount: "600.10",
      balanceAmount: "299.90",
    });
    expect(await get<unknown[]>("orders?bill=PAID")).toEqual([]);

    // The other laboratory sees none of it.
    const theirs = await get<DailyBusiness>(`business/daily?${window}`, betaToken);
    expect(theirs.totals).toMatchObject({ cases: 0, billed: "0.00", spent: "0.00" });
    expect(await get<unknown[]>("business/referrals", betaToken)).toEqual([]);
    expect(await get<unknown[]>("expenses", betaToken)).toEqual([]);
  });

  it("compares with the days before, and knows a returning patient", async () => {
    const old = await makeCase({ bill: true, pay: "400.00" });
    await dataSource.query(
      `UPDATE orders SET created_at = now() - interval '1 day' WHERE id = $1`,
      [old.order.id],
    );
    await dataSource.query(
      `UPDATE invoices SET created_at = now() - interval '1 day' WHERE id = $1`,
      [old.invoice?.id],
    );
    await dataSource.query(`UPDATE payments SET paid_at = now() - interval '1 day' WHERE id = $1`, [
      old.payment?.id,
    ]);
    const [{ visit_id: visitId }] = await dataSource.query<[{ visit_id: string }]>(
      `SELECT visit_id FROM orders WHERE id = $1`,
      [old.order.id],
    );
    await post("orders", { visitId, items: [{ testId: cbc.id }] });
    await makeCase({ bill: true, pay: "500.00" });

    const analysis = await get<BusinessAnalysis>(`business/analysis?${window}`);
    expect(analysis.previous?.totals).toMatchObject({ cases: 1, received: "400.00" });
    expect(analysis.previous?.change).toMatchObject({
      cases: "100.0",
      billed: "0.0",
      received: "25.0",
    });
    expect(analysis.patients).toEqual({ total: 2, new: 1 });

    // Open-ended: closed at the first day, with nothing before it to compare.
    const all = await get<BusinessAnalysis>("business/analysis");
    expect(all.previous).toBeNull();
    expect(all.trend.map((point) => point.start)).toEqual([dayBefore(today, 1), today]);
  });

  it("sorts what is owed by how long it has been owed", async () => {
    const fresh = await makeCase({ bill: true, pay: "800.00" });
    const stale = await makeCase({ bill: true });
    await makeCase({ bill: true, pay: "900.00" });
    await dataSource.query(
      `UPDATE invoices SET created_at = now() - interval '45 days' WHERE id = $1`,
      [stale.invoice?.id],
    );

    expect(await get<InvoiceAgeing>("invoices/ageing")).toEqual({
      "0_7": { count: 1, due: "100.00" },
      "8_30": { count: 0, due: "0.00" },
      "31_90": { count: 1, due: "900.00" },
      OVER_90: { count: 0, due: "0.00" },
    });
    const ids = async (query: string) =>
      (await get<{ id: string }[]>(`invoices?status=OUTSTANDING&${query}`)).map((row) => row.id);
    expect(await ids("age=31_90")).toEqual([stale.invoice?.id]);
    expect(await ids("sort=OLDEST")).toEqual([stale.invoice?.id, fresh.invoice?.id]);
    expect(await ids("sort=LARGEST_DUE")).toEqual([stale.invoice?.id, fresh.invoice?.id]);
  });

  it("records, corrects and voids an expense, and never deletes one", async () => {
    const made = await post<ExpenseView>("expenses", expense({ paidTo: "  Sample Supplier  " }));
    expect(made).toMatchObject({
      amount: "250.50",
      paidTo: "Sample Supplier",
      status: "RECORDED",
      recordedBy: "ALPHA User",
      branch: { name: "ALPHA Main" },
    });
    expect(made).not.toHaveProperty("createdByUser");

    const { branchId, ...fields } = expense({ amount: "300.00", category: "OFFICE" });
    expect(branchId).toBe(alpha.branch.id);
    const corrected = dataOf<ExpenseView>(
      await send("put", `expenses/${made.id}`, { ...fields, expectedVersion: 1 }).expect(200),
    );
    expect(corrected).toMatchObject({ amount: "300.00", category: "OFFICE", paidTo: null });
    // Somebody still holding the first version does not write over it.
    await send("put", `expenses/${made.id}`, { ...fields, expectedVersion: 1 }).expect(409);

    expect(await get<ExpenseSummary>(`expenses/summary?${window}`)).toEqual({
      count: 1,
      total: "300.00",
      categories: [{ category: "OFFICE", count: 1, total: "300.00" }],
    });

    await send("post", `expenses/${made.id}/void`, { reason: "  " }).expect(400);
    await post(`expenses/${made.id}/void`, { reason: "Not ours" });
    await send("post", `expenses/${made.id}/void`, { reason: "Again" }).expect(409);
    await send("put", `expenses/${made.id}`, { ...fields, expectedVersion: 3 }).expect(409);
    expect(await get<ExpenseSummary>("expenses/summary")).toMatchObject({ total: "0.00" });
    expect(await get<ExpenseView[]>("expenses")).toMatchObject([
      { status: "VOIDED", voidReason: "Not ours" },
    ]);
  });

  it("refuses an expense that is not one", async () => {
    for (const bad of [
      { amount: "0" },
      { amount: "-5" },
      { amount: "1.234" },
      { category: "GIFTS" },
      { expenseDate: "yesterday" },
    ]) {
      await send("post", "expenses", expense(bad)).expect(400);
    }
    const elsewhere = await dataSource.getRepository(Branch).save({
      tenantId: alpha.tenant.id,
      name: "Closed to them",
      code: "OTHER",
      status: "ACTIVE" as const,
    });
    await send("post", "expenses", expense({ branchId: elsewhere.id })).expect(403);
    await send("post", "expenses", expense({ branchId: beta.branch.id })).expect(403);

    const ours = await post<ExpenseView>("expenses", expense());
    await send("post", `expenses/${ours.id}/void`, { reason: "x" }, betaToken).expect(404);
  });

  it("shows each reader only what they were given", async () => {
    await post("expenses", expense());
    const manager = await seedColleague(dataSource, passwords, alpha, "MANAGER", ["business:read"]);
    const cashier = await seedColleague(dataSource, passwords, alpha, "CASHIER", [
      "billing:read",
      "order:read",
    ]);
    const asManager = await login(manager.user.email, manager.password);
    const asCashier = await login(cashier.user.email, cashier.password);
    const refused = async (path: string, as: string) => {
      const response = await request(httpServer(app))
        .get(`/api/v1/${path}`)
        .set({ Authorization: `Bearer ${as}` });
      expect(response.status, path).toBe(403);
      expect(errorOf(response).code).toBe("FORBIDDEN");
    };

    // Spending is left out, never shown as zero.
    const daily = await get<DailyBusiness>(`business/daily?${window}`, asManager);
    expect(daily.totals).toEqual({ cases: 0, billed: "0.00", received: "0.00" });
    expect(daily).not.toHaveProperty("categories");
    expect(daily.days).toEqual([]);
    const analysis = await get<BusinessAnalysis>(`business/analysis?${window}`, asManager);
    expect(analysis.trend[0]).not.toHaveProperty("spent");
    await refused("expenses", asManager);
    await refused("orders/money", asManager);

    await get("invoices/ageing", asCashier);
    for (const path of ["business/daily", "business/referrals", "orders/money", "expenses"]) {
      await refused(path, asCashier);
    }
  });
});

describe("periods", () => {
  it("counts both ends", () => {
    expect(spanDays("2026-12-26", "2026-12-26")).toBe(1);
    expect(spanDays("2026-02-27", "2026-03-01")).toBe(3);
    expect(dayBefore("2026-03-01", 1)).toBe("2026-02-28");
  });

  it("draws fewer, wider points as the period grows", () => {
    expect(granularityFor("2026-12-01", "2026-12-31")).toBe("day");
    expect(granularityFor("2026-12-01", "2027-01-01")).toBe("week");
    expect(granularityFor("2026-01-01", "2026-12-31")).toBe("month");
  });

  it("starts weeks on Monday and months on the first, as PostgreSQL does", () => {
    // 2026-12-26 is a Saturday.
    expect(bucketStarts("2026-12-26", "2026-12-29", "week")).toEqual(["2026-12-21", "2026-12-28"]);
    expect(bucketStarts("2026-11-30", "2027-01-02", "month")).toEqual([
      "2026-11-01",
      "2026-12-01",
      "2027-01-01",
    ]);
  });
});
