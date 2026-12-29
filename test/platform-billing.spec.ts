import { company } from "./platform-billing-environment.js";
import "./environment.js";

import { createHmac, randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test as NestTest } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { AppModule } from "../src/app.module.js";
import { PasswordService } from "../src/auth/password.service.js";
import { configureApp } from "../src/bootstrap.js";
import { MailService } from "../src/common/mail/mail.service.js";
import { PDF_RENDERER } from "../src/pdf/pdf-renderer.js";
import { isGstin } from "../src/platform/billing/gst.js";
import type { PlatformInvoice } from "../src/platform/billing/invoices.service.js";
import type { PlanView } from "../src/platform/billing/plan-view.service.js";
import type { PlanRow } from "../src/platform/billing/plans.service.js";
import type { PlatformSettings } from "../src/platform/billing/settings.service.js";
import type { PlanDto, SettingsDto } from "../src/platform/dto/billing.dto.js";
import { PlatformWorkerService } from "../src/platform/platform-worker.service.js";
import { dataOf, errorOf, seedColleague, truncateAll } from "./fixtures.js";
import type { TenantFixture } from "./fixtures.js";
import { Platform } from "./platform-fixtures.js";

/** Maharashtra, and one that is not. */
const HERE = "27AAPFU0939F1ZV";
const SELLER: SettingsDto = {
  sellerName: "Atul Software",
  sellerAddress: "1 Main Road\nPune",
  sellerEmail: "billing@lab.example",
  sellerPhone: "+91 20 1234 5678",
  sellerGstin: HERE,
  sacCode: "997331",
  taxRate: "18",
  invoicePrefix: "INV",
  graceDays: 7,
  keepClosedDays: null,
};
const SMALL: PlanDto = {
  name: "Small",
  description: "For one collection centre",
  monthlyPrice: "1000",
  yearlyPrice: "10000",
  maxBranches: 1,
  maxCasesPerMonth: 2,
  reportsIncluded: true,
  isPublic: true,
  position: 1,
  active: true,
};
const BIG: PlanDto = {
  ...SMALL,
  name: "Big",
  monthlyPrice: "3000",
  yearlyPrice: null,
  maxBranches: null,
  maxCasesPerMonth: null,
  position: 2,
};
const DETAILS = { name: "Alpha Labs LLP", address: "2 Side Road", stateCode: "27", gstin: null };
const DAY = 86_400_000;

