// Imported first, and deliberately: it puts values into `process.env` that
// the application reads while it is being imported, so anything below this
// point is already too late. See `environment.ts`.
import { CHROMIUM } from "./environment.js";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { Doctor } from "../src/doctors/entities/doctor.entity.js";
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

interface RegisterRow {
  orderId: string;
  orderNumber: string;
  stage: string;
  registeredAt: string;
  priority: string;
  branch: { id: string; code: string | null };
  patient: { id: string; name: string; code: string; gender: string } | null;
  doctor: { id: string; name: string } | null;
  lines: { total: number; reported: number };
  report: { id: string; status: string; delivered: boolean } | null;
  items: { orderItemId: string; name: string; code: string; status: string }[];
}

interface RegisterSummary {
  from: string;
  to: string;
  total: number;
  counts: Record<string, number>;
  delivered: number;
  released: number;
}

interface Envelope<T> {
  data: T;
  meta?: { page: number; pageSize: number; total: number; hasMore: boolean };
}

interface OrderRow {
  id: string;
  orderNumber: string;
  items: { id: string; testId: string | null }[];
}

interface SampleRow {
  id: string;
}

/**
 * The reporting register — `GET /report-register` and its summary.
 *
 * Added outside the phase plan by explicit instruction, on the same footing
 * as the bill document and the bulk test import.
 *
 * ## What this file is organised around
 *
 * The register's whole value is one derived column, so the ladder it
 * derives is what gets the attention: a registration with nothing entered
 * is `NEW`, one part-entered is `IN_PROGRESS`, one wholly verified is
 * `FINAL`, and the two report-backed stages sit above them. Getting any
 * rung wrong is silent — the row simply appears on the wrong tab, and
 * somebody stops trusting the tab row rather than reporting a bug.
 *
 * Three further things get the same attention because they are the ones
 * that would be a defect rather than a disagreement:
 *
 * - **The tabs must sum to the list.** They come from two queries over the
 *   same predicate, which is exactly the arrangement `test/verification`
 *   keeps the dashboard and the worklist in step over. Nothing but a test
 *   holds two copies of a predicate together.
 * - **Another laboratory's day is not visible**, and an unauthorised branch
 *   narrows to nothing rather than widening.
 * - **A blank draft is not progress.** A calculated parameter whose inputs
 *   are incomplete leaves one behind as a matter of course, and counting it
 *   would move every panel out of `NEW` the moment a sheet was opened.
 */
