import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { Department } from "../src/master-data/entities/department.entity.js";
import { ReferenceRange } from "../src/master-data/entities/reference-range.entity.js";
import { SampleType } from "../src/master-data/entities/sample-type.entity.js";
import { TestParameter } from "../src/master-data/entities/test-parameter.entity.js";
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
import type { ColleagueFixture, TenantFixture, TokenResponse } from "./fixtures.js";

interface ResultRow {
  id: string;
  testParameterId: string;
  value: string | null;
  flag: string | null;
  status: string;
  enteredBy: string | null;
  verifiedBy: string | null;
  version: number;
}

interface SheetRow {
  parameter: { id: string; code: string; name: string; isCalculated: boolean };
  result: ResultRow | null;
  criticalAcknowledged: boolean;
}

interface Sheet {
  orderItem: { id: string; status: string };
  rows: SheetRow[];
}

interface VersionRow {
  versionNumber: number;
  value: string | null;
  status: string;
  reason: string | null;
  createdBy: string | null;
}

interface DetailRow {
  result: ResultRow;
  versions: VersionRow[];
  acknowledgements: { resultVersion: number }[];
}

interface OrderRow {
  id: string;
  status: string;
  items: { id: string; testId: string | null; status: string }[];
}

interface SampleRow {
  id: string;
  status: string;
}

interface WorklistRow {
  orderItemId: string;
  orderNumber: string;
  priority: string;
  stage: string;
  test: { id: string; name: string; resultType: string } | null;
  department: { id: string; name: string } | null;
  patient: { id: string; name: string } | null;
  sample: { id: string; barcode: string } | null;
  elapsedMinutes: number | null;
  turnaroundTarget: number | null;
  breached: boolean;
}

interface Envelope<T> {
  data: T;
  meta?: { page: number; pageSize: number; total: number; hasMore: boolean };
}

interface Dashboard {
  results?: {
    awaitingVerification: number;
    oldestAwaiting: { orderItemId: string; testName: string | null }[];
  };
}

/**
 * Phase 11.5 — verification, the worklist and amendment (docs/PHASES.md §17).
 *
 * The phase has four completion criteria and they are what this file is
 * organised around: the lifecycle is enforced by the server, a verified
 * result can only be superseded, an amendment carries a reason, and a
 * result is never verified by the person who entered it.
 *
 * Two things beyond them get the same attention because getting either
 * wrong is silent:
 *
 * - **A critical-value acknowledgement must survive verification.** It is
 *   pinned to `results.version`, so whether verification bumps that version
 *   decides whether a correctly-made telephone call still counts when
 *   Phase 12.2 asks. If it stopped counting, a report carrying a panic
 *   value could never be released.
 * - **The worklist and the dashboard must agree.** They ask the same
 *   question through two different queries — deliberately, because
 *   `DashboardService` imports no module — and nothing but a test keeps
 *   them in step.
 */
