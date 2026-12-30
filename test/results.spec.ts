import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { ReferenceRange } from "../src/master-data/entities/reference-range.entity.js";
import { SampleType } from "../src/master-data/entities/sample-type.entity.js";
import { TestParameter } from "../src/master-data/entities/test-parameter.entity.js";
import { Test as LabTest } from "../src/master-data/entities/test.entity.js";
import { OrderItem } from "../src/orders/entities/order-item.entity.js";
import {
  createTestingApp,
  dataOf,
  errorOf,
  httpServer,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

interface ResultRow {
  id: string;
  testParameterId: string;
  sampleId: string | null;
  value: string | null;
  unit: string | null;
  flag: string | null;
  status: string;
  referenceRangeId: string | null;
  previousResultId: string | null;
  deltaPercent: string | null;
  version: number;
}

interface SheetRow {
  parameter: { id: string; code: string; name: string; unit: string | null; isCalculated: boolean };
  options: { value: string }[];
  result: ResultRow | null;
  referenceRange: { id: string; lowValue: string | null; highValue: string | null } | null;
  previous: { value: string; unit: string | null; at: string } | null;
  criticalAcknowledged: boolean;
}

interface Sheet {
  orderItem: { id: string; status: string };
  sample: { id: string; status: string } | null;
  drawnAt: string;
  enterable: boolean;
  blockedReason: string | null;
  rows: SheetRow[];
}

interface OrderRow {
  id: string;
  items: { id: string; testId: string | null }[];
}

interface SampleRow {
  id: string;
  status: string;
}

interface VersionRow {
  id: string;
  versionNumber: number;
  value: string | null;
  flag: string | null;
  status: string;
  reason: string | null;
}

interface AcknowledgementRow {
  id: string;
  resultVersion: number;
  notifiedPerson: string;
  readBack: string;
  notifiedBy: string | null;
}

/**
 * Phase 11.2 — quantitative results (docs/PHASES.md §17).
 *
 * The phase's substance is not "a value can be stored". It is that the
 * value is **interpreted correctly**: against the range that applied to
 * this patient's sex and age on the day the specimen was taken, with
 * critical bounds that mean a telephone call rather than a bold number, and
 * with every stated value kept as history.
 *
 * So these tests are mostly about arithmetic and selection done by
 * PostgreSQL — flags, calculated parameters and the delta check — driven
 * through HTTP against a real database. A mocked one would test none of it:
 * the formula evaluation, the NUMERIC exactness and the composite foreign
 * key tying a result to the specimen that carried its test all live there.
 */
describe("results", () => {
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

  let serum: SampleType;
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

  const seedRange = async (
    parameter: TestParameter,
    range: Partial<ReferenceRange>,
  ): Promise<ReferenceRange> =>
    dataSource.getRepository(ReferenceRange).save({
      tenantId: alpha.tenant.id,
      testParameterId: parameter.id,
      gender: "ANY" as const,
      ageMin: null,
      ageMax: null,
      ageUnit: "YEAR" as const,
      lowValue: null,
      highValue: null,
      criticalLow: null,
      criticalHigh: null,
      effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
      effectiveTo: null,
      version: 1,
      ...range,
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

    liver = await dataSource.getRepository(LabTest).save({
      tenantId: alpha.tenant.id,
      departmentId: alpha.department.id,
      name: "Liver Panel",
      code: "LFT",
      price: "400.00",
      sampleTypeId: serum.id,
      resultType: "QUANTITATIVE" as const,
      status: "ACTIVE" as const,
      version: 1,
    });

    glucose = await dataSource.getRepository(LabTest).save({
      tenantId: alpha.tenant.id,
      departmentId: alpha.department.id,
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
    // The A:G ratio: globulin is total protein minus albumin, and the ratio
    // is never keyed in — it is what PostgreSQL computes on submission.
    ratio = await seedParameter(liver, "A:G Ratio", "AGR", 3, {
      unit: null,
      isCalculated: true,
      formula: "([ALB] / ([TP] - [ALB]))",
    });
    glucoseParameter = await seedParameter(glucose, "Glucose", "GLU", 1, { unit: "mmol/L" });

    await seedRange(totalProtein, {
      lowValue: "6.0000",
      highValue: "8.3000",
      criticalLow: "4.0000",
      criticalHigh: "12.0000",
    });
    await seedRange(albumin, { lowValue: "3.5000", highValue: "5.0000" });

    const patient = await request(httpServer(app))
      .post("/api/v1/patients")
      .set(auth(token))
      .send({
        firstName: "Ramesh",
        lastName: "Kumar",
        gender: "MALE",
        dateOfBirth: "1980-05-04",
      })
      .expect(201);
    patientId = dataOf<{ id: string }>(patient).id;

    const visit = await request(httpServer(app))
      .post("/api/v1/visits")
      .set(auth(token))
      .send({ patientId })
      .expect(201);
    visitId = dataOf<{ id: string }>(visit).id;
  });

  /** Order the tests, then take and receive the specimen they need. */
  const orderAndReceive = async (testIds: readonly string[]): Promise<OrderRow> => {
    const order = dataOf<OrderRow>(
      await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: testIds.map((testId) => ({ testId })) })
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

  const sheetOf = async (orderItemId: string, t: string = token, expectStatus = 200) => {
    const response = await request(httpServer(app))
      .get(`/api/v1/order-items/${orderItemId}/results`)
      .set(auth(t))
      .expect(expectStatus);
    return response;
  };

  const save = async (
    orderItemId: string,
    values: { testParameterId: string; value: string | null }[],
    t: string = token,
    expectStatus = 200,
  ) =>
    request(httpServer(app))
      .post(`/api/v1/order-items/${orderItemId}/results`)
      .set(auth(t))
      .send({ values })
      .expect(expectStatus);

  const submit = async (
    orderItemId: string,
    values?: { testParameterId: string; value: string | null }[],
    t: string = token,
    expectStatus = 200,
  ) =>
    request(httpServer(app))
      .post(`/api/v1/order-items/${orderItemId}/results/submit`)
      .set(auth(t))
      .send(values ? { values } : {})
      .expect(expectStatus);

  const rowFor = (sheet: Sheet, parameter: TestParameter) => {
    const row = sheet.rows.find((candidate) => candidate.parameter.id === parameter.id);
    if (!row) throw new Error(`no sheet row for ${parameter.code}`);
    return row;
  };

  describe("the entry sheet", () => {
    it("lists the test's parameters in display order, with units and ranges", async () => {
      const order = await orderAndReceive([liver.id]);
      const sheet = dataOf<Sheet>(await sheetOf(lineFor(order, liver)));

      expect(sheet.rows.map((row) => row.parameter.code)).toEqual(["TP", "ALB", "AGR"]);
      expect(rowFor(sheet, totalProtein).parameter.unit).toBe("g/dL");
      expect(rowFor(sheet, totalProtein).referenceRange?.lowValue).toBe("6.0000");
      expect(rowFor(sheet, ratio).parameter.isCalculated).toBe(true);
      expect(sheet.enterable).toBe(true);
      expect(sheet.sample?.status).toBe("RECEIVED");
    });

    /**
     * The hole `requires_specimen` closed, asserted from the result end.
     *
     * A test that needs a specimen and names no type plans no specimen at
     * all — so there is no linked sample to be waiting on, and
     * `blockedReason` used to return null for exactly that reason. The sheet
     * opened, a value could be stated, verified and released, and nothing
     * anywhere had taken a specimen from the patient.
     *
     * The order itself is now refused, so reaching this state requires
     * writing the order line directly — which is what makes this a test of
     * the lifecycle rather than of the order API.
     */
    it("refuses entry for a test whose required specimen was never planned", async () => {
      const unconfigured = await dataSource.getRepository(LabTest).save({
        tenantId: alpha.tenant.id,
        departmentId: alpha.department.id,
        name: "Creatine Kinase",
        code: "CPK",
        price: "300.00",
        // Needs a specimen, names none. `OrdersService` refuses it; this
        // row is written straight to the table to reach the state anyway.
        requiresSpecimen: true,
        sampleTypeId: null,
        resultType: "QUANTITATIVE" as const,
        status: "ACTIVE" as const,
        version: 1,
      });
      const ck = await seedParameter(unconfigured, "CK", "CK", 1);

      const order = await orderAndReceive([liver.id]);
      const line = await dataSource.getRepository(OrderItem).save({
        tenantId: alpha.tenant.id,
        orderId: order.id,
        testId: unconfigured.id,
        price: "300.00",
        discount: "0",
        status: "PENDING" as const,
      });

      const sheet = dataOf<Sheet>(await sheetOf(line.id));

      // Not enterable, and it says which configuration is missing rather
      // than claiming a specimen is on its way.
      expect(sheet.enterable).toBe(false);
      expect(sheet.blockedReason).toMatch(/does not say which/i);
      expect(sheet.sample).toBeNull();

      // And the write is refused, not merely the screen. A real parameter id,
      // so the refusal comes from the lifecycle rather than from the DTO
      // rejecting a malformed uuid with a 400.
      const refused = await save(line.id, [{ testParameterId: ck.id, value: "120" }], token, 409);
      expect(errorOf(refused).code).toBe("CONFLICT");
    });

    it("still opens for a test configured as needing no specimen", async () => {
      // The legitimate non-specimen workflow, preserved: a declared
      // specimen-free test has no tube to wait for and is enterable.
      const consult = await dataSource.getRepository(LabTest).save({
        tenantId: alpha.tenant.id,
        departmentId: alpha.department.id,
        name: "Clinical Review",
        code: "REVIEW",
        price: "500.00",
        requiresSpecimen: false,
        sampleTypeId: null,
        resultType: "QUANTITATIVE" as const,
        status: "ACTIVE" as const,
        version: 1,
      });
      const score = await seedParameter(consult, "Score", "SCORE", 1);

      const order = dataOf<OrderRow>(
        await request(httpServer(app))
          .post("/api/v1/orders")
          .set(auth(token))
          .send({ visitId, items: [{ testId: consult.id }] })
          .expect(201),
      );

      const sheet = dataOf<Sheet>(await sheetOf(lineFor(order, consult)));

      expect(sheet.enterable).toBe(true);
      expect(sheet.blockedReason).toBeNull();
      expect(sheet.sample).toBeNull();

      // And a value can actually be stated against it.
      await save(lineFor(order, consult), [{ testParameterId: score.id, value: "7" }], token, 200);
    });

    /**
     * A closed screen has to say why. "The specimen has not reached the
     * laboratory" is something a technician can act on; an empty page is
     * not, so the reason travels on the payload rather than as an error.
     */
    it("is readable but not enterable before the specimen has been received", async () => {
      const order = dataOf<OrderRow>(
        await request(httpServer(app))
          .post("/api/v1/orders")
          .set(auth(token))
          .send({ visitId, items: [{ testId: liver.id }] })
          .expect(201),
      );

      const sheet = dataOf<Sheet>(await sheetOf(lineFor(order, liver)));

      expect(sheet.enterable).toBe(false);
      expect(sheet.blockedReason).toMatch(/not reached the laboratory/i);

      const refused = await save(
        lineFor(order, liver),
        [{ testParameterId: totalProtein.id, value: "7.0" }],
        token,
        409,
      );
      expect(errorOf(refused).code).toBe("CONFLICT");
    });

    it("is another laboratory's 404, never its 403", async () => {
      const order = await orderAndReceive([liver.id]);

      const response = await sheetOf(lineFor(order, liver), betaToken, 404);
      expect(errorOf(response).code).toBe("NOT_FOUND");
    });
  });

  describe("entry and submission", () => {
    it("keeps a draft editable and stores the value exactly as typed", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      await save(line, [{ testParameterId: totalProtein.id, value: "7.2345" }]);
      let sheet = dataOf<Sheet>(await sheetOf(line));
      expect(rowFor(sheet, totalProtein).result?.value).toBe("7.2345");
      expect(rowFor(sheet, totalProtein).result?.status).toBe("DRAFT");
      // Nothing is interpreted until it is stated.
      expect(rowFor(sheet, totalProtein).result?.flag).toBeNull();

      await save(line, [{ testParameterId: totalProtein.id, value: "7.0000" }]);
      sheet = dataOf<Sheet>(await sheetOf(line));
      expect(rowFor(sheet, totalProtein).result?.value).toBe("7.0000");
    });

    it("refuses a value somebody else changed, and lets two people fill in one panel", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);
      const value = (parameter: TestParameter, was: string | null, now: string | null) => ({
        testParameterId: parameter.id,
        was,
        value: now,
      });
      const stored = async (parameter: TestParameter) =>
        rowFor(dataOf<Sheet>(await sheetOf(line)), parameter).result?.value ?? null;

      await save(line, [value(totalProtein, null, "7.2")]);

      // Another person opened the sheet blank and typed only the albumin.
      await save(line, [value(totalProtein, null, null), value(albumin, null, "4")]);
      expect(await stored(totalProtein)).toMatch(/^7\.2/);
      expect(await stored(albumin)).toMatch(/^4/);

      // They cannot replace a value they never saw…
      const refused = await save(line, [value(totalProtein, null, "6.5")], token, 409);
      expect(errorOf(refused).message).toMatch(/Somebody else has changed .* to 7\.2/);
      expect(await stored(totalProtein)).toMatch(/^7\.2/);

      // …nor sign one, even by leaving it alone.
      await submit(line, [value(totalProtein, null, null), value(albumin, "4", "4")], token, 409);

      // A save whose answer was lost is sent again and goes through, and so
      // does one that knew the value it is replacing.
      await save(line, [value(totalProtein, null, "7.2000")]);
      await save(line, [value(totalProtein, "7.2", "6.5")]);
      expect(await stored(totalProtein)).toMatch(/^6\.5/);
    });

    /**
     * The flag is computed by PostgreSQL against the range pinned onto the
     * row, and critical outranks high: a value past `critical_high` is also
     * past `high_value`, and calling it merely high would lose the only
     * part that needs acting on tonight.
     */
    it("flags submitted values against the range, critical first", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      const sheet = dataOf<Sheet>(
        await submit(line, [
          { testParameterId: totalProtein.id, value: "13.0" },
          { testParameterId: albumin.id, value: "4.0" },
        ]),
      );

      expect(rowFor(sheet, totalProtein).result?.flag).toBe("CRITICAL_HIGH");
      expect(rowFor(sheet, totalProtein).result?.status).toBe("SUBMITTED");
      expect(rowFor(sheet, albumin).result?.flag).toBe("NORMAL");
      // The range is pinned, so a reprint years later interprets it the
      // same way even after the laboratory revises its ranges.
      expect(rowFor(sheet, totalProtein).result?.referenceRangeId).not.toBeNull();
    });

    it("distinguishes high from low, and leaves an unranged value uninterpreted", async () => {
      const order = await orderAndReceive([liver.id, glucose.id]);

      const liverSheet = dataOf<Sheet>(
        await submit(lineFor(order, liver), [
          { testParameterId: totalProtein.id, value: "9.0" },
          { testParameterId: albumin.id, value: "2.0" },
        ]),
      );
      expect(rowFor(liverSheet, totalProtein).result?.flag).toBe("HIGH");
      expect(rowFor(liverSheet, albumin).result?.flag).toBe("LOW");

      // Glucose has no range configured at all. "Nothing to compare
      // against" is not "normal", so the flag stays null.
      const glucoseSheet = dataOf<Sheet>(
        await submit(lineFor(order, glucose), [
          { testParameterId: glucoseParameter.id, value: "5.0" },
        ]),
      );
      expect(rowFor(glucoseSheet, glucoseParameter).result?.flag).toBeNull();
      expect(rowFor(glucoseSheet, glucoseParameter).result?.status).toBe("SUBMITTED");
    });

    /**
     * The A:G ratio is `ALB / (TP - ALB)`: with 7.0 and 4.0 that is
     * 4 / 3 = 1.3333. Computed by PostgreSQL over NUMERIC on submission —
     * never in JavaScript, and never keyed in.
     */
    it("evaluates a calculated parameter on submission, and refuses one keyed in", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      const refused = await save(line, [{ testParameterId: ratio.id, value: "1.3" }], token, 400);
      expect(errorOf(refused).message).toMatch(/calculated/i);

      const sheet = dataOf<Sheet>(
        await submit(line, [
          { testParameterId: totalProtein.id, value: "7.0" },
          { testParameterId: albumin.id, value: "4.0" },
        ]),
      );

      expect(rowFor(sheet, ratio).result?.value).toBe("1.3333");
      expect(rowFor(sheet, ratio).result?.status).toBe("SUBMITTED");
    });

    /** A formula whose inputs are missing has no value, and is not stated. */
    it("leaves a calculated parameter blank when an input is missing", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      const sheet = dataOf<Sheet>(
        await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]),
      );

      expect(rowFor(sheet, totalProtein).result?.status).toBe("SUBMITTED");
      expect(rowFor(sheet, ratio).result?.value ?? null).toBeNull();
      expect(rowFor(sheet, ratio).result?.status ?? "DRAFT").toBe("DRAFT");
    });

    it("refuses a value a parameter cannot hold", async () => {
      const order = await orderAndReceive([liver.id]);

      const refused = await save(
        lineFor(order, liver),
        [{ testParameterId: totalProtein.id, value: "seven point two" }],
        token,
        400,
      );
      expect(errorOf(refused).code).toBe("VALIDATION_FAILED");
    });

    /**
     * A small host allows one connection. A submission that holds it and asks
     * for another waits for itself, until the host ends the request.
     */
    it("submits with only one database connection to be had", async () => {
      const order = await orderAndReceive([liver.id]);
      const held = Array.from({ length: (dataSource.options.poolSize ?? 10) - 1 }, () =>
        dataSource.createQueryRunner(),
      );
      let timer: NodeJS.Timeout | undefined;

      try {
        for (const runner of held) await runner.connect();
        const sent = submit(lineFor(order, liver), [
          { testParameterId: totalProtein.id, value: "7.0" },
        ]);
        const tooLong = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("It waited for a second connection.")), 15_000);
        });

        const sheet = dataOf<Sheet>(await Promise.race([sent, tooLong]));
        expect(rowFor(sheet, totalProtein).result?.referenceRangeId).not.toBeNull();
      } finally {
        clearTimeout(timer);
        for (const runner of held) await runner.release();
      }
    });

    it("refuses a submission with nothing entered", async () => {
      const order = await orderAndReceive([liver.id]);

      const refused = await submit(lineFor(order, liver), undefined, token, 400);
      expect(errorOf(refused).message).toMatch(/nothing has been entered/i);
    });

    /**
     * A submitted value has been stated. Phase 11.5 supersedes it with a
     * new version carrying a reason; nothing edits it in place.
     */
    it("refuses to edit a value that has already been submitted", async () => {
      const order = await orderAndReceive([liver.id]);
      const line = lineFor(order, liver);

      await submit(line, [{ testParameterId: totalProtein.id, value: "7.0" }]);

      const refused = await save(
        line,
        [{ testParameterId: totalProtein.id, value: "7.5" }],
        token,
        409,
      );
      expect(errorOf(refused).message).toMatch(/already been submitted/i);
    });
  });

  describe("reference range selection", () => {
    /**
     * Sex and age decide which range applies, and the age is the patient's
     * age **on the day the specimen was taken**. The patient here was born
     * in 1980 and the specimen is drawn today, so the adult band applies
     * and the paediatric one must not.
     */
    it("picks the band for the patient's sex and age at collection", async () => {
      await seedRange(glucoseParameter, {
        gender: "MALE",
        ageMin: 0,
        ageMax: 12,
        lowValue: "3.0000",
        highValue: "5.5000",
      });
      const adult = await seedRange(glucoseParameter, {
        gender: "MALE",
        ageMin: 13,
        ageMax: 120,
        lowValue: "4.0000",
        highValue: "7.0000",
      });

      const order = await orderAndReceive([glucose.id]);
      const sheet = dataOf<Sheet>(
        await submit(lineFor(order, glucose), [
          { testParameterId: glucoseParameter.id, value: "6.0" },
        ]),
      );

      expect(rowFor(sheet, glucoseParameter).result?.referenceRangeId).toBe(adult.id);
      // 6.0 is high for a child and normal for an adult. Picking the wrong
      // band is a wrong report, not a cosmetic difference.
      expect(rowFor(sheet, glucoseParameter).result?.flag).toBe("NORMAL");
    });

    it("prefers the patient's own sex over a range that applies to any", async () => {
      await seedRange(glucoseParameter, { gender: "ANY", lowValue: "1.0000", highValue: "2.0000" });
      const male = await seedRange(glucoseParameter, {
        gender: "MALE",
        lowValue: "4.0000",
        highValue: "7.0000",
      });

      const order = await orderAndReceive([glucose.id]);
      const sheet = dataOf<Sheet>(
        await submit(lineFor(order, glucose), [
          { testParameterId: glucoseParameter.id, value: "5.0" },
        ]),
      );

      expect(rowFor(sheet, glucoseParameter).result?.referenceRangeId).toBe(male.id);
      expect(rowFor(sheet, glucoseParameter).result?.flag).toBe("NORMAL");
    });

    /**
     * A superseded range is closed with `effective_to`, never edited
     * (docs/DATABASE.md §13). A specimen drawn today is interpreted against
     * the range in force today, not against one retired last year.
     */
    it("ignores a range that was no longer in force when the specimen was taken", async () => {
      await seedRange(glucoseParameter, {
        lowValue: "1.0000",
        highValue: "2.0000",
        effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
        effectiveTo: new Date("2021-01-01T00:00:00.000Z"),
      });
      const current = await seedRange(glucoseParameter, {
        lowValue: "4.0000",
        highValue: "7.0000",
        effectiveFrom: new Date("2021-01-01T00:00:00.000Z"),
      });

      const order = await orderAndReceive([glucose.id]);
      const sheet = dataOf<Sheet>(
        await submit(lineFor(order, glucose), [
          { testParameterId: glucoseParameter.id, value: "5.0" },
        ]),
      );

      expect(rowFor(sheet, glucoseParameter).result?.referenceRangeId).toBe(current.id);
    });

    /** An unknown age is not an excuse to apply an adult range to an infant. */
    it("applies only unbounded ranges when the patient has no date of birth", async () => {
      await seedRange(glucoseParameter, {
        ageMin: 13,
        ageMax: 120,
        lowValue: "4.0000",
        highValue: "7.0000",
      });

      const anonymous = dataOf<{ id: string }>(
        await request(httpServer(app))
          .post("/api/v1/patients")
          .set(auth(token))
          .send({ firstName: "Unknown", gender: "OTHER" })
          .expect(201),
      );
      const anonymousVisit = dataOf<{ id: string }>(
        await request(httpServer(app))
          .post("/api/v1/visits")
          .set(auth(token))
          .send({ patientId: anonymous.id })
          .expect(201),
      );

      const order = dataOf<OrderRow>(
        await request(httpServer(app))
          .post("/api/v1/orders")
          .set(auth(token))
          .send({ visitId: anonymousVisit.id, items: [{ testId: glucose.id }] })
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

      const sheet = dataOf<Sheet>(
        await submit(lineFor(order, glucose), [
          { testParameterId: glucoseParameter.id, value: "5.0" },
        ]),
      );

      expect(rowFor(sheet, glucoseParameter).result?.referenceRangeId).toBeNull();
      expect(rowFor(sheet, glucoseParameter).result?.flag).toBeNull();
    });
  });

  describe("the delta check", () => {
    /**
     * A flag for a human to look at, never a refusal: a doubled value is
     * exactly the result a laboratory must report.
     */
    it("records the patient's previous value and how far this one moved", async () => {
      const first = await orderAndReceive([glucose.id]);
      await submit(lineFor(first, glucose), [
        { testParameterId: glucoseParameter.id, value: "5.0" },
      ]);

      const second = await orderAndReceive([glucose.id]);
      const sheet = dataOf<Sheet>(
        await submit(lineFor(second, glucose), [
          { testParameterId: glucoseParameter.id, value: "10.0" },
        ]),
      );

      const row = rowFor(sheet, glucoseParameter);
      expect(row.result?.previousResultId).not.toBeNull();
      expect(row.result?.deltaPercent).toBe("100.00");
      expect(row.previous?.value).toBe("5.0000");
    });

    it("has nothing to compare against on a first result", async () => {
      const order = await orderAndReceive([glucose.id]);
      const sheet = dataOf<Sheet>(
        await submit(lineFor(order, glucose), [
          { testParameterId: glucoseParameter.id, value: "5.0" },
        ]),
      );

      const row = rowFor(sheet, glucoseParameter);
      expect(row.result?.previousResultId).toBeNull();
      expect(row.result?.deltaPercent).toBeNull();
    });
  });

  describe("history", () => {
    it("writes a version row for every value stated", async () => {
      const order = await orderAndReceive([liver.id]);
      const sheet = dataOf<Sheet>(
        await submit(lineFor(order, liver), [
          { testParameterId: totalProtein.id, value: "7.0" },
          { testParameterId: albumin.id, value: "4.0" },
        ]),
      );

      const resultId = rowFor(sheet, totalProtein).result?.id as string;
      const detail = dataOf<{ versions: VersionRow[] }>(
        await request(httpServer(app))
          .get(`/api/v1/results/${resultId}`)
          .set(auth(token))
          .expect(200),
      );

      expect(detail.versions).toHaveLength(1);
      expect(detail.versions[0]?.versionNumber).toBe(1);
      expect(detail.versions[0]?.value).toBe("7.0000");
      expect(detail.versions[0]?.status).toBe("SUBMITTED");
      // Null on a first statement: the value was entered, not changed.
      expect(detail.versions[0]?.reason).toBeNull();

      // The calculated parameter has its own history even though nobody
      // typed it.
      const ratioId = rowFor(sheet, ratio).result?.id as string;
      const ratioDetail = dataOf<{ versions: VersionRow[] }>(
        await request(httpServer(app))
          .get(`/api/v1/results/${ratioId}`)
          .set(auth(token))
          .expect(200),
      );
      expect(ratioDetail.versions[0]?.value).toBe("1.3333");
    });

    it("lists every result on an order", async () => {
      const order = await orderAndReceive([liver.id, glucose.id]);
      await submit(lineFor(order, liver), [{ testParameterId: totalProtein.id, value: "7.0" }]);
      await submit(lineFor(order, glucose), [
        { testParameterId: glucoseParameter.id, value: "5.0" },
      ]);

      const rows = dataOf<ResultRow[]>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/results`)
          .set(auth(token))
          .expect(200),
      );

      expect(rows.filter((row) => row.status === "SUBMITTED")).toHaveLength(2);
    });
  });

  describe("critical values", () => {
    /**
     * A critical value is not merely flagged. Somebody has to tell a
     * clinician, and the laboratory has to be able to show afterwards that
     * they did — which is what Phase 12.2 checks before releasing a report.
     */
    it("records who was told, when, by whom and the read-back", async () => {
      const order = await orderAndReceive([liver.id]);
      const sheet = dataOf<Sheet>(
        await submit(lineFor(order, liver), [{ testParameterId: totalProtein.id, value: "3.0" }]),
      );

      const row = rowFor(sheet, totalProtein);
      expect(row.result?.flag).toBe("CRITICAL_LOW");
      expect(row.criticalAcknowledged).toBe(false);

      const acknowledgements = dataOf<AcknowledgementRow[]>(
        await request(httpServer(app))
          .post(`/api/v1/results/${row.result?.id ?? ""}/acknowledge`)
          .set(auth(token))
          .send({ notifiedPerson: "Dr Sharma", readBack: "Total protein 3.0 g/dL" })
          .expect(200),
      );

      expect(acknowledgements).toHaveLength(1);
      expect(acknowledgements[0]?.notifiedPerson).toBe("Dr Sharma");
      expect(acknowledgements[0]?.notifiedBy).toBe(alpha.user.id);
      expect(acknowledgements[0]?.resultVersion).toBe(1);

      const after = dataOf<Sheet>(await sheetOf(lineFor(order, liver)));
      expect(rowFor(after, totalProtein).criticalAcknowledged).toBe(true);
    });

    it("refuses an acknowledgement for a value that is not critical", async () => {
      const order = await orderAndReceive([liver.id]);
      const sheet = dataOf<Sheet>(
        await submit(lineFor(order, liver), [{ testParameterId: totalProtein.id, value: "7.0" }]),
      );

      const refused = await request(httpServer(app))
        .post(`/api/v1/results/${rowFor(sheet, totalProtein).result?.id ?? ""}/acknowledge`)
        .set(auth(token))
        .send({ notifiedPerson: "Dr Sharma", readBack: "Total protein 7.0 g/dL" })
        .expect(400);

      expect(errorOf(refused).message).toMatch(/not a critical value/i);
    });

    it("refuses a blank read-back", async () => {
      const order = await orderAndReceive([liver.id]);
      const sheet = dataOf<Sheet>(
        await submit(lineFor(order, liver), [{ testParameterId: totalProtein.id, value: "3.0" }]),
      );

      await request(httpServer(app))
        .post(`/api/v1/results/${rowFor(sheet, totalProtein).result?.id ?? ""}/acknowledge`)
        .set(auth(token))
        .send({ notifiedPerson: "Dr Sharma", readBack: "   " })
        .expect(400);
    });
  });

  describe("authorisation", () => {
    it("refuses submission to a caller who may only enter", async () => {
      const entryOnly = await seedTenant(dataSource, passwords, "GAMMA", [
        "patient:read",
        "order:read",
        "sample:read",
        "result:read",
        "result:enter",
      ]);
      const entryToken = await login(entryOnly);

      // The caller's own laboratory has no orders; the 403 is about the
      // grant and is decided before anything is looked up.
      const response = await request(httpServer(app))
        .post(`/api/v1/order-items/${alpha.branch.id}/results/submit`)
        .set(auth(entryToken))
        .send({})
        .expect(403);

      expect(errorOf(response).code).toBe("FORBIDDEN");
    });

    it("refuses entry to a caller who may only read", async () => {
      const readOnly = await seedTenant(dataSource, passwords, "DELTA", ["result:read"]);
      const readToken = await login(readOnly);

      await request(httpServer(app))
        .post(`/api/v1/order-items/${alpha.branch.id}/results`)
        .set(auth(readToken))
        .send({ values: [{ testParameterId: totalProtein.id, value: "7.0" }] })
        .expect(403);
    });
  });
});