describe("report register", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let beta: TenantFixture;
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

  /** Today in the **server's** zone, which is what the rows are written in. */
  const today = () => new Date().toISOString().slice(0, 10);

  let serum: SampleType;
  let liver: LabTest;
  let glucose: LabTest;
  let totalProtein: TestParameter;
  let glucoseParameter: TestParameter;
  let doctor: Doctor;
  let patientId: string;
  let visitId: string;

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

    doctor = await dataSource.getRepository(Doctor).save({
      tenantId: alpha.tenant.id,
      name: "Dr Anita Rao",
      status: "ACTIVE" as const,
    });

    const tests = dataSource.getRepository(LabTest);
    liver = await tests.save({
      tenantId: alpha.tenant.id,
      departmentId: alpha.department.id,
      name: "Liver Panel",
      code: "LFT",
      price: "400.00",
      sampleTypeId: serum.id,
      requiresSpecimen: true,
      resultType: "QUANTITATIVE" as const,
      status: "ACTIVE" as const,
      version: 1,
    });
    glucose = await tests.save({
      tenantId: alpha.tenant.id,
      departmentId: alpha.department.id,
      name: "Fasting Glucose",
      code: "GLU",
      price: "120.00",
      sampleTypeId: serum.id,
      requiresSpecimen: true,
      resultType: "QUANTITATIVE" as const,
      status: "ACTIVE" as const,
      version: 1,
    });

    const parameters = dataSource.getRepository(TestParameter);
    totalProtein = await parameters.save({
      tenantId: alpha.tenant.id,
      testId: liver.id,
      name: "Total Protein",
      code: "TP",
      dataType: "NUMERIC" as const,
      unit: "g/dL",
      isCalculated: false,
      formula: null,
      displayOrder: 1,
    });
    glucoseParameter = await parameters.save({
      tenantId: alpha.tenant.id,
      testId: glucose.id,
      name: "Glucose",
      code: "GLU",
      dataType: "NUMERIC" as const,
      unit: "mmol/L",
      isCalculated: false,
      formula: null,
      displayOrder: 1,
    });

    patientId = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({
          firstName: "Diya",
          lastName: "Sharma",
          gender: "FEMALE",
          dateOfBirth: "2002-04-11",
          phone: "9876543210",
        })
        .expect(201),
    ).id;

    visitId = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/visits")
        .set(auth(token))
        .send({ patientId, doctorId: doctor.id })
        .expect(201),
    ).id;
  });

  // ------------------------------------------------------------- helpers

  const order = async (testIds: readonly string[], priority?: string): Promise<OrderRow> =>
    dataOf<OrderRow>(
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

  /** Draw and book in every tube the order planned. */
  const receive = async (orderId: string): Promise<void> => {
    const samples = dataOf<SampleRow[]>(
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

  const lineFor = (row: OrderRow, test: LabTest) => {
    const item = row.items.find((candidate) => candidate.testId === test.id);
    if (!item) throw new Error(`no order line for ${test.code}`);
    return item.id;
  };

  const submit = async (line: string, parameterId: string, value: string) =>
    request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/submit`)
      .set(auth(token))
      .send({ values: [{ testParameterId: parameterId, value }] })
      .expect(200);

  const verify = async (line: string) =>
    request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/verify`)
      .set(auth(verifierToken))
      .send({})
      .expect(200);

  const register = async (
    query: Record<string, string> = {},
    t: string = token,
  ): Promise<Envelope<RegisterRow[]>> => {
    const response = await request(httpServer(app))
      .get("/api/v1/report-register")
      .query({ from: today(), to: today(), ...query })
      .set(auth(t))
      .expect(200);

    return response.body as Envelope<RegisterRow[]>;
  };

  const summary = async (
    query: Record<string, string> = {},
    t: string = token,
  ): Promise<RegisterSummary> =>
    dataOf<RegisterSummary>(
      await request(httpServer(app))
        .get("/api/v1/report-register/summary")
        .query({ from: today(), to: today(), ...query })
        .set(auth(t))
        .expect(200),
    );

  const stageOf = (rows: readonly RegisterRow[], orderId: string): string => {
    const row = rows.find((candidate) => candidate.orderId === orderId);
    if (!row) throw new Error(`order ${orderId} is not on the register`);
    return row.stage;
  };

  // --------------------------------------------------------- the ladder

  describe("the stage it derives", () => {
    it("is NEW while nothing has been stated", async () => {
      const placed = await order([liver.id]);

      const { data, meta } = await register();

      expect(meta?.total).toBe(1);
      expect(data).toHaveLength(1);
      expect(data[0]?.stage).toBe("NEW");
      expect(data[0]?.lines).toEqual({ total: 1, reported: 0 });
      expect(data[0]?.orderId).toBe(placed.id);
      expect(data[0]?.report).toBeNull();
    });

    it("stays NEW once the specimen is received but nothing is entered", async () => {
      const placed = await order([liver.id]);
      await receive(placed.id);

      // Still `NEW`: a tube in the building is not a finding. Where the
      // specimen has got to is deliberately not on this row — register
      // item B-24, deferred by explicit instruction (§U.5).
      expect(stageOf((await register()).data, placed.id)).toBe("NEW");
    });

    it("is IN_PROGRESS once one line of several is verified", async () => {
      const placed = await order([liver.id, glucose.id]);
      await receive(placed.id);

      await submit(lineFor(placed, liver), totalProtein.id, "7.1");
      await verify(lineFor(placed, liver));

      const { data } = await register();

      expect(stageOf(data, placed.id)).toBe("IN_PROGRESS");
      expect(data[0]?.lines).toEqual({ total: 2, reported: 1 });
    });

    it("is IN_PROGRESS on a stated value nobody has signed off", async () => {
      const placed = await order([liver.id]);
      await receive(placed.id);
      await submit(lineFor(placed, liver), totalProtein.id, "7.1");

      expect(stageOf((await register()).data, placed.id)).toBe("IN_PROGRESS");
    });

    it("is FINAL once every line is verified, before any report exists", async () => {
      const placed = await order([liver.id, glucose.id]);
      await receive(placed.id);

      await submit(lineFor(placed, liver), totalProtein.id, "7.1");
      await verify(lineFor(placed, liver));
      await submit(lineFor(placed, glucose), glucoseParameter.id, "5.2");
      await verify(lineFor(placed, glucose));

      const { data } = await register();

      expect(stageOf(data, placed.id)).toBe("FINAL");
      expect(data[0]?.lines).toEqual({ total: 2, reported: 2 });
      // "Ready to go out" is not "gone out": no document has been made.
      expect(data[0]?.report).toBeNull();
    });

    it("counts a cancelled line out of both halves rather than holding the order open", async () => {
      const placed = await order([liver.id, glucose.id]);

      // Withdrawn **before** the tube is drawn. `assertItemsNotDrawn`
      // refuses a line whose specimen has already been taken, which is the
      // server being right: the patient was stuck, and the record of that
      // is not a thing a cancellation may quietly erase.
      await request(httpServer(app))
        .put(`/api/v1/orders/${placed.id}/items/${lineFor(placed, glucose)}/status`)
        .set(auth(token))
        .send({ status: "CANCELLED" })
        .expect(200);

      await receive(placed.id);
      await submit(lineFor(placed, liver), totalProtein.id, "7.1");
      await verify(lineFor(placed, liver));

      const { data } = await register();

      expect(data[0]?.lines).toEqual({ total: 1, reported: 1 });
      expect(stageOf(data, placed.id)).toBe("FINAL");
    });

    it("leaves a cancelled order off the register entirely", async () => {
      const placed = await order([liver.id]);
      await request(httpServer(app))
        .post(`/api/v1/orders/${placed.id}/cancel`)
        .set(auth(token))
        .expect(200);

      const { data, meta } = await register();

      expect(data).toHaveLength(0);
      expect(meta?.total).toBe(0);
    });
  });

  // ------------------------------------------------- what a row carries

  describe("the row", () => {
    it("names the patient, the referring doctor and what was ordered", async () => {
      const placed = await order([liver.id, glucose.id], "STAT");

      const { data } = await register();
      const row = data[0];

      expect(row?.patient?.name).toBe("Diya Sharma");
      expect(row?.patient?.gender).toBe("FEMALE");
      expect(row?.doctor?.name).toBe("Dr Anita Rao");
      expect(row?.priority).toBe("STAT");
      expect(row?.branch.id).toBe(alpha.branch.id);
      expect(row?.orderNumber).toBe(placed.orderNumber);
      // Ordered as `OrdersService.itemsQuery` orders them: by test name.
      expect(row?.items.map((item) => item.code)).toEqual(["GLU", "LFT"]);
    });

    it("says `null` for a doctor rather than inventing one", async () => {
      const walkIn = dataOf<{ id: string }>(
        await request(httpServer(app))
          .post("/api/v1/visits")
          .set(auth(token))
          .send({ patientId })
          .expect(201),
      ).id;

      await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId: walkIn, items: [{ testId: liver.id }] })
        .expect(201);

      const { data } = await register();

      expect(data.some((row) => row.doctor === null)).toBe(true);
    });
  });

  // ------------------------------------------------ the counts and tabs

  describe("the summary", () => {
    it("sums to the list's own total across every stage", async () => {
      const untouched = await order([liver.id]);
      const started = await order([liver.id, glucose.id]);
      await receive(started.id);
      await submit(lineFor(started, liver), totalProtein.id, "7.1");

      const counts = await summary();
      const all = await register({ stage: "ALL" });

      expect(counts.total).toBe(all.meta?.total);
      expect(Object.values(counts.counts).reduce((sum, value) => sum + value, 0)).toBe(
        counts.total,
      );

      // And each tab's figure is the total of that tab's own list — which
      // is the thing two copies of one predicate have to keep agreeing on.
      for (const [stage, count] of Object.entries(counts.counts)) {
        const page = await register({ stage });
        expect(page.meta?.total).toBe(count);
      }

      expect(stageOf(all.data, untouched.id)).toBe("NEW");
      expect(stageOf(all.data, started.id)).toBe("IN_PROGRESS");
    });

    it("counts the same search the list is narrowed by", async () => {
      await order([liver.id]);

      const matching = await summary({ search: "Diya" });
      const missing = await summary({ search: "Nobody" });

      expect(matching.total).toBe(1);
      expect(missing.total).toBe(0);
      expect((await register({ search: "Nobody" })).meta?.total).toBe(0);
    });

    it("finds a patient by full name and by a formatted phone number", async () => {
      await order([liver.id]);

      for (const search of ["Diya Sharma", "diya  sharma", "+91 98765 43210"]) {
        expect((await register({ search })).meta?.total).toBe(1);
        expect((await summary({ search })).total).toBe(1);
      }
      expect((await register({ search: "Diya Rao" })).meta?.total).toBe(0);
    });

    it("puts STAT and then urgent first when asked, oldest first within each", async () => {
      const routine = await order([liver.id]);
      const urgent = await order([liver.id], "URGENT");
      const stat = await order([liver.id], "STAT");
      const later = await order([liver.id]);

      const { data } = await register({ sort: "URGENT" });
      expect(data.map((row) => row.orderId)).toEqual([stat.id, urgent.id, routine.id, later.id]);

      // Unchanged where nothing is asked for.
      expect((await register()).data[0]?.orderId).toBe(routine.id);
    });

    it("reports no delivery denominator before anything is released", async () => {
      await order([liver.id]);

      const counts = await summary();

      expect(counts.released).toBe(0);
      expect(counts.delivered).toBe(0);
    });
  });

  // --------------------------------------------------------- the window

  describe("the window", () => {
    it("excludes a day the order was not registered on", async () => {
      await order([liver.id]);

      const earlier = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const { meta } = await register({ from: earlier, to: earlier });

      expect(meta?.total).toBe(0);
    });

    it("includes it once the window is widened to cover it", async () => {
      await order([liver.id]);

      const earlier = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const { meta } = await register({ from: earlier, to: today() });

      expect(meta?.total).toBe(1);
    });

    it("swaps a reversed pair rather than answering nothing", async () => {
      await order([liver.id]);

      const earlier = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const { meta } = await register({ from: today(), to: earlier });

      expect(meta?.total).toBe(1);
    });
  });

  // ------------------------------------------------------- the boundary

  describe("isolation", () => {
    it("does not show another laboratory's day", async () => {
      await order([liver.id]);

      const { data, meta } = await register({}, betaToken);

      expect(data).toHaveLength(0);
      expect(meta?.total).toBe(0);
      expect((await summary({}, betaToken)).total).toBe(0);
    });

    it("narrows to nothing for a branch outside the grant", async () => {
      await order([liver.id]);

      const { meta } = await register({ branchId: beta.branch.id });

      expect(meta?.total).toBe(0);
    });

    it("refuses a caller without report:read", async () => {
      const reader = await seedColleague(dataSource, passwords, alpha, "READER", ["order:read"]);
      const readerToken = await login(reader.user.email, reader.password);

      await request(httpServer(app))
        .get("/api/v1/report-register")
        .set(auth(readerToken))
        .expect(403);
    });
  });

  // ------------------------------------------- the report-backed stages
  //
  // Rendering needs a real browser, so these run only where there is one —
  // the same arrangement `report-lifecycle.spec.ts` uses. The three rungs
  // below them do not, and run everywhere.

  describe.runIf(CHROMIUM !== null)("once a report exists", () => {
    const generate = async (orderId: string) =>
      dataOf<{ report: { id: string } }>(
        await request(httpServer(app))
          .post(`/api/v1/orders/${orderId}/report`)
          .set(auth(token))
          .expect(200),
      );

    const reportable = async (): Promise<OrderRow> => {
      const placed = await order([liver.id]);
      await receive(placed.id);
      await submit(lineFor(placed, liver), totalProtein.id, "7.1");
      await verify(lineFor(placed, liver));
      return placed;
    };

    it("stays FINAL while the document is generated and unreleased", async () => {
      const placed = await reportable();
      await generate(placed.id);

      const { data } = await register();

      expect(stageOf(data, placed.id)).toBe("FINAL");
      expect(data[0]?.report?.status).toBe("GENERATED");
      // Generated is not sent: `delivered` is keyed on the current version
      // having actually gone out.
      expect(data[0]?.report?.delivered).toBe(false);
      // Nor is it waiting to be sent: it has to be released first.
      expect((await register({ delivery: "UNSENT" })).meta?.total).toBe(0);
    });

    it("becomes SIGNED_OFF when the report is released", async () => {
      const placed = await reportable();
      const { report } = await generate(placed.id);

      await request(httpServer(app))
        .post(`/api/v1/reports/${report.id}/release`)
        .set(auth(token))
        .expect(200);

      const { data } = await register();

      expect(stageOf(data, placed.id)).toBe("SIGNED_OFF");
      expect((await summary()).released).toBe(1);

      // Released and not sent, which is one filter on both endpoints.
      expect((await register({ delivery: "UNSENT" })).meta?.total).toBe(1);
      expect((await summary({ delivery: "UNSENT" })).total).toBe(1);
      expect((await register({ delivery: "UNSENT" })).data[0]?.orderId).toBe(placed.id);
    });

    it("becomes AMENDED — never SIGNED_OFF — once a released report is superseded", async () => {
      const placed = await reportable();
      const { report } = await generate(placed.id);

      await request(httpServer(app))
        .post(`/api/v1/reports/${report.id}/release`)
        .set(auth(token))
        .expect(200);
      await request(httpServer(app))
        .post(`/api/v1/reports/${report.id}/amend`)
        .set(auth(token))
        .send({ reason: "Haemolysed sample; redrawn and re-run." })
        .expect(200);

      const { data } = await register();

      // The whole reason `AMENDED` is a stage of its own: the patient is
      // holding a document the laboratory no longer stands behind, and
      // filing it under "signed off" would hide the most urgent row.
      expect(stageOf(data, placed.id)).toBe("AMENDED");
      expect((await summary()).counts.SIGNED_OFF).toBe(0);
      expect((await summary()).counts.AMENDED).toBe(1);
    });
  });
});