describe("plans and payments", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let platform: Platform;
  let alpha: TenantFixture;
  let mailWorks = true;
  const sent: { to: string; subject: string; text: string }[] = [];

  beforeAll(async () => {
    const moduleRef = await NestTest.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({
        available: () => true,
        send: (message: (typeof sent)[number]) => {
          if (!mailWorks) return Promise.reject(new Error("refused"));
          sent.push(message);
          return Promise.resolve();
        },
      })
      // The page itself, so that what it says can be read.
      .overrideProvider(PDF_RENDERER)
      .useValue({ render: (html: string) => Promise.resolve(Buffer.from(html)) })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
    configureApp(app as NestExpressApplication);
    await app.init();
    dataSource = moduleRef.get(DataSource);
    platform = new Platform(app, dataSource);
  });
  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await truncateAll(dataSource);
    sent.length = 0;
    mailWorks = true;
    company.links.length = 0;
    company.down = false;
    await platform.reset();
    alpha = await platform.laboratory("ALPHA");
  });

  // ----------------------------------------------------------------- helpers

  const http = () => platform.http();
  const owner = (lab = alpha) => platform.owner(lab);
  const viewOf = async (lab = alpha) =>
    dataOf<PlanView>(await (await owner(lab))("get", "account/plan").expect(200));

  /** Everything needed to sell: who sells, two plans, and billing begun a year ago. */
  const open = async (seller: Partial<SettingsDto> = {}) => {
    const call = await platform.operator();
    await call("put", "settings", { ...SELLER, ...seller }).expect(200);
    const small = dataOf<PlanRow>(await call("post", "plans", SMALL).expect(201));
    const big = dataOf<PlanRow>(await call("post", "plans", BIG).expect(201));
    await call("post", "settings/start-billing").expect(200);
    await dataSource.query(
      `UPDATE "platform_settings" SET "billing_started_at" = now() - interval '1 year'`,
    );
    return { call, small, big };
  };
  const choose = async (planId: string, cycle = "MONTHLY", lab = alpha) => {
    const call = await owner(lab);
    await call("put", "account/plan/details", DETAILS).expect(200);
    return dataOf<PlanView>(
      await call("post", "account/plan/choose", { planId, cycle }).expect(200),
    );
  };
  const link = async (lab = alpha) =>
    dataOf<{ url: string }>(await (await owner(lab))("post", "account/plan/pay").expect(200)).url;
  const message = (linkId: string, paymentId: string, event = "payment_link.paid") =>
    JSON.stringify({
      event,
      payload: {
        payment_link: { entity: { id: linkId } },
        payment: { entity: { id: paymentId } },
      },
    });
  const deliver = (body: string, secret = "a webhook secret") =>
    http()
      .post("/api/v1/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("X-Razorpay-Signature", createHmac("sha256", secret).update(body).digest("hex"))
      .send(body);
  /** Paid on the company's page, and the company says so. */
  const pay = async (paymentId: string = `pay_${randomUUID().slice(0, 8)}`, lab = alpha) => {
    await link(lab);
    await deliver(message(company.links.at(-1)?.id ?? "", paymentId)).expect(200);
  };
  const run = () => app.get(PlatformWorkerService).runAll();
  const move = (column: string, by: string, lab = alpha) =>
    dataSource.query(
      column === "trial_ends_at"
        ? `UPDATE "tenants" SET "trial_ends_at" = now() + $2::interval WHERE "id" = $1`
        : `UPDATE "subscriptions" SET "paid_until" = now() + $2::interval WHERE "tenant_id" = $1`,
      [lab.tenant.id, by],
    );
  /** No such visit: 404 says a case may be added, 402 that it may not. */
  const addCase = async (lab = alpha) =>
    (
      await (
        await owner(lab)
      )("post", "orders", {
        visitId: randomUUID(),
        items: [{ testId: randomUUID() }],
      })
    ).status;
  const inDays = (date: Date | string | null | undefined) =>
    // Adding nothing turns a minus zero into a zero.
    Math.round((new Date(date ?? 0).getTime() - Date.now()) / DAY) + 0;

  // ------------------------------------------------------------------- stages

  it("charges nobody, and stops nobody, until billing starts", async () => {
    await move("trial_ends_at", "-90 days");
    expect(await viewOf()).toMatchObject({ stage: "TRIAL", onSale: false, plan: null });
    expect(await addCase()).toBe(404);
    await run();
    expect(sent).toEqual([]);

    const call = await platform.operator();
    expect(errorOf(await call("post", "settings/start-billing").expect(409)).message).toContain(
      "add a plan",
    );
    await call("put", "settings", SELLER).expect(200);
    await call("post", "settings/start-billing").expect(409);
    await call("post", "plans", { ...SMALL, isPublic: false }).expect(201);
    await call("post", "settings/start-billing").expect(409);
    await call("post", "plans", BIG).expect(201);
    const started = dataOf<PlatformSettings>(
      await call("post", "settings/start-billing").expect(200),
    );

    // A trial long over is not cut off at a stroke: its days are counted from now.
    const view = await viewOf();
    expect(view).toMatchObject({ stage: "DUE", onSale: true });
    expect(inDays(view.restrictedFrom)).toBe(7);
    expect(await addCase()).toBe(404);
    const again = dataOf<PlatformSettings>(
      await call("post", "settings/start-billing").expect(200),
    );
    expect(again.billingStartedAt).toBe(started.billingStartedAt);
  });

  it("goes from trial to due to no new cases, and leaves everything else working", async () => {
    await open();
    expect(await viewOf()).toMatchObject({ stage: "TRIAL" });
    await move("trial_ends_at", "-6 days");
    expect(await viewOf()).toMatchObject({ stage: "DUE" });
    expect(await addCase()).toBe(404);

    await move("trial_ends_at", "-8 days");
    expect(await viewOf()).toMatchObject({ stage: "RESTRICTED" });
    const call = await owner();
    const refused = errorOf(
      await call("post", "orders", {
        visitId: randomUUID(),
        items: [{ testId: randomUUID() }],
      }).expect(402),
    );
    expect(refused.code).toBe("FEATURE_NOT_ENABLED");
    expect(refused.message).toContain("Everything already here still works");
    await call("get", "patients").expect(200);
    await call("post", "patients", { firstName: "Ravi", gender: "MALE" }).expect(201);
    await call("get", "invoices").expect(200);
  });

  it("leaves a laboratory from before trials alone", async () => {
    await open();
    await dataSource.query(`UPDATE "tenants" SET "trial_ends_at" = NULL`);
    expect(await viewOf()).toMatchObject({ stage: "NONE", coveredUntil: null });
    expect(await addCase()).toBe(404);
  });

  // ------------------------------------------------------------------- buying

  it("sells a plan: chosen, charged, paid once, and an invoice", async () => {
    const { small } = await open();
    const call = await owner();
    expect(
      errorOf(
        await call("post", "account/plan/choose", { planId: small.id, cycle: "MONTHLY" }).expect(
          409,
        ),
      ).message,
    ).toContain("who the invoice is for");
    await call("post", "account/plan/pay").expect(409);

    const chosen = await choose(small.id);
    expect(chosen.stage).toBe("TRIAL");
    expect(chosen.invoices).toHaveLength(1);
    expect(chosen.invoices[0]).toMatchObject({
      status: "DUE",
      number: null,
      price: "1000.00",
      cgst: "90.00",
      sgst: "90.00",
      igst: "0.00",
      total: "1180.00",
    });
    // They keep the days left of the trial, before it has to be paid.
    expect(inDays(chosen.invoices[0]?.dueAt)).toBe(10);

    const url = await link();
    expect(url).toBe("https://pay.example/1");
    expect(await link()).toBe(url);
    expect(company.links).toHaveLength(1);
    expect(company.links[0]).toMatchObject({
      amount: 118_000,
      callback_url: "https://lab.example/settings/plan?paid=1",
    });
    expect(Buffer.from(company.authorization.slice(6), "base64").toString()).toBe(
      "rzp_test_key:a key secret",
    );

    // The same message, twice at once: as it comes when an answer is slow.
    await Promise.all([1, 2].map(() => deliver(message("plink_1", "pay_1")).expect(200)));
    const paid = await viewOf();
    expect(paid).toMatchObject({ stage: "ACTIVE", plan: { name: "Small", price: "1000.00" } });
    expect(paid.invoices).toHaveLength(1);
    expect(paid.invoices[0]).toMatchObject({
      status: "PAID",
      paidHow: "ONLINE",
      paymentReference: "pay_1",
    });
    expect(paid.invoices[0]?.number).toMatch(/^INV\/\d\d-\d\d\/000001$/);
    // From the end of the trial, not from today.
    expect(inDays(paid.invoices[0]?.periodStartsAt)).toBe(10);
    expect(inDays(paid.coveredUntil)).toBeGreaterThanOrEqual(38);

    await run();
    expect(sent.map((email) => [email.to, email.subject])).toEqual([
      ["user@alpha.test", "Payment received for ALPHA Laboratories"],
    ]);

    // A second payment for the same thing is kept from looking like the first.
    await deliver(message("plink_1", "pay_2")).expect(200);
    expect(sent.at(-1)).toMatchObject({ to: "oncall@lab.example" });
    expect(sent.at(-1)?.text).toContain("pay_2");
    expect((await viewOf()).coveredUntil).toBe(paid.coveredUntil);
  });

  it("believes only the payment company, and only about payments", async () => {
    const { small } = await open();
    await choose(small.id);
    await link();
    await deliver(message("plink_1", "pay_1"), "somebody else's secret").expect(400);
    await http()
      .post("/api/v1/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .send(message("plink_1", "pay_1"))
      .expect(400);
    await deliver(message("plink_1", "pay_1", "payment_link.expired")).expect(200);
    // This company may sell other things through the same account.
    await deliver(message("plink_elsewhere", "pay_1")).expect(200);
    expect(await viewOf()).toMatchObject({ stage: "TRIAL", plan: null });
  });

  it("finds a payment nobody told it about", async () => {
    const { small } = await open();
    await choose(small.id);
    await link();
    const call = await owner();
    expect(dataOf<PlanView>(await call("post", "account/plan/check").expect(200)).stage).toBe(
      "TRIAL",
    );
    Object.assign(company.links[0] ?? {}, {
      status: "paid",
      payments: [{ payment_id: "pay_9", status: "captured" }],
    });
    expect(dataOf<PlanView>(await call("post", "account/plan/check").expect(200))).toMatchObject({
      stage: "ACTIVE",
      invoices: [{ paymentReference: "pay_9" }],
    });
  });

  it("says so when the payment page cannot be made, and the charge stays", async () => {
    const { small } = await open();
    await choose(small.id);
    company.down = true;
    const call = await owner();
    await call("post", "account/plan/pay").expect(503);
    company.down = false;
    await call("post", "account/plan/pay").expect(200);
  });

  it("taxes by where the two of them are", async () => {
    const { call, small } = await open();
    const lab = await owner();
    const totals = async (details: object) => {
      const [due] = dataOf<PlanView>(
        await lab("put", "account/plan/details", { ...DETAILS, ...details }).expect(200),
      ).invoices;
      return due && [due.taxable, due.cgst, due.sgst, due.igst, due.total];
    };
    await choose(small.id);
    expect(await totals({})).toEqual(["1000.00", "90.00", "90.00", "0.00", "1180.00"]);
    expect(await totals({ stateCode: "29" })).toEqual([
      "1000.00",
      "0.00",
      "0.00",
      "180.00",
      "1180.00",
    ]);
    // A price that does not divide: the two halves are what add up to the total.
    await call("put", `plans/${small.id}`, { ...SMALL, monthlyPrice: "999.95" }).expect(200);
    await choose(small.id);
    expect(await totals({})).toEqual(["999.95", "90.00", "90.00", "0.00", "1179.95"]);
    // Not registered, no tax.
    await call("put", "settings", { ...SELLER, sellerGstin: "" }).expect(200);
    await choose(small.id);
    expect(await totals({})).toEqual(["999.95", "0.00", "0.00", "0.00", "999.95"]);

    await lab("put", "account/plan/details", { ...DETAILS, gstin: "27AAPFU0939F1ZX" }).expect(400);
    await lab("put", "account/plan/details", { ...DETAILS, stateCode: "29", gstin: HERE }).expect(
      400,
    );
    expect([HERE, "27AAPFU0939F1ZX", "99AAPFU0939F1ZV", ""].map(isGstin)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it("numbers invoices in one unbroken run, however they arrive", async () => {
    const { small } = await open();
    const labs = [alpha, await platform.laboratory("BETA"), await platform.laboratory("GAMMA")];
    for (const lab of labs) {
      await choose(small.id, "MONTHLY", lab);
      await link(lab);
    }
    await Promise.all(company.links.map(({ id }) => deliver(message(id, `pay_${id}`)).expect(200)));
    const numbers = await dataSource.query<{ number: string }[]>(
      `SELECT "number" FROM "platform_invoices" ORDER BY "number"`,
    );
    expect(numbers.map((row) => row.number.slice(-6))).toEqual(["000001", "000002", "000003"]);
  });

  // ------------------------------------------------------- changing and going on

  it("starts a bigger plan today, less what is unused, and a smaller one next time", async () => {
    const { small, big } = await open();
    await choose(small.id);
    await pay();
    await move("paid_until", "15 days");

    const offers = (view: PlanView, id: string) =>
      view.plans.find((plan) => plan.id === id)?.offers.map((offer) => [offer.cycle, offer.starts]);
    const before = await viewOf();
    expect(offers(before, small.id)).toEqual([
      ["MONTHLY", "CURRENT"],
      ["YEARLY", "NEXT"],
    ]);
    expect(offers(before, big.id)).toEqual([["MONTHLY", "TODAY"]]);

    const chosen = await choose(big.id);
    const due = chosen.invoices[0];
    expect(Number(due?.credit)).toBeGreaterThan(470);
    expect(Number(due?.credit)).toBeLessThan(550);
    expect(chosen.plan?.name).toBe("Small");
    await pay();
    const upgraded = await viewOf();
    expect(upgraded.plan).toMatchObject({ name: "Big", price: "3000.00", maxBranches: null });
    expect(inDays(upgraded.invoices[0]?.periodStartsAt)).toBe(0);
    expect(inDays(upgraded.coveredUntil)).toBeGreaterThanOrEqual(27);

    const down = await choose(small.id);
    expect(down).toMatchObject({ plan: { name: "Big" }, next: { name: "Small" } });
    expect(down.invoices.filter((one) => one.status === "DUE")).toEqual([]);
    await move("paid_until", "3 days");
    await run();
    expect((await viewOf()).invoices[0]).toMatchObject({
      status: "DUE",
      planName: "Small",
      price: "1000.00",
    });
    await pay();
    expect(await viewOf()).toMatchObject({ plan: { name: "Small" }, next: null });
  });

  it("renews on the terms agreed, once, and joins the two periods up", async () => {
    const { call, small } = await open();
    await choose(small.id, "YEARLY");
    await pay();
    await call("put", `plans/${small.id}`, { ...SMALL, yearlyPrice: "20000", active: false });
    await run();
    expect((await viewOf()).invoices).toHaveLength(1);

    await move("paid_until", "6 days");
    await Promise.all([run(), run()]);
    const due = (await viewOf()).invoices.filter((one) => one.status === "DUE");
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ price: "10000.00", cycle: "YEARLY" });
    expect(inDays(due[0]?.dueAt)).toBe(6);

    // Paid late but inside the grace days: no day is given away or lost.
    await move("paid_until", "-2 days");
    expect((await viewOf()).stage).toBe("DUE");
    await pay();
    const renewed = await viewOf();
    expect(renewed.stage).toBe("ACTIVE");
    expect(inDays(renewed.invoices[0]?.periodStartsAt)).toBe(-2);

    // Paid long after: from the day they came back.
    await move("paid_until", "-30 days");
    expect((await viewOf()).stage).toBe("RESTRICTED");
    await run();
    await pay();
    expect(inDays((await viewOf()).invoices[0]?.periodStartsAt)).toBe(0);
  });

  it("gives up an upgrade nobody paid for, so that the plan can renew", async () => {
    const { small, big } = await open();
    await choose(small.id);
    await pay();
    await move("paid_until", "5 days");
    await choose(big.id);
    await link();
    expect(inDays((await viewOf()).invoices[0]?.dueAt)).toBe(5);
    await dataSource.query(
      `UPDATE "platform_invoices" SET "due_at" = now() - interval '1 hour' WHERE "status" = 'DUE'`,
    );
    await run();
    expect((await viewOf()).invoices[0]).toMatchObject({ status: "DUE", planName: "Small" });
    expect(company.links.at(-1)?.status).toBe("cancelled");
  });

  it("stops on the day paid for when it is cancelled, and can be taken up again", async () => {
    const { small } = await open();
    const call = await owner();
    await call("post", "account/plan/cancel").expect(409);
    await choose(small.id);
    // Thought better of before paying anything.
    expect(
      dataOf<PlanView>(await call("post", "account/plan/cancel").expect(200)).invoices,
    ).toEqual([]);

    await choose(small.id);
    await pay();
    expect(dataOf<PlanView>(await call("post", "account/plan/cancel").expect(200))).toMatchObject({
      stage: "ACTIVE",
      cancelled: true,
    });
    await call("post", "account/plan/cancel").expect(409);
    await move("paid_until", "3 days");
    await run();
    expect((await viewOf()).invoices.filter((one) => one.status === "DUE")).toEqual([]);
    await move("paid_until", "-1 hour");
    expect((await viewOf()).stage).toBe("RESTRICTED");
    expect(await addCase()).toBe(402);

    const back = await choose(small.id);
    expect(back).toMatchObject({ stage: "DUE", cancelled: false });
    await pay();
    expect((await viewOf()).stage).toBe("ACTIVE");
  });

  it("honours money sent for a charge that had been given up", async () => {
    const { small, big } = await open();
    await choose(small.id);
    await link();
    await choose(big.id);
    expect(company.links[0]?.status).toBe("cancelled");
    await deliver(message("plink_1", "pay_1")).expect(200);
    const view = await viewOf();
    expect(view).toMatchObject({ stage: "ACTIVE", plan: { name: "Small" } });
    expect(view.invoices.map((one) => one.status)).toEqual(["PAID"]);
  });

  it("holds a plan to its cases and its branches", async () => {
    const { small } = await open();
    await choose(small.id);
    await pay();
    const call = await owner();
    const branch = { name: "Second", code: "TWO" };
    expect(errorOf(await call("post", "branches", branch).expect(402)).message).toContain(
      "allows 1 branch.",
    );
    expect(await addCase()).toBe(404);

    const [patient] = await dataSource.query<{ id: string }[]>(
      `INSERT INTO "patients" ("tenant_id", "patient_code", "first_name", "gender")
       VALUES ($1, 'P1', 'Ravi', 'MALE') RETURNING "id"`,
      [alpha.tenant.id],
    );
    const [visit] = await dataSource.query<{ id: string }[]>(
      `INSERT INTO "visits" ("tenant_id", "branch_id", "patient_id", "visit_number")
       VALUES ($1, $2, $3, 'V1') RETURNING "id"`,
      [alpha.tenant.id, alpha.branch.id, patient?.id],
    );
    await dataSource.query(
      `INSERT INTO "orders" ("tenant_id", "branch_id", "patient_id", "visit_id", "order_number",
                             "status", "created_at")
       SELECT $1, $2, $3, $4, 'O' || n, CASE n WHEN 3 THEN 'CANCELLED' ELSE 'CONFIRMED' END,
              CASE n WHEN 4 THEN now() - interval '40 days' ELSE now() END
         FROM generate_series(1, 4) n`,
      [alpha.tenant.id, alpha.branch.id, patient?.id, visit?.id],
    );
    expect((await viewOf()).usage).toEqual({ branches: 1, casesThisMonth: 2 });
    expect(await addCase()).toBe(402);
  });

  // ---------------------------------------------------------------- reminders

  it("tells the owner each step once, and only the latest one", async () => {
    const { small } = await open();
    await run();
    expect(sent).toEqual([]);
    await move("trial_ends_at", "2 days 12 hours");
    await run();
    await run();
    expect(sent.map((email) => email.subject)).toEqual([
      expect.stringMatching(/^The trial for ALPHA Laboratories ends on /),
    ]);
    expect(sent[0]?.text).toContain("https://lab.example/settings/plan");

    // Two steps passed while the server was off: one email.
    await dataSource.query(
      `UPDATE "tenants" SET "trial_ends_at" = "trial_ends_at" - interval '10 days'`,
    );
    sent.length = 0;
    await run();
    expect(sent.map((email) => email.subject)).toEqual([
      "New cases are paused at ALPHA Laboratories",
    ]);

    await choose(small.id);
    await pay();
    sent.length = 0;
    await run();
    await move("paid_until", "6 days 12 hours");
    await run();
    await run();
    expect(sent.map((email) => email.subject)).toEqual([
      "Payment received for ALPHA Laboratories",
      expect.stringMatching(/^The plan for ALPHA Laboratories renews on /),
    ]);
    expect(sent[1]?.text).toContain("Pay ₹1,180.00:\nhttps://lab.example/settings/plan");
  });

  it("tries an email again, and gives up in the end", async () => {
    const { small } = await open();
    await choose(small.id);
    await pay();
    mailWorks = false;
    const state = async () =>
      (
        await dataSource.query<{ attempts: number; failed: boolean; sent: boolean }[]>(
          `SELECT "attempts", "failed_at" IS NOT NULL AS "failed", "sent_at" IS NOT NULL AS "sent"
             FROM "platform_emails"`,
        )
      )[0];
    await run();
    expect(await state()).toEqual({ attempts: 1, failed: false, sent: false });
    // Not again until some time has passed.
    await run();
    expect(await state()).toEqual({ attempts: 1, failed: false, sent: false });
    for (let time = 0; time < 6; time += 1) {
      await dataSource.query(`UPDATE "platform_emails" SET "next_attempt_at" = now()`);
      await run();
    }
    expect(await state()).toEqual({ attempts: 5, failed: true, sent: false });
  });

  // ------------------------------------------------------------------- who may

  it("is the account owner's alone, and each laboratory's own", async () => {
    const { small } = await open();
    await choose(small.id);
    await pay();
    const [invoice] = (await viewOf()).invoices;
    const pdf = `account/plan/invoices/${invoice?.id ?? ""}/pdf`;
    const page = await (await owner())("get", pdf).expect(200);
    expect(page.headers["content-type"]).toBe("application/pdf");

    const beta = await platform.laboratory("BETA");
    await (await owner(beta))("get", pdf).expect(404);
    expect((await viewOf(beta)).invoices).toEqual([]);

    // Every permission there is, and still not the owner.
    const colleague = await seedColleague(dataSource, app.get(PasswordService), alpha, "ZARA");
    const zara = await platform.member(colleague.user.email, colleague.password);
    await zara("get", "account/plan").expect(403);
    await zara("post", "account/plan/cancel").expect(403);
    await zara("get", pdf).expect(403);
  });

  it("lets an operator sell, record a transfer, agree terms and give up a charge", async () => {
    const { call, small } = await open();
    const hidden = dataOf<PlanRow>(
      await call("post", "plans", { ...BIG, name: "Special", isPublic: false }).expect(201),
    );
    const plan = `laboratories/${alpha.tenant.id}/plan`;
    await (await owner())("put", "account/plan/details", DETAILS).expect(200);
    await (
      await owner()
    )("post", "account/plan/choose", { planId: hidden.id, cycle: "MONTHLY" }).expect(404);
    const chosen = dataOf<PlanView>(
      await call("post", `${plan}/choose`, { planId: hidden.id, cycle: "MONTHLY" }).expect(200),
    );
    const charge = chosen.invoices[0]?.id ?? "";

    const sam = await platform.operator("SUPPORT");
    await sam("post", `invoices/${charge}/paid`, { reference: "UTR 1" }).expect(403);
    await sam("get", "invoices").expect(200);
    await call("post", `invoices/${charge}/paid`, { reference: "" }).expect(400);
    await call("post", `invoices/${charge}/paid`, { reference: "UTR 1" }).expect(200);
    await call("post", `invoices/${charge}/paid`, { reference: "UTR 1" }).expect(409);
    await call("post", `invoices/${charge}/void`).expect(409);
    const listed = dataOf<PlatformInvoice[]>(
      await call("get", "invoices?status=PAID&search=utr").expect(200),
    );
    expect(listed).toEqual([
      expect.objectContaining({ paidHow: "BY_HAND", labName: "ALPHA Laboratories" }),
    ]);

    const free = {
      planId: small.id,
      cycle: "MONTHLY",
      price: "0",
      maxBranches: 5,
      maxCasesPerMonth: null,
      reportsIncluded: false,
      paidUntil: "2099-12-31",
    };
    await call("put", plan, { ...free, paidUntil: "2099-02-30" }).expect(400);
    expect(dataOf<PlanView>(await call("put", plan, free).expect(200))).toMatchObject({
      stage: "ACTIVE",
      reportsIncluded: false,
      coveredUntil: "2099-12-31T18:29:59.000Z",
      plan: { name: "Small", price: "0.00", maxBranches: 5 },
    });
    // Free, so there is nothing to renew: it is bought like the first time.
    await move("paid_until", "-1 day");
    await run();
    expect((await viewOf()).invoices.filter((one) => one.status === "DUE")).toEqual([]);
    const bought = await choose(small.id);
    expect(bought.invoices[0]).toMatchObject({ status: "DUE", price: "1000.00" });
    await call("post", `invoices/${bought.invoices[0]?.id ?? ""}/void`).expect(200);
    expect((await viewOf()).invoices.filter((one) => one.status === "DUE")).toEqual([]);

    const log = dataOf<{ action: string }[]>(await call("get", "log?pageSize=100").expect(200));
    for (const action of [
      "settings.saved",
      "plan.saved",
      "billing.started",
      "details.saved",
      "plan.chosen",
      "invoice.paid",
      "subscription.set",
      "invoice.void",
    ]) {
      expect(log.map((entry) => entry.action)).toContain(action);
    }
  });

  it("prints a tax invoice when paid, and only a request before", async () => {
    const { small } = await open();
    await choose(small.id);
    const call = await owner();
    const page = async () => {
      const [invoice] = (await viewOf()).invoices;
      const response = await call("get", `account/plan/invoices/${invoice?.id ?? ""}/pdf`)
        .buffer()
        .expect(200);
      return (response.body as Buffer).toString("utf8");
    };
    const asked = await page();
    expect(asked).toContain("Payment request");
    expect(asked).toContain("This is not a tax invoice");
    await pay("pay_77");
    const paid = await page();
    for (const text of [
      "Tax invoice",
      "/000001",
      HERE,
      "997331",
      "CGST 9%",
      "₹90.00",
      "₹1,180.00",
      "Maharashtra (27)",
      "Alpha Labs LLP",
      "pay_77",
    ]) {
      expect(paid).toContain(text);
    }
  });

  // --------------------------------------------------------- the price page, jobs

  it("shows anybody the prices, and nothing else", async () => {
    const { call } = await open();
    await call("post", "plans", { ...SMALL, name: "Old", active: false }).expect(201);
    await call("post", "plans", { ...SMALL, name: "Special", isPublic: false }).expect(201);
    const page = dataOf<{ plans: Record<string, unknown>[]; taxRate: string }>(
      await http().get("/api/v1/plans").expect(200),
    );
    expect(page.plans.map((plan) => plan.name)).toEqual(["Small", "Big"]);
    expect(Object.keys(page.plans[0] ?? {}).sort()).toEqual([
      "description",
      "id",
      "maxBranches",
      "maxCasesPerMonth",
      "monthlyPrice",
      "name",
      "reportsIncluded",
      "yearlyPrice",
    ]);
    expect(page.taxRate).toBe("18.00");
    await call("post", "plans", { ...SMALL, name: "Old" }).expect(409);
    await call("post", "plans", { ...SMALL, monthlyPrice: null, yearlyPrice: null }).expect(400);
    await call("post", "plans", { ...SMALL, monthlyPrice: "0" }).expect(400);
  });

  it("runs the background work for a scheduler that knows the secret", async () => {
    const jobs = async () =>
      dataOf<{ checks: { jobs: string } }>(await http().get("/health").expect(200)).checks.jobs;
    expect(await jobs()).toBe("never");
    const ask = (secret?: string) => {
      const asked = http().get("/api/v1/jobs/run");
      return secret === undefined ? asked : asked.set("Authorization", secret);
    };
    await ask().expect(404);
    await ask("Bearer something else entirely").expect(404);
    expect(dataOf<unknown>(await ask("Bearer a long scheduler secret").expect(200))).toEqual({
      failed: [],
    });
    expect(await jobs()).toBe("up");
    await dataSource.query(`UPDATE "platform_jobs" SET "last_ok_at" = now() - interval '4 hours'`);
    expect(await jobs()).toBe("late");
  });
});
