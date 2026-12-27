import "./platform-environment.js";
import "./environment.js";

import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test as NestTest } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { AppModule } from "../src/app.module.js";
import { configureApp } from "../src/bootstrap.js";
import type { LaboratoryRow, LaboratoryUse } from "../src/platform/laboratories.service.js";
import type { Metrics } from "../src/platform/metrics.service.js";
import { dataOf, truncateAll } from "./fixtures.js";
import type { TenantFixture } from "./fixtures.js";
import { Platform } from "./platform-fixtures.js";

/** Midnight in India, `days` into the month `months` before this one. */
const at = (months: number, days = 0): string =>
  `((date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') - interval '${String(months)} months'
     + interval '${String(days)} days') AT TIME ZONE 'Asia/Kolkata')`;

describe("how the business is doing", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let platform: Platform;
  let plan: string;

  beforeAll(async () => {
    const moduleRef = await NestTest.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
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
    await platform.reset();
    const [made] = await dataSource.query<{ id: string }[]>(
      `INSERT INTO "plans" ("name", "monthly_price") VALUES ('Small', 1000) RETURNING "id"`,
    );
    plan = made?.id ?? "";
  });

  // ----------------------------------------------------------------- helpers

  const read = async () =>
    dataOf<Metrics>(await (await platform.operator("VIEWER"))("get", "metrics").expect(200));

  /** Made long ago, with no trial. */
  const laboratory = async (label: string): Promise<TenantFixture> => {
    const lab = await platform.laboratory(label);
    await dataSource.query(
      `UPDATE "tenants" SET "trial_ends_at" = NULL, "created_at" = ${at(8)} WHERE "id" = $1`,
      [lab.tenant.id],
    );
    return lab;
  };

  const agreed = (
    lab: TenantFixture,
    price: string,
    from: string,
    until: string,
    cycle = "MONTHLY",
    cancelled = "NULL",
  ) =>
    dataSource.query(
      `INSERT INTO "subscriptions" ("tenant_id", "plan_id", "billing_cycle", "price",
                                    "created_at", "paid_until", "cancelled_at")
       VALUES ($1, $2, $3, $4, ${from}, ${until}, ${cancelled})`,
      [lab.tenant.id, plan, cycle, price],
    );

  const paid = (
    lab: TenantFixture,
    price: string,
    from: string,
    until: string,
    { cycle = "MONTHLY", tax = false } = {},
  ) =>
    dataSource.query(
      `INSERT INTO "platform_invoices"
         ("tenant_id", "status", "number", "plan_id", "plan_name", "billing_cycle",
          "reports_included", "starts_when_paid", "price", "tax_rate", "seller_name",
          "seller_address", "seller_gstin", "buyer_name", "buyer_address", "buyer_state_code",
          "due_at", "paid_at", "period_starts_at", "period_ends_at", "paid_how")
       VALUES ($1, 'PAID', $2, $3, 'Small', $4, true, true, $5, $6, 'Us', 'Here', $7,
               'Them', 'There', '27', ${from}, ${from}, ${from}, ${until}, 'BY_HAND')`,
      [
        lab.tenant.id,
        randomUUID().slice(0, 16),
        plan,
        cycle,
        price,
        tax ? "18" : "0",
        tax ? "27AAPFU0939F1ZV" : null,
      ],
    );

  const startBilling = () =>
    dataSource.query(
      `UPDATE "platform_settings" SET "billing_started_at" = ${at(11)}, "grace_days" = 7`,
    );

  /** One case, registered `daysAgo`. */
  const newCase = async (lab: TenantFixture, daysAgo: number): Promise<void> => {
    const call = await platform.owner(lab);
    const made = async (path: string, body: object) =>
      dataOf<{ id: string }>(await call("post", path, body).expect(201)).id;
    const testId = await made("tests", {
      name: "Glucose",
      code: `G${randomUUID().slice(0, 6)}`,
      departmentId: lab.department.id,
      requiresSpecimen: false,
      price: "100",
    });
    const patientId = await made("patients", { firstName: "Asha", gender: "FEMALE" });
    const visitId = await made("visits", { patientId });
    const id = await made("orders", { visitId, items: [{ testId }] });
    await dataSource.query(
      `UPDATE "orders" SET "created_at" = now() - make_interval(days => $2) WHERE "id" = $1`,
      [id, daysAgo],
    );
  };

  // ------------------------------------------------------------------- tests

  it("works out who was paying, who left and what they pay, month by month", async () => {
    await startBilling();
    // Pays every month, and its trial is over.
    const steady = await laboratory("STEADY");
    await dataSource.query(
      `UPDATE "tenants" SET "trial_ends_at" = ${at(3)}, "created_at" = ${at(4)} WHERE "id" = $1`,
      [steady.tenant.id],
    );
    for (const month of [3, 2, 1, 0]) {
      await paid(steady, "1000", at(month), at(month - 1), { tax: true });
    }
    await agreed(steady, "1000", at(3), at(-1));
    // A year at once.
    const yearly = await laboratory("YEARLY");
    await paid(yearly, "12000", at(2, 10), at(-10, 10), { cycle: "YEARLY" });
    await agreed(yearly, "12000", at(2, 10), at(-10, 10), "YEARLY");
    // One month, and never again.
    const gone = await laboratory("GONE");
    await paid(gone, "500.55", at(5), at(4));
    await agreed(gone, "500.55", at(5), at(4));
    // Moved to a bigger plan in the middle of a month, then stopped.
    const grew = await laboratory("GREW");
    await paid(grew, "1000", at(4, 5), at(3, 5));
    await paid(grew, "3000", at(4, 20), at(3, 20));
    await agreed(grew, "3000", at(4, 5), at(3, 20));
    // Agreed by hand, with no invoice at all, and one that is free.
    await agreed(await laboratory("BYHAND"), "2000", at(1, 2), at(-2));
    await agreed(await laboratory("FREE"), "0", at(1, 2), at(-2));
    // Tried it and never paid.
    const tried = await laboratory("TRIED");
    await dataSource.query(`UPDATE "tenants" SET "trial_ends_at" = ${at(1)} WHERE "id" = $1`, [
      tried.tenant.id,
    ]);

    const { months, billingStartedAt } = await read();
    expect(billingStartedAt).not.toBeNull();
    expect(months).toHaveLength(12);
    const last = months.slice(-6).map(({ month: _, joined: __, ...rest }) => rest);
    const none = { trialsEnded: 0, trialsPaid: 0 };
    expect(last).toEqual([
      { paying: 1, started: 1, left: 0, income: "500.55", received: "500.55", ...none },
      { paying: 1, started: 1, left: 1, income: "3000.00", received: "4000.00", ...none },
      {
        ...{ paying: 1, started: 1, left: 1, income: "1000.00", received: "1180.00" },
        ...{ trialsEnded: 1, trialsPaid: 1 },
      },
      { paying: 2, started: 1, left: 0, income: "2000.00", received: "13180.00", ...none },
      {
        ...{ paying: 3, started: 1, left: 0, income: "4000.00", received: "1180.00" },
        ...{ trialsEnded: 1, trialsPaid: 0 },
      },
      { paying: 3, started: 0, left: 0, income: "4000.00", received: "1180.00", ...none },
    ]);
    // It adds up: last month's, plus those who came, less those who went.
    months.reduce((before, month) => {
      expect(month.paying).toBe(before.paying + month.started - month.left);
      return month;
    });
    expect(months.map((month) => month.joined).slice(-9)).toEqual([6, 0, 0, 0, 1, 0, 0, 0, 0]);
  });

  it("says whom to telephone, the most pressing first, and why", async () => {
    await startBilling();
    const leaving = await laboratory("LEAVING");
    await agreed(leaving, "1000", at(1), at(-2));
    await dataSource.query(
      `INSERT INTO "laboratory_closures" ("tenant_id", "asked_by", "reason", "closes_at")
       VALUES ($1, 'Asha', '', now() + interval '20 days')`,
      [leaving.tenant.id],
    );
    await agreed(await laboratory("LATE"), "1000", at(3), at(2));
    // Cancelled and over: they decided, so nobody rings them.
    await agreed(await laboratory("LEFT"), "1000", at(3), at(2), "MONTHLY", "now()");
    await platform.laboratory("OVER", -1);
    await platform.laboratory("ENDING", 3);
    const idle = await platform.laboratory("IDLE", 10);
    await dataSource.query(
      `UPDATE "tenants" SET "created_at" = now() - interval '4 days' WHERE "id" = $1`,
      [idle.tenant.id],
    );
    const quiet = await platform.laboratory("QUIET", 10);
    await newCase(quiet, 8);
    const busy = await platform.laboratory("BUSY", 10);
    await newCase(busy, 8);
    await newCase(busy, 0);
    const shut = await platform.laboratory("SHUT", -1);
    await dataSource.query(`UPDATE "tenants" SET "status" = 'SUSPENDED' WHERE "id" = $1`, [
      shut.tenant.id,
    ]);

    const { calls, now } = await read();
    expect(calls.map(({ name, why }) => [name.split(" ")[0], why])).toEqual([
      ["LEAVING", "LEAVING"],
      ["LATE", "LATE"],
      ["OVER", "TRIAL_OVER"],
      ["ENDING", "TRIAL_ENDING"],
      ["IDLE", "NOT_STARTED"],
      ["QUIET", "QUIET"],
    ]);
    expect(calls[0]?.ownerName).toBe("LEAVING User");
    expect(now).toEqual({ waiting: 0, open: 8, trial: 4, late: 1, stopped: 2 });
    // Not one word about a patient.
    expect(JSON.stringify(calls)).not.toContain("Asha");
  });

  it("asks nobody to pay before billing has started", async () => {
    await platform.laboratory("OVER", -1);
    const { calls, billingStartedAt, now, months } = await read();
    expect(calls).toEqual([]);
    expect(billingStartedAt).toBeNull();
    expect(now.trial).toBe(1);
    expect(months.at(-1)).toMatchObject({ paying: 0, income: "0.00", received: "0.00" });
  });

  it("shows an operator one laboratory: how much it is used, never what is in it", async () => {
    const lab = await platform.laboratory("ALPHA");
    await newCase(lab, 0);
    await newCase(lab, 0);
    await platform.laboratory("BETA");
    const support = await platform.operator("SUPPORT");
    const response = await support("get", `laboratories/${lab.tenant.id}`).expect(200);
    const found = dataOf<LaboratoryRow & LaboratoryUse & { closure: null; agreements: [] }>(
      response,
    );
    expect(found).toMatchObject({
      name: lab.tenant.name,
      code: lab.tenant.code,
      stage: "TRIAL",
      storageBytes: "0",
      closure: null,
      agreements: [],
    });
    expect(found.months).toHaveLength(12);
    expect(found.months.at(-1)?.cases).toBe(2);
    expect(found.lastCaseAt).not.toBeNull();
    expect(found.lastUsedAt).not.toBeNull();
    expect(response.text).not.toContain("Asha");

    await support("get", `laboratories/${randomUUID()}`).expect(404);
    const all = async (query: string) =>
      dataOf<LaboratoryRow[]>(await support("get", `laboratories?${query}`).expect(200)).map(
        (each) => each.code,
      );
    expect(await all("stage=TRIAL")).toHaveLength(2);
    expect(await all("stage=ACTIVE")).toEqual([]);
    expect(await all("search=ALPHA%20User")).toEqual([lab.tenant.code]);
    await support("get", "laboratories?stage=ANY").expect(400);
  });
});
