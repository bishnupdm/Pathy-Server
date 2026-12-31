// Imported first, and deliberately: it turns `REQUIRE_RESULT_VERIFICATION`
// off before the application reads configuration. See the file itself.
import "./unverified-environment.js";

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
import {
  createTestingApp,
  dataOf,
  httpServer,
  seedColleague,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { ColleagueFixture, TenantFixture, TokenResponse } from "./fixtures.js";

interface OrderRow {
  id: string;
  status: string;
  items: { id: string; testId: string | null; status: string }[];
}

interface Sheet {
  orderItem: { id: string; status: string };
  blockedReason: string | null;
  enterable: boolean;
  requiresVerification: boolean;
  rows: {
    parameter: { id: string };
    result: { id: string; status: string; verifiedBy: string | null; version: number } | null;
  }[];
}

interface WorklistRow {
  orderItemId: string;
  stage: string;
}

interface RegisterRow {
  orderId: string;
  stage: string;
}

interface VersionRow {
  versionNumber: number;
  status: string;
}

interface Envelope<T> {
  data: T;
  meta?: { total: number };
}

/**
 * A laboratory that signs its own results off —
 * `REQUIRE_RESULT_VERIFICATION=false`, which is the default
 * (`docs/UI_IMPLEMENTATION_PLAN.md` §W).
 *
 * ## Why this suite exists at all
 *
 * The setting stands down the whole `SUBMITTED → VERIFIED` edge, and every
 * other suite runs with it **on** because that edge is what
 * `verification.spec.ts` is about and what Phase 12's hard gate rests on
 * (`setup.ts` says so). This file is the other position, and it is the one
 * a deployment actually ships in, so it needs its own evidence.
 *
 * ## What "off" has to mean, end to end
 *
 * The same shape of failure `specimen-free.spec.ts` guards against: a half
 * measure is worse than either position. Signing on submission while the
 * order never completes leaves the work permanently unfinished; completing
 * the line while the register still reads `IN_PROGRESS` leaves the
 * reporting screen describing a day that is over. So submission signs,
 * closes the line, closes the order and moves the register to `FINAL`, and
 * all four are asserted here — against a caller who does **not hold
 * `result:verify` at all**, because the whole point is that a bench with
 * one person on duty can finish its own work.
 *
 * ## What must not be relaxed with it
 *
 * Three things, and each has a case below:
 *
 * - a specimen must still have reached the laboratory, where specimen
 *   tracking is on. This is the §R.2 defect — a value entered against an
 *   order with no tubes, one click from a released report — and this
 *   setting makes that click automatic, so `assertVerifiable` has to run on
 *   the automatic path too.
 * - the signature writes **no second version row**. A critical-value
 *   acknowledgement is pinned to `results.version`, so a submission that
 *   bumped it twice would unpin every call the moment it was made.
 * - a blank draft is not a statement and is not signed into one.
 */
describe("a laboratory that signs its own results off", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  /** Enter and submit, and **no** `result:verify`. The whole point. */
  let bench: ColleagueFixture;
  let token: string;
  let benchToken: string;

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

  const login = async (email: string, password: string) => {
    const response = await request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email, password })
      .expect(200);
    return dataOf<TokenResponse>(response).accessToken;
  };

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  let sugar: LabTest;
  let glucose: TestParameter;
  let visitId: string;
  let serumId: string;

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    bench = await seedColleague(dataSource, passwords, alpha, "BENCH", [
      "patient:read",
      "order:read",
      "sample:read",
      "sample:collect",
      "sample:receive",
      "result:read",
      "result:enter",
      "result:submit",
    ]);

    token = await login(alpha.user.email, alpha.password);
    benchToken = await login(bench.user.email, bench.password);

    const serum = await dataSource.getRepository(SampleType).save({
      tenantId: alpha.tenant.id,
      name: "Serum",
      code: "SER",
      status: "ACTIVE" as const,
    });
    serumId = serum.id;

    sugar = await dataSource.getRepository(LabTest).save({
      tenantId: alpha.tenant.id,
      departmentId: alpha.department.id,
      name: "Fasting Blood Sugar",
      code: "FBS",
      price: "120.00",
      sampleTypeId: serum.id,
      requiresSpecimen: true,
      resultType: "QUANTITATIVE" as const,
      status: "ACTIVE" as const,
      version: 1,
    });

    glucose = await dataSource.getRepository(TestParameter).save({
      tenantId: alpha.tenant.id,
      testId: sugar.id,
      name: "Glucose",
      code: "GLU",
      dataType: "NUMERIC" as const,
      unit: "mg/dL",
      isCalculated: false,
      formula: null,
      displayOrder: 1,
    });

    const patientId = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({
          firstName: "Rohit",
          lastName: "Menon",
          gender: "MALE",
          dateOfBirth: "1991-07-02",
        })
        .expect(201),
    ).id;

    visitId = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/visits")
        .set(auth(token))
        .send({ patientId })
        .expect(201),
    ).id;
  });

  const order = async (): Promise<OrderRow> =>
    dataOf<OrderRow>(
      await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ testId: sugar.id }] })
        .expect(201),
    );

  const lineOf = (row: OrderRow) => {
    const item = row.items.find((candidate) => candidate.testId === sugar.id);
    if (!item) throw new Error("no order line for FBS");
    return item.id;
  };

  /**
   * Collect and receive the planned tube.
   *
   * The specimen guards are left **on** in this suite (see
   * `unverified-environment.ts`), so this is the ordinary path a laboratory
   * takes — and keeping it means `assertVerifiable` is exercised on the
   * automatic sign-off rather than short-circuited by its own setting.
   */
  const receiveSpecimen = async (orderId: string) => {
    const samples = dataOf<{ id: string }[]>(
      await request(httpServer(app))
        .get(`/api/v1/orders/${orderId}/samples`)
        .set(auth(token))
        .expect(200),
    );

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
  };

  const sheetOf = async (line: string, t = token) =>
    dataOf<Sheet>(
      await request(httpServer(app))
        .get(`/api/v1/order-items/${line}/results`)
        .set(auth(t))
        .expect(200),
    );

  it("tells the entry screen that submitting is the last act", async () => {
    const placed = await order();
    await receiveSpecimen(placed.id);

    const sheet = await sheetOf(lineOf(placed));

    // The screen labels its own primary button from this. Without it the
    // bench is told "Submit for verification" and goes looking for a
    // verifier this laboratory does not have.
    expect(sheet.requiresVerification).toBe(false);
  });

  it("signs a submitted result in the submitter's name, with no verify grant", async () => {
    const placed = await order();
    await receiveSpecimen(placed.id);
    const line = lineOf(placed);

    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/submit`)
      .set(auth(benchToken))
      .send({ values: [{ testParameterId: glucose.id, value: "96" }] })
      .expect(200);

    const sheet = await sheetOf(line, benchToken);
    const result = sheet.rows[0]?.result;

    expect(result?.status).toBe("VERIFIED");
    // Not merely verified — verified by the person who typed it, which is
    // what `report_signatories` resolves the printed attribution through.
    // A null here would print a report section with no name on it.
    expect(result?.verifiedBy).toBe(bench.user.id);
  });

  it("closes the line and the order, so the work is actually finished", async () => {
    const placed = await order();
    await receiveSpecimen(placed.id);

    await request(httpServer(app))
      .post(`/api/v1/order-items/${lineOf(placed)}/results/submit`)
      .set(auth(benchToken))
      .send({ values: [{ testParameterId: glucose.id, value: "96" }] })
      .expect(200);

    const after = dataOf<OrderRow>(
      await request(httpServer(app))
        .get(`/api/v1/orders/${placed.id}`)
        .set(auth(token))
        .expect(200),
    );

    // The half-measure this rules out: signing on submission but never
    // running the closing half would leave every order `IN_PROGRESS` for
    // ever, with nothing in the system saying the work was done.
    expect(after.items[0]?.status).toBe("COMPLETED");
    expect(after.status).toBe("COMPLETED");
  });

  it("takes the line off the worklist and moves the register to FINAL", async () => {
    const placed = await order();
    await receiveSpecimen(placed.id);
    const line = lineOf(placed);

    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/submit`)
      .set(auth(benchToken))
      .send({ values: [{ testParameterId: glucose.id, value: "96" }] })
      .expect(200);

    const worklist = (
      await request(httpServer(app)).get("/api/v1/worklist").set(auth(token)).expect(200)
    ).body as Envelope<WorklistRow[]>;

    // Nothing is waiting: there is no verification queue to wait in.
    expect(worklist.data.map((row) => row.orderItemId)).not.toContain(line);

    const today = new Date().toISOString().slice(0, 10);
    const register = (
      await request(httpServer(app))
        .get("/api/v1/report-register")
        .query({ from: today, to: today })
        .set(auth(token))
        .expect(200)
    ).body as Envelope<RegisterRow[]>;

    // `FINAL` is the register's "reported, not yet on paper" — the stage a
    // report is generated from. Reaching it is what "can go to the next
    // step" means for the screen a laboratory actually works from.
    expect(register.data.find((row) => row.orderId === placed.id)?.stage).toBe("FINAL");
  });

  it("writes one version for the statement, not a second for the signature", async () => {
    const placed = await order();
    await receiveSpecimen(placed.id);
    const line = lineOf(placed);

    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/submit`)
      .set(auth(benchToken))
      .send({ values: [{ testParameterId: glucose.id, value: "96" }] })
      .expect(200);

    const sheet = await sheetOf(line);
    const resultId = sheet.rows[0]?.result?.id;
    expect(resultId).toBeDefined();

    const detail = dataOf<{ versions: VersionRow[] }>(
      await request(httpServer(app))
        .get(`/api/v1/results/${resultId ?? ""}`)
        .set(auth(token))
        .expect(200),
    );

    // One row, and `results.version` still equals its number. A critical
    // value's acknowledgement is pinned to that figure, so a signature that
    // bumped it would unpin every call the moment it was made.
    expect(detail.versions).toHaveLength(1);
    expect(detail.versions[0]?.versionNumber).toBe(1);
    expect(sheet.rows[0]?.result?.version).toBe(1);
  });

  it("does not sign a parameter nobody entered", async () => {
    const extra = await dataSource.getRepository(TestParameter).save({
      tenantId: alpha.tenant.id,
      testId: sugar.id,
      name: "Glucose, post prandial",
      code: "GLU-PP",
      dataType: "NUMERIC" as const,
      unit: "mg/dL",
      isCalculated: false,
      formula: null,
      displayOrder: 2,
    });

    const placed = await order();
    await receiveSpecimen(placed.id);
    const line = lineOf(placed);

    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/submit`)
      .set(auth(benchToken))
      .send({
        values: [
          { testParameterId: glucose.id, value: "96" },
          { testParameterId: extra.id, value: null },
        ],
      })
      .expect(200);

    const sheet = await sheetOf(line);
    const blank = sheet.rows.find((row) => row.parameter.id === extra.id)?.result;

    // A blank draft is not a statement. Signing one would put a parameter
    // nobody measured onto a report under somebody's name.
    expect(blank === null || blank === undefined || blank.status === "DRAFT").toBe(true);
    expect(blank?.verifiedBy ?? null).toBeNull();
  });

  it("takes the rest of a panel once part of it is signed", async () => {
    const parameter = (name: string, code: string, displayOrder: number, formula: string | null) =>
      dataSource.getRepository(TestParameter).save({
        tenantId: alpha.tenant.id,
        testId: sugar.id,
        name,
        code,
        dataType: "NUMERIC" as const,
        unit: "mg/dL",
        isCalculated: formula !== null,
        formula,
        displayOrder,
      });
    const later = await parameter("Glucose, post prandial", "GLU-PP", 2, null);
    const derived = await parameter("Glucose, halved", "GLU-H", 3, "([GLU] / 2)");

    const placed = await order();
    await receiveSpecimen(placed.id);
    const line = lineOf(placed);
    const submit = (testParameterId: string, value: string) =>
      request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/submit`)
        .set(auth(benchToken))
        .send({ values: [{ testParameterId, value }] })
        .expect(200);

    await submit(glucose.id, "96");
    await submit(later.id, "140");

    // Signed with the first part, and still that signature: one version.
    const { rows } = await sheetOf(line);
    expect(rows.every((row) => row.result?.status === "VERIFIED")).toBe(true);
    expect(rows.find((row) => row.parameter.id === derived.id)?.result?.version).toBe(1);
  });

  it("still refuses to sign a result with no specimen behind it", async () => {
    // Configured as needing a tube, and no tube is ever received. With the
    // specimen guards on, entry is refused — and that refusal has to hold
    // on the automatic sign-off too, because this setting is what turns
    // §R.2's "one click from VERIFIED" into no click at all.
    const placed = await order();
    const line = lineOf(placed);

    const sheet = await sheetOf(line);
    expect(sheet.enterable).toBe(false);

    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/submit`)
      .set(auth(benchToken))
      .send({ values: [{ testParameterId: glucose.id, value: "96" }] })
      .expect(409);
  });

  it("still refuses a withdrawn line — that is not verification", async () => {
    // Withdrawn before anything is drawn, because `assertItemsNotDrawn`
    // refuses to cancel a line whose specimen has been collected — which is
    // the right rule and is why this case cannot reuse `receiveSpecimen`.
    const placed = await order();
    const line = lineOf(placed);

    await request(httpServer(app))
      .put(`/api/v1/orders/${placed.id}/items/${line}/status`)
      .set(auth(token))
      .send({ status: "CANCELLED" })
      .expect(200);

    const refusal = await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/submit`)
      .set(auth(benchToken))
      .send({ values: [{ testParameterId: glucose.id, value: "96" }] })
      .expect(409);

    // The *reason* matters, not just the status: there is no tube here
    // either, so a case that only checked for 409 would pass on the
    // specimen guard and say nothing about the withdrawal. `blockedReason`
    // asks about cancellation first, and has to keep doing so — a setting
    // about verification must not quietly reopen a line the laboratory
    // decided not to run.
    const { error } = refusal.body as { error: { message: string } };
    expect(error.message).toContain("withdrawn from the order");
  });

  it("signs an amendment the same way, and keeps the previous version", async () => {
    const placed = await order();
    await receiveSpecimen(placed.id);
    const line = lineOf(placed);

    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/submit`)
      .set(auth(benchToken))
      .send({ values: [{ testParameterId: glucose.id, value: "96" }] })
      .expect(200);

    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/amend`)
      .set(auth(token))
      .send({
        reason: "Transcribed from the wrong worksheet line.",
        values: [{ testParameterId: glucose.id, value: "132" }],
      })
      .expect(200);

    const sheet = await sheetOf(line);
    const result = sheet.rows[0]?.result;

    // A correction must not strand itself at SUBMITTED either — that is the
    // same half-measure one step further along the lifecycle.
    expect(result?.status).toBe("VERIFIED");
    expect(result?.verifiedBy).toBe(alpha.user.id);

    const detail = dataOf<{ versions: VersionRow[] }>(
      await request(httpServer(app))
        .get(`/api/v1/results/${result?.id ?? ""}`)
        .set(auth(token))
        .expect(200),
    );

    // Superseded, never edited: the first statement is still there.
    expect(detail.versions).toHaveLength(2);
    expect(detail.versions.map((version) => version.versionNumber).sort()).toEqual([1, 2]);
  });

  it("lets a row left at SUBMITTED be signed by its own author", async () => {
    // The migration case: results submitted while the setting was on, with
    // nobody holding `result:verify` to sign them once it went off. Refusing
    // the author here would strand exactly the rows this setting frees.
    const placed = await order();
    await receiveSpecimen(placed.id);
    const line = lineOf(placed);

    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/submit`)
      .set(auth(token))
      .send({ values: [{ testParameterId: glucose.id, value: "96" }] })
      .expect(200);

    // Put it back where the old setting would have left it.
    await dataSource.query(
      `UPDATE "results" SET "status" = 'SUBMITTED', "verified_by" = NULL, "verified_at" = NULL
        WHERE "tenant_id" = $1 AND "order_item_id" = $2`,
      [alpha.tenant.id, line],
    );

    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/verify`)
      .set(auth(token))
      .send({})
      .expect(200);

    const sheet = await sheetOf(line);
    expect(sheet.rows[0]?.result?.status).toBe("VERIFIED");
    expect(sheet.rows[0]?.result?.verifiedBy).toBe(alpha.user.id);
  });

  it("keeps the specimen type on the test it was configured with", () => {
    // A guard against this suite drifting into testing a specimen-free
    // laboratory by accident: the two settings are independent, and this
    // one is about verification alone.
    expect(sugar.sampleTypeId).toBe(serumId);
    expect(sugar.requiresSpecimen).toBe(true);
  });
});