describe("verification", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let beta: TenantFixture;
  /** The verifier: a second person in the same laboratory and branch. */
  let verifier: ColleagueFixture;
  let token: string;
  let verifierToken: string;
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

  const login = async (email: string, password: string) => {
    const response = await request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email, password })
      .expect(200);
    return dataOf<TokenResponse>(response).accessToken;
  };

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  let serum: SampleType;
  let haematology: Department;
  let liver: LabTest;
  let glucose: LabTest;
  let totalProtein: TestParameter;
  let albumin: TestParameter;
  let ratio: TestParameter;
  let glucoseParameter: TestParameter;
  let patientId: string;
  let visitId: string;

  const seedParameter = async (
    test: LabTest,
    name: string,
    code: string,
    displayOrder: number,
    extra: Partial<TestParameter> = {},
  ) =>
    dataSource.getRepository(TestParameter).save({
      tenantId: alpha.tenant.id,
      testId: test.id,
      name,
      code,
      dataType: "NUMERIC" as const,
      unit: "g/dL",
      isCalculated: false,
      formula: null,
      displayOrder,
      ...extra,
    });

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    verifier = await seedColleague(dataSource, passwords, alpha, "VERIFIER");

    token = await login(alpha.user.email, alpha.password);
    verifierToken = await login(verifier.user.email, verifier.password);
    betaToken = await login(beta.user.email, beta.password);

    serum = await dataSource.getRepository(SampleType).save({
      tenantId: alpha.tenant.id,
      name: "Serum",
      code: "SER",
      status: "ACTIVE" as const,
    });

    // A second department, so "grouped by department" has something to
    // group. `alpha.department` is Biochemistry.
    haematology = await dataSource.getRepository(Department).save({
      tenantId: alpha.tenant.id,
      name: "Haematology",
      code: "HAEM",
      status: "ACTIVE" as const,
    });

    liver = await dataSource.getRepository(LabTest).save({
      tenantId: alpha.tenant.id,
      departmentId: alpha.department.id,
      name: "Liver Panel",
      code: "LFT",
      price: "400.00",
      sampleTypeId: serum.id,
      resultType: "QUANTITATIVE" as const,
      // Long enough that an ordinary test never breaches it mid-suite.
      turnaroundTime: 1440,
      status: "ACTIVE" as const,
      version: 1,
    });

    glucose = await dataSource.getRepository(LabTest).save({
      tenantId: alpha.tenant.id,
      departmentId: haematology.id,
      name: "Fasting Glucose",
      code: "GLU",
      price: "120.00",
      sampleTypeId: serum.id,
      resultType: "QUANTITATIVE" as const,
      status: "ACTIVE" as const,
      version: 1,
    });

    totalProtein = await seedParameter(liver, "Total Protein", "TP", 1);
    albumin = await seedParameter(liver, "Albumin", "ALB", 2);
    ratio = await seedParameter(liver, "A:G Ratio", "AGR", 3, {
      unit: null,
      isCalculated: true,
      formula: "([ALB] / ([TP] - [ALB]))",
    });
    glucoseParameter = await seedParameter(glucose, "Glucose", "GLU", 1, { unit: "mmol/L" });

    await dataSource.getRepository(ReferenceRange).save({
      tenantId: alpha.tenant.id,
      testParameterId: totalProtein.id,
      gender: "ANY" as const,
      ageMin: null,
      ageMax: null,
      ageUnit: "YEAR" as const,
      lowValue: "6.0000",
      highValue: "8.3000",
      criticalLow: "4.0000",
      criticalHigh: "12.0000",
      effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
      effectiveTo: null,
      version: 1,
    });

    patientId = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({ firstName: "Ramesh", lastName: "Kumar", gender: "MALE", dateOfBirth: "1980-05-04" })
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

  /** Order the tests, then take and receive the specimen they need. */
  const orderAndReceive = async (
    testIds: readonly string[],
    priority?: string,
  ): Promise<OrderRow> => {
    const order = dataOf<OrderRow>(
      await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({
          visitId,
          items: testIds.map((testId) => ({ testId })),
          ...(priority ? { priority } : {}),
        })
        .expect(201),
    );

    const samples = dataOf<SampleRow[]>(
      await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}/samples`)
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

    return order;
  };

  const lineFor = (order: OrderRow, test: LabTest) => {
    const item = order.items.find((candidate) => candidate.testId === test.id);
    if (!item) throw new Error(`no order line for ${test.code}`);
    return item.id;
  };

  const rowFor = (sheet: Sheet, parameter: TestParameter) => {
    const row = sheet.rows.find((candidate) => candidate.parameter.id === parameter.id);
    if (!row) throw new Error(`no sheet row for ${parameter.code}`);
    return row;
  };

  const submit = async (
    line: string,
    values: { testParameterId: string; value: string }[],
    t: string = token,
  ) =>
    dataOf<Sheet>(
      await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/submit`)
        .set(auth(t))
        .send({ values })
        .expect(200),
    );

  const act = async (
    line: string,
    action: string,
    body: object = {},
    t = verifierToken,
    status = 200,
  ) =>
    request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/${action}`)
      .set(auth(t))
      .send(body)
      .expect(status);

  const sheetOf = async (line: string, t: string = token) =>
    dataOf<Sheet>(
      await request(httpServer(app))
        .get(`/api/v1/order-items/${line}/results`)
        .set(auth(t))
        .expect(200),
    );

  const detailOf = async (resultId: string, t: string = token) =>
    dataOf<DetailRow>(
      await request(httpServer(app)).get(`/api/v1/results/${resultId}`).set(auth(t)).expect(200),
    );

  const worklist = async (query: Record<string, string> = {}, t: string = token) => {
    const response = await request(httpServer(app))
      .get("/api/v1/worklist")
      .query(query)
      .set(auth(t))
      .expect(200);
    return response.body as Envelope<WorklistRow[]>;
  };

  // ------------------------------------------------------------ lifecycle

  describe("the lifecycle", () => {
    it("runs DRAFT → SUBMITTED → UNDER_VERIFICATION → VERIFIED", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results`)
        .set(auth(token))
        .send({ values: [{ testParameterId: totalProtein.id, value: "7.0" }] })
        .expect(200);
      expect(rowFor(await sheetOf(line), totalProtein).result?.status).toBe("DRAFT");

      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);
      expect(rowFor(await sheetOf(line), totalProtein).result?.status).toBe("SUBMITTED");

      await act(line, "review");
      expect(rowFor(await sheetOf(line), totalProtein).result?.status).toBe("UNDER_VERIFICATION");

      const verified = dataOf<Sheet>(await act(line, "verify"));
      expect(rowFor(verified, totalProtein).result?.status).toBe("VERIFIED");
      expect(rowFor(verified, totalProtein).result?.verifiedBy).toBe(verifier.user.id);
    });

    /**
     * Taking a sheet up is a claim, not a gate. A laboratory with one
     * verifier on duty would otherwise make two requests for every panel
     * and gain nothing by it.
     */
    it("verifies a submitted sheet without taking it up first", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);
      const verified = dataOf<Sheet>(await act(line, "verify"));

      expect(rowFor(verified, totalProtein).result?.status).toBe("VERIFIED");
    });

    it("refuses to verify a sheet with nothing submitted on it", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      const refused = await act(line, "verify", {}, verifierToken, 409);
      expect(errorOf(refused).code).toBe("CONFLICT");
      expect(errorOf(refused).message).toMatch(/waiting to be verified/i);
    });

    it("refuses to review a sheet twice", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);
      await act(line, "review");

      const refused = await act(line, "review", {}, verifierToken, 409);
      expect(errorOf(refused).code).toBe("CONFLICT");
    });

    it("is another laboratory's 404, never its 403", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);
      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);

      const refused = await act(line, "verify", {}, betaToken, 404);
      expect(errorOf(refused).code).toBe("NOT_FOUND");
    });
  });

  // ------------------------------------------------- separation of duties

  /**
   * A result can only be signed if a specimen ever reached the laboratory —
   * `ResultLifecycleService.assertVerifiable`.
   *
   * `assertEnterable` shuts the entry screen, which stops a *new* value
   * being stated for a patient from whom nothing was taken. It does nothing
   * for rows already past entry, and rows like that exist: the catalogue
   * this was found in had all eighty of its tests unconfigured, so the
   * planner's old silent skip planned no tubes for three orders and three
   * values were entered and submitted against them. Verification asked
   * nothing about the specimen, so those three sat one click from a
   * released report.
   *
   * The state cannot be reached through the API any more, so these tests
   * manufacture it the way history did — by taking the specimen away from a
   * submitted sheet.
   */
  describe("a result with no specimen behind it cannot be signed", () => {
    /**
     * Strand a submitted result the way history did: no specimen links, and
     * a result naming no specimen.
     *
     * The two statements have to be in this order, and the reason is worth
     * recording: `fk_results_sample_item` is `ON DELETE RESTRICT`, so the
     * links cannot disappear from underneath a result that names one. That
     * is exactly why the stranded rows in the field carry
     * `results.sample_id IS NULL` rather than a dangling reference — there
     * was no specimen to resolve when the value was written, because the
     * planner's old silent skip had planned none.
     */
    const unlinkSpecimens = async (line: string) => {
      await dataSource.query(`UPDATE "results" SET "sample_id" = NULL WHERE "order_item_id" = $1`, [
        line,
      ]);
      await dataSource.query(`DELETE FROM "sample_items" WHERE "order_item_id" = $1`, [line]);
    };

    it("refuses to verify a sheet whose line never had a specimen planned", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);
      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);

      await unlinkSpecimens(line);

      const refused = await act(line, "verify", {}, verifierToken, 409);
      expect(errorOf(refused).message).toContain("No specimen was ever planned");

      // And it is still SUBMITTED, so nothing was half-signed.
      expect(rowFor(await sheetOf(line), totalProtein).result?.status).toBe("SUBMITTED");
    });

    it("refuses to verify when a specimen is planned but has never been received", async () => {
      // What re-planning the historical orders produces: a PENDING tube
      // where there was none. A guard that only counted linked samples
      // would be satisfied by that repair, which is why the question is
      // reception rather than existence.
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);
      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);

      await dataSource.query(
        `UPDATE "samples"
            SET "status" = 'COLLECTED', "received_at" = NULL
          WHERE "order_id" = $1`,
        [order.id],
      );

      const refused = await act(line, "verify", {}, verifierToken, 409);
      expect(errorOf(refused).message).toContain("reached the laboratory");
    });

    it("still signs a sheet whose specimen was rejected after it was reported", async () => {
      // The case the guard must not strand. A tube can be refused after its
      // result was submitted, and the finding was correctly made from a
      // specimen the laboratory did hold — `received_at` survives the
      // rejection, which is exactly why it is the column asked.
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);
      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);

      const samples = dataOf<SampleRow[]>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/samples`)
          .set(auth(token))
          .expect(200),
      );

      await request(httpServer(app))
        .post(`/api/v1/samples/${samples[0]?.id ?? ""}/reject`)
        .set(auth(token))
        .send({ reason: "Haemolysed on arrival at the bench." })
        .expect(200);

      await act(line, "verify", {}, verifierToken, 200);
      expect(rowFor(await sheetOf(line), totalProtein).result?.status).toBe("VERIFIED");
    });

    it("signs a test declared as needing no specimen, which never has one", async () => {
      // `requires_specimen = false` is a statement, and this is the one
      // thing it has to keep meaning: no tube, no block, at entry or at
      // signature.
      const fee = await dataSource.getRepository(LabTest).save({
        tenantId: alpha.tenant.id,
        departmentId: alpha.department.id,
        name: "Consultation",
        code: "CONS",
        price: "300.00",
        requiresSpecimen: false,
        sampleTypeId: null,
        resultType: "QUANTITATIVE" as const,
        status: "ACTIVE" as const,
        version: 1,
      });
      const reading = await seedParameter(fee, "Reading", "RDG", 1);

      const order = dataOf<OrderRow>(
        await request(httpServer(app))
          .post("/api/v1/orders")
          .set(auth(token))
          .send({ visitId, items: [{ testId: fee.id }] })
          .expect(201),
      );
      const line = lineFor(order, fee);

      await submit(line, [{ testParameterId: reading.id, value: "1.0" }]);
      await act(line, "verify", {}, verifierToken, 200);

      expect(rowFor(await sheetOf(line), reading).result?.status).toBe("VERIFIED");
    });
  });

  describe("separation of duties", () => {
    /** The phase's completion criterion, in one test. */
    it("refuses to let the person who entered a result verify it", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);

      const refused = await act(line, "verify", {}, token, 403);
      expect(errorOf(refused).code).toBe("FORBIDDEN");
      expect(errorOf(refused).message).toMatch(/somebody else has to verify/i);

      // Still unverified: the refusal is not a partial success.
      expect(rowFor(await sheetOf(line), totalProtein).result?.status).toBe("SUBMITTED");
    });

    /**
     * 403 rather than 404 here, and that is not a contradiction of "another
     * tenant's record is 404". The caller can already read this result; what
     * is being refused is this particular person signing it, and hiding that
     * behind "not found" would tell them nothing they could act on.
     */
    it("lets the second person verify what the first entered", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);
      const verified = dataOf<Sheet>(await act(line, "verify"));

      expect(rowFor(verified, totalProtein).result?.enteredBy).toBe(alpha.user.id);
      expect(rowFor(verified, totalProtein).result?.verifiedBy).toBe(verifier.user.id);
    });

    it("refuses verification to someone without result:verify", async () => {
      const bench = await seedColleague(dataSource, passwords, alpha, "BENCH", [
        "result:read",
        "result:enter",
        "result:submit",
      ]);
      const benchToken = await login(bench.user.email, bench.password);

      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);
      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);

      const refused = await act(line, "verify", {}, benchToken, 403);
      expect(errorOf(refused).code).toBe("FORBIDDEN");
    });
  });

  // ------------------------------------------------------------ rejection

  describe("rejection back to the technician", () => {
    it("returns the sheet to draft and records the reason in the history", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      const submitted = await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);
      const resultId = rowFor(submitted, totalProtein).result?.id ?? "";

      await act(line, "reject", { reason: "Check the dilution and repeat." });

      const sheet = await sheetOf(line);
      expect(rowFor(sheet, totalProtein).result?.status).toBe("DRAFT");
      // The value stays: it is what was questioned, and blanking it would
      // lose what the technician has to look at.
      expect(rowFor(sheet, totalProtein).result?.value).toBe("7.0000");

      const detail = await detailOf(resultId);
      expect(detail.versions.map((version) => [version.versionNumber, version.status])).toEqual([
        [2, "DRAFT"],
        [1, "SUBMITTED"],
      ]);
      expect(detail.versions[0]?.reason).toBe("Check the dilution and repeat.");
      expect(detail.versions[0]?.createdBy).toBe(verifier.user.id);
      expect(detail.result.version).toBe(2);
    });

    it("refuses a rejection with no reason", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);
      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);

      const refused = await act(line, "reject", { reason: "   " }, verifierToken, 400);
      expect(errorOf(refused).code).toBe("VALIDATION_FAILED");
    });

    it("lets the corrected value be submitted again as a further version", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      const submitted = await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);
      const resultId = rowFor(submitted, totalProtein).result?.id ?? "";

      await act(line, "reject", { reason: "Repeat on a fresh aliquot." });
      await submit(line, [{ testParameterId: totalProtein.id, value: "7.4" }]);

      const detail = await detailOf(resultId);
      expect(detail.result.value).toBe("7.4000");
      expect(detail.result.version).toBe(3);
      expect(detail.versions.map((version) => version.versionNumber)).toEqual([3, 2, 1]);
      // Version 1 is untouched — the history is never rewritten.
      expect(detail.versions[2]).toMatchObject({ versionNumber: 1, value: "7.0000" });
    });
  });

  // ------------------------------------------------------------ amendment

  describe("amendment", () => {
    it("supersedes a verified value with a new version carrying a reason", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      const submitted = await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);
      const resultId = rowFor(submitted, totalProtein).result?.id ?? "";
      await act(line, "verify");

      await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/amend`)
        .set(auth(token))
        .send({
          reason: "Transcription error against the analyser printout.",
          values: [{ testParameterId: totalProtein.id, value: "9.1" }],
        })
        .expect(200);

      const detail = await detailOf(resultId);
      expect(detail.result.value).toBe("9.1000");
      // Back to submitted, and unsigned: the previous verifier never saw
      // this number.
      expect(detail.result.status).toBe("SUBMITTED");
      expect(detail.result.verifiedBy).toBeNull();
      expect(detail.result.version).toBe(2);
      expect(detail.versions[0]).toMatchObject({
        versionNumber: 2,
        value: "9.1000",
        reason: "Transcription error against the analyser printout.",
      });
      expect(detail.versions[1]).toMatchObject({ versionNumber: 1, value: "7.0000", reason: null });
    });

    it("refuses an amendment with no reason, and one that blanks a value", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);
      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);
      await act(line, "verify");

      const noReason = await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/amend`)
        .set(auth(token))
        .send({ reason: " ", values: [{ testParameterId: totalProtein.id, value: "9.1" }] })
        .expect(400);
      expect(errorOf(noReason).code).toBe("VALIDATION_FAILED");

      const blanked = await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/amend`)
        .set(auth(token))
        .send({
          reason: "Withdrawn",
          values: [{ testParameterId: totalProtein.id, value: null }],
        })
        .expect(400);
      expect(errorOf(blanked).message).toMatch(/cannot blank/i);
    });

    it("refuses to amend something that was never verified", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);
      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);

      const refused = await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/amend`)
        .set(auth(token))
        .send({ reason: "Too soon", values: [{ testParameterId: totalProtein.id, value: "9.1" }] })
        .expect(409);
      expect(errorOf(refused).message).toMatch(/has not been verified/i);
    });

    /**
     * An A:G ratio derived from an amended albumin is wrong until it is
     * recomputed. It follows with its own new version and the same reason,
     * and needs verifying again like anything else that has been restated.
     */
    it("drags a calculated parameter along with the value it is derived from", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      const submitted = await submit(line, [
        { testParameterId: totalProtein.id, value: "7.0" },
        { testParameterId: albumin.id, value: "3.5" },
      ]);
      expect(rowFor(submitted, ratio).result?.value).toBe("1.0000");
      const ratioId = rowFor(submitted, ratio).result?.id ?? "";

      await act(line, "verify");

      const amended = dataOf<Sheet>(
        await request(httpServer(app))
          .post(`/api/v1/order-items/${line}/results/amend`)
          .set(auth(token))
          .send({
            reason: "Albumin re-run.",
            values: [{ testParameterId: albumin.id, value: "4.2" }],
          })
          .expect(200),
      );

      expect(rowFor(amended, ratio).result?.value).toBe("1.5000");
      expect(rowFor(amended, ratio).result?.status).toBe("SUBMITTED");
      // Untouched by the amendment, so still verified: only what moved is
      // restated.
      expect(rowFor(amended, totalProtein).result?.status).toBe("VERIFIED");

      const detail = await detailOf(ratioId);
      expect(detail.versions[0]).toMatchObject({ versionNumber: 2, reason: "Albumin re-run." });
    });

    it("cannot be amended by keying the calculated parameter directly", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);
      await submit(line, [
        { testParameterId: totalProtein.id, value: "7.0" },
        { testParameterId: albumin.id, value: "3.5" },
      ]);
      await act(line, "verify");

      const refused = await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/amend`)
        .set(auth(token))
        .send({ reason: "No", values: [{ testParameterId: ratio.id, value: "2.0" }] })
        .expect(400);
      expect(errorOf(refused).message).toMatch(/calculated/i);
    });

    it("needs verifying again, and not by whoever amended it", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);
      await act(line, "verify");

      // The verifier amends this time, so the rule must now refuse *them*.
      await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/amend`)
        .set(auth(verifierToken))
        .send({ reason: "Re-read.", values: [{ testParameterId: totalProtein.id, value: "8.0" }] })
        .expect(200);

      const refused = await act(line, "verify", {}, verifierToken, 403);
      expect(errorOf(refused).code).toBe("FORBIDDEN");

      const verified = dataOf<Sheet>(await act(line, "verify", {}, token));
      expect(rowFor(verified, totalProtein).result?.status).toBe("VERIFIED");
    });
  });

  // ------------------------------------------------------- in two parts

  /**
   * A laboratory submits what is ready and the rest when it is. What was
   * worked out from the first part has been stated by then, and used to refuse
   * the second: a CBC sent with its white cells could never be finished.
   */
  describe("a panel submitted in two parts", () => {
    let alt: TestParameter;
    /** From the enzyme of the second part and the albumin of the first. */
    let perAlbumin: TestParameter;
    /** From the ratio, which is itself worked out. */
    let doubled: TestParameter;

    beforeEach(async () => {
      alt = await seedParameter(liver, "ALT", "ALT", 4, { unit: "U/L" });
      perAlbumin = await seedParameter(liver, "ALT per albumin", "APA", 5, {
        unit: null,
        isCalculated: true,
        formula: "([ALT] / [ALB])",
      });
      doubled = await seedParameter(liver, "Ratio doubled", "AGD", 0, {
        unit: null,
        isCalculated: true,
        formula: "([AGR] * 2)",
      });
      await dataSource.getRepository(ReferenceRange).save({
        tenantId: alpha.tenant.id,
        testParameterId: ratio.id,
        gender: "ANY" as const,
        ageUnit: "YEAR" as const,
        lowValue: "1.1000",
        highValue: "2.5000",
        effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
        version: 1,
      });
    });

    const proteins = (tp: string, alb: string) => [
      { testParameterId: totalProtein.id, value: tp },
      { testParameterId: albumin.id, value: alb },
    ];
    const enzyme = () => [{ testParameterId: alt.id, value: "42.0" }];

    it("states the second part, and leaves the first as it was signed", async () => {
      const line = lineFor(await orderAndReceive([liver.id]), liver);
      const first = await submit(line, proteins("7.0", "3.5"));
      await act(line, "verify");

      const second = await submit(line, enzyme());
      expect(rowFor(second, alt).result?.status).toBe("SUBMITTED");
      expect(rowFor(second, perAlbumin).result).toMatchObject({
        value: "12.0000",
        status: "SUBMITTED",
      });
      for (const [parameter, value] of [
        [ratio, "1.0000"],
        [doubled, "2.0000"],
      ] as const) {
        expect(rowFor(second, parameter).result).toMatchObject({
          value,
          status: "VERIFIED",
          version: 1,
          verifiedBy: verifier.user.id,
        });
      }
      const detail = await detailOf(rowFor(first, ratio).result?.id ?? "");
      expect(detail.versions).toHaveLength(1);

      const done = dataOf<Sheet>(await act(line, "verify"));
      expect(done.rows.every((row) => row.result?.status === "VERIFIED")).toBe(true);
    });

    it("takes the second part before anybody has verified the first", async () => {
      const line = lineFor(await orderAndReceive([liver.id]), liver);
      await submit(line, proteins("7.0", "3.5"));

      const second = await submit(line, enzyme());
      expect(second.rows.every((row) => row.result?.status === "SUBMITTED")).toBe(true);
      expect(second.rows.every((row) => row.result?.version === 1)).toBe(true);
    });

    it.each(["([TP] / [ALB])", "([ALT] / [ALB])"])(
      "does not work a stated value out again because its formula is now %s",
      async (formula) => {
        const line = lineFor(await orderAndReceive([liver.id]), liver);
        await submit(line, proteins("7.0", "3.5"));
        await act(line, "verify");
        await dataSource.getRepository(TestParameter).update({ id: ratio.id }, { formula });

        const second = await submit(line, enzyme());
        expect(rowFor(second, ratio).result).toMatchObject({ value: "1.0000", version: 1 });
      },
    );

    /**
     * Both proteins corrected in step leave the ratio at 1, so it stays signed
     * while they go back to the bench. Typed differently there, they have to
     * take it with them.
     */
    it("restates one whose values were sent back and came out differently", async () => {
      const line = lineFor(await orderAndReceive([liver.id]), liver);
      const first = await submit(line, proteins("7.0", "3.5"));
      expect(rowFor(first, ratio).result?.flag).toBe("LOW");
      await act(line, "verify");
      const amended = dataOf<Sheet>(
        await act(line, "amend", { reason: "Re-run.", values: proteins("8.0", "4.0") }, token),
      );
      expect(rowFor(amended, ratio).result?.status).toBe("VERIFIED");
      await act(line, "reject", { reason: "Check the dilution." });

      const again = await submit(line, [...proteins("7.0", "4.2"), ...enzyme()]);
      expect(rowFor(again, ratio).result).toMatchObject({
        value: "1.5000",
        flag: "NORMAL",
        status: "SUBMITTED",
        version: 2,
        verifiedBy: null,
      });
      expect(rowFor(again, doubled).result).toMatchObject({ value: "3.0000", version: 2 });
      expect(rowFor(again, perAlbumin).result).toMatchObject({ value: "10.0000", version: 1 });
    });

    it("says there is nothing to submit when nothing is left", async () => {
      const line = lineFor(await orderAndReceive([liver.id]), liver);
      await submit(line, proteins("7.0", "3.5"));

      const refused = await act(line, "submit", {}, token, 400);
      expect(errorOf(refused).message).toMatch(/nothing has been entered/i);
    });
  });

  // -------------------------------------------------------- critical values

  describe("critical values across the lifecycle", () => {
    /**
     * The invariant the whole design of `recordVersions` rests on. The
     * acknowledgement is pinned to `results.version`; if verifying bumped
     * that version, a call correctly made about this very number would stop
     * counting and Phase 12.2 could never release the report.
     */
    it("keeps an acknowledgement valid through verification", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      const submitted = await submit(line, [{ testParameterId: totalProtein.id, value: "13.0" }]);
      expect(rowFor(submitted, totalProtein).result?.flag).toBe("CRITICAL_HIGH");
      const resultId = rowFor(submitted, totalProtein).result?.id ?? "";

      await request(httpServer(app))
        .post(`/api/v1/results/${resultId}/acknowledge`)
        .set(auth(token))
        .send({ notifiedPerson: "Dr Sharma", readBack: "Total protein 13.0 g/dL" })
        .expect(200);

      expect(rowFor(await sheetOf(line), totalProtein).criticalAcknowledged).toBe(true);

      await act(line, "verify");

      const sheet = await sheetOf(line);
      expect(rowFor(sheet, totalProtein).result?.status).toBe("VERIFIED");
      expect(rowFor(sheet, totalProtein).criticalAcknowledged).toBe(true);
    });

    /** An amendment changes the number, so the call has to be made again. */
    it("invalidates an acknowledgement when the value is amended", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      const submitted = await submit(line, [{ testParameterId: totalProtein.id, value: "13.0" }]);
      const resultId = rowFor(submitted, totalProtein).result?.id ?? "";

      await request(httpServer(app))
        .post(`/api/v1/results/${resultId}/acknowledge`)
        .set(auth(token))
        .send({ notifiedPerson: "Dr Sharma", readBack: "Total protein 13.0 g/dL" })
        .expect(200);
      await act(line, "verify");

      await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/amend`)
        .set(auth(token))
        .send({ reason: "Re-run.", values: [{ testParameterId: totalProtein.id, value: "14.2" }] })
        .expect(200);

      const sheet = await sheetOf(line);
      expect(rowFor(sheet, totalProtein).result?.flag).toBe("CRITICAL_HIGH");
      expect(rowFor(sheet, totalProtein).criticalAcknowledged).toBe(false);

      const detail = await detailOf(resultId);
      expect(detail.acknowledgements[0]?.resultVersion).toBe(1);
      expect(detail.result.version).toBe(2);
    });
  });

  // ------------------------------------------------------ completing work

  describe("completing the work", () => {
    it("completes the line and the order once everything is verified", async () => {
      const order = await orderAndReceive([liver.id, glucose.id]);

      await submit(lineFor(order, liver), [{ testParameterId: totalProtein.id, value: "7.0" }]);
      await act(lineFor(order, liver), "verify");

      let current = dataOf<OrderRow>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}`)
          .set(auth(token))
          .expect(200),
      );
      expect(current.items.find((item) => item.testId === liver.id)?.status).toBe("COMPLETED");
      // One line left, so the order is still being worked.
      expect(current.status).toBe("IN_PROGRESS");

      await submit(lineFor(order, glucose), [
        { testParameterId: glucoseParameter.id, value: "5.1" },
      ]);
      await act(lineFor(order, glucose), "verify");

      current = dataOf<OrderRow>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}`)
          .set(auth(token))
          .expect(200),
      );
      expect(current.status).toBe("COMPLETED");
    });

    /**
     * `ORDER_STATUSES` calls `COMPLETED` terminal — "the honest action is a
     * new order". An amendment is not a new order, so it corrects a result
     * and leaves the order where it is.
     */
    it("leaves a completed order completed when a result is amended", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);
      await act(line, "verify");

      await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/amend`)
        .set(auth(token))
        .send({ reason: "Re-read.", values: [{ testParameterId: totalProtein.id, value: "8.0" }] })
        .expect(200);

      const current = dataOf<OrderRow>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}`)
          .set(auth(token))
          .expect(200),
      );
      expect(current.status).toBe("COMPLETED");
    });
  });

  // ------------------------------------------------------------- worklist

  describe("the department worklist", () => {
    it("lists received specimens with reporting outstanding, and drops them when done", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      let list = await worklist();
      expect(list.data.map((row) => row.orderItemId)).toEqual([line]);
      expect(list.data[0]?.stage).toBe("PENDING");
      expect(list.data[0]?.test?.name).toBe("Liver Panel");
      expect(list.data[0]?.department?.name).toBe("Biochemistry");
      expect(list.data[0]?.patient?.name).toBe("Ramesh Kumar");
      expect(list.meta?.total).toBe(1);

      await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results`)
        .set(auth(token))
        .send({ values: [{ testParameterId: totalProtein.id, value: "7.0" }] })
        .expect(200);
      list = await worklist();
      expect(list.data[0]?.stage).toBe("IN_PROGRESS");

      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);
      list = await worklist();
      expect(list.data[0]?.stage).toBe("AWAITING_VERIFICATION");

      await act(line, "verify");
      list = await worklist();
      expect(list.data).toEqual([]);
      expect(list.meta?.total).toBe(0);
    });

    it("leaves out a specimen that has not reached the laboratory", async () => {
      await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ testId: liver.id }] })
        .expect(201);

      expect((await worklist()).data).toEqual([]);
    });

    it("brings a rejected sheet back as work", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);
      await act(line, "verify");
      expect((await worklist()).data).toEqual([]);

      // Amending puts it back into the queue it had left.
      await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/amend`)
        .set(auth(token))
        .send({ reason: "Re-read.", values: [{ testParameterId: totalProtein.id, value: "8.0" }] })
        .expect(200);

      const list = await worklist();
      expect(list.data.map((row) => row.stage)).toEqual(["AWAITING_VERIFICATION"]);
    });

    it("orders by department, then priority, then age", async () => {
      // Biochemistry holds the liver panel, Haematology the glucose.
      const routine = await orderAndReceive([liver.id, glucose.id]);
      const urgent = await orderAndReceive([glucose.id], "STAT");

      const list = await worklist();

      expect(list.data.map((row) => [row.department?.name, row.priority, row.test?.name])).toEqual([
        ["Biochemistry", "ROUTINE", "Liver Panel"],
        ["Haematology", "STAT", "Fasting Glucose"],
        ["Haematology", "ROUTINE", "Fasting Glucose"],
      ]);

      expect(list.data[1]?.orderItemId).toBe(lineFor(urgent, glucose));
      expect(list.data[2]?.orderItemId).toBe(lineFor(routine, glucose));
    });

    it("filters by department, stage and priority", async () => {
      const order = await orderAndReceive([liver.id, glucose.id]);
      await submit(lineFor(order, glucose), [
        { testParameterId: glucoseParameter.id, value: "5.1" },
      ]);

      expect(
        (await worklist({ departmentId: haematology.id })).data.map((r) => r.test?.name),
      ).toEqual(["Fasting Glucose"]);
      expect(
        (await worklist({ stage: "AWAITING_VERIFICATION" })).data.map((r) => r.test?.name),
      ).toEqual(["Fasting Glucose"]);
      expect((await worklist({ stage: "PENDING" })).data.map((r) => r.test?.name)).toEqual([
        "Liver Panel",
      ]);
      expect((await worklist({ priority: "STAT" })).data).toEqual([]);
    });

    /**
     * A breach is reported, not hidden. The turnaround is measured from
     * reception, so the clock is wound back on the specimen rather than
     * waiting out the target in real time.
     */
    it("reports a turnaround breach against tests.turnaround_time", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      let list = await worklist();
      expect(list.data[0]?.turnaroundTarget).toBe(1440);
      expect(list.data[0]?.breached).toBe(false);
      expect(list.data[0]?.elapsedMinutes).toBeGreaterThanOrEqual(0);

      await dataSource.query(
        `UPDATE "samples" SET "received_at" = now() - interval '2 days'
          WHERE "order_id" = $1 AND "tenant_id" = $2`,
        [order.id, alpha.tenant.id],
      );

      list = await worklist();
      expect(list.data[0]?.breached).toBe(true);
      expect(list.data[0]?.elapsedMinutes).toBeGreaterThan(1440);
      expect((await worklist({ breached: "true" })).data.map((row) => row.orderItemId)).toEqual([
        line,
      ]);
      expect((await worklist({ breached: "false" })).data).toEqual([]);
    });

    it("shows one row per ordered test even after a recollection", async () => {
      const order = await orderAndReceive([liver.id]);
      const samples = dataOf<SampleRow[]>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/samples`)
          .set(auth(token))
          .expect(200),
      );

      await request(httpServer(app))
        .post(`/api/v1/samples/${samples[0]?.id ?? ""}/reject`)
        .set(auth(token))
        .send({ reason: "Haemolysed", recollect: true })
        .expect(200);

      // The replacement is pending, so there is nothing to work on yet.
      expect((await worklist()).data).toEqual([]);

      const all = dataOf<SampleRow[]>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/samples`)
          .set(auth(token))
          .expect(200),
      );
      const replacement = all.find((sample) => sample.status === "PENDING");

      await request(httpServer(app))
        .post(`/api/v1/samples/${replacement?.id ?? ""}/collect`)
        .set(auth(token))
        .send({})
        .expect(200);
      await request(httpServer(app))
        .post(`/api/v1/samples/${replacement?.id ?? ""}/receive`)
        .set(auth(token))
        .send({})
        .expect(200);

      const list = await worklist();
      expect(list.data).toHaveLength(1);
      expect(list.meta?.total).toBe(1);
      expect(list.data[0]?.sample?.id).toBe(replacement?.id);
    });

    it("shows another laboratory nothing of this one's work", async () => {
      await orderAndReceive([liver.id]);

      const list = await worklist({}, betaToken);
      expect(list.data).toEqual([]);
      expect(list.meta?.total).toBe(0);
    });

    it("refuses a caller without result:read", async () => {
      const collector = await seedColleague(dataSource, passwords, alpha, "COLLECTOR", [
        "sample:read",
      ]);
      const collectorToken = await login(collector.user.email, collector.password);

      const refused = await request(httpServer(app))
        .get("/api/v1/worklist")
        .set(auth(collectorToken))
        .expect(403);
      expect(errorOf(refused).code).toBe("FORBIDDEN");
    });
  });

  // ------------------------------------------------------------ dashboard

  describe("the dashboard tile", () => {
    /**
     * The tile and the worklist answer the same question through two
     * queries — `DashboardService` owns no tables and imports no module, so
     * it cannot call `WorklistService`. Nothing but this test keeps the two
     * definitions in step.
     */
    it("counts exactly what the worklist shows as awaiting verification", async () => {
      const order = await orderAndReceive([liver.id, glucose.id]);
      await submit(lineFor(order, liver), [{ testParameterId: totalProtein.id, value: "7.0" }]);
      await submit(lineFor(order, glucose), [
        { testParameterId: glucoseParameter.id, value: "5.1" },
      ]);

      const dashboard = dataOf<Dashboard>(
        await request(httpServer(app)).get("/api/v1/dashboard").set(auth(token)).expect(200),
      );
      const awaiting = await worklist({ stage: "AWAITING_VERIFICATION" });

      expect(dashboard.results?.awaitingVerification).toBe(2);
      expect(dashboard.results?.awaitingVerification).toBe(awaiting.meta?.total);
      expect(dashboard.results?.oldestAwaiting.map((row) => row.orderItemId).sort()).toEqual(
        awaiting.data.map((row) => row.orderItemId).sort(),
      );

      await act(lineFor(order, liver), "verify");

      const after = dataOf<Dashboard>(
        await request(httpServer(app)).get("/api/v1/dashboard").set(auth(token)).expect(200),
      );
      expect(after.results?.awaitingVerification).toBe(1);
    });

    /**
     * Absent, not zero, for a caller who cannot open the screen behind it —
     * the rule §25 states and the reason two other tiles are still missing.
     */
    it("is absent for a caller who cannot read results", async () => {
      const collector = await seedColleague(dataSource, passwords, alpha, "COLLECTOR", [
        "dashboard:read",
        "sample:read",
      ]);
      const collectorToken = await login(collector.user.email, collector.password);

      const dashboard = dataOf<Dashboard>(
        await request(httpServer(app))
          .get("/api/v1/dashboard")
          .set(auth(collectorToken))
          .expect(200),
      );
      expect(dashboard.results).toBeUndefined();
    });
  });
});
