// Imported first, and deliberately: it puts values into `process.env` that
// the application reads while it is being imported, so anything below this
// point is already too late. See `environment.ts`.
import { CHROMIUM, STORAGE_ROOT } from "./environment.js";

import { rm } from "node:fs/promises";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { Branch } from "../src/branch/entities/branch.entity.js";
import { BranchMembership } from "../src/branch/entities/branch-membership.entity.js";
import { DocumentChromeService } from "../src/documents/document-chrome.service.js";
import { PasswordService } from "../src/auth/password.service.js";
import { FilesService } from "../src/files/files.service.js";
import { ReportDocumentService } from "../src/reports/report-document.service.js";
import { ReportHtmlService } from "../src/reports/report-html.service.js";
import { ReportsModule } from "../src/reports/reports.module.js";
import { systemContext } from "../src/tenant/types/tenant-context.js";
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

interface ReportVersionRow {
  id: string;
  versionNumber: number;
  fileId: string | null;
  generatedAt: string;
  releasedAt: string | null;
  releaseReason: string | null;
  createdBy: string | null;
}

interface ReportRow {
  id: string;
  reportNumber: string;
  status: string;
  currentVersionId: string | null;
  currentVersionNumber: number | null;
  releasedAt: string | null;
  orderId: string;
}

interface ReportDetail {
  outOfDate: boolean;
  report: ReportRow;
  versions: ReportVersionRow[];
}

interface OrderRow {
  id: string;
  orderNumber: string;
  items: { id: string; testId: string | null }[];
}

interface SampleRow {
  id: string;
}

interface Envelope<T> {
  data: T;
  meta?: { total: number };
}

interface Dashboard {
  reports?: {
    awaitingRelease: number;
    oldestAwaiting: { id: string; reportNumber: string; status: string }[];
  };
}

/**
 * Phase 12.2 — the report lifecycle (docs/PHASES.md §18, §33).
 *
 * Phase 12 is the third hard gate: **report versioning and release rules
 * must pass**. Four rules are what that means, and this file is organised
 * around them:
 *
 * - **Generation is from verified results only.** A report says what the
 *   laboratory has signed off and nothing else.
 * - **Released reports are immutable.** Not "are not edited by the UI" —
 *   the database refuses to change what a released version says, and the
 *   only way past it is a new version.
 * - **An amendment carries a reason**, and every prior version stays
 *   retrievable.
 * - **A report carrying an unacknowledged critical value cannot be
 *   released.** Phase 11.2 built `critical_value_acknowledgements` on that
 *   promise; this is where it is kept.
 *
 * The completion criterion "a released report renders identically on every
 * later retrieval" gets its own tests. No PDF is kept, so everything a report
 * prints is changed underneath a released one, and it is drawn again.
 */
/** The smallest picture there is, for a letterhead and a signature. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** A PDF without the one thing in it that says when it was drawn. */
const undated = (pdf: Buffer): string => pdf.toString("latin1").replace(/D:\d{14}[^)]*/g, "");

describe.skipIf(CHROMIUM === null)("report lifecycle", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let beta: TenantFixture;
  /** A second person, because a result is never verified by its author. */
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
    await rm(STORAGE_ROOT, { recursive: true, force: true });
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
  let liver: LabTest;
  let glucose: LabTest;
  let totalProtein: TestParameter;
  let glucoseParameter: TestParameter;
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

    const tests = dataSource.getRepository(LabTest);
    liver = await tests.save({
      tenantId: alpha.tenant.id,
      departmentId: alpha.department.id,
      name: "Liver Panel",
      code: "LFT",
      price: "400.00",
      method: "Spectrophotometry",
      sampleTypeId: serum.id,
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

    const patientId = dataOf<{ id: string }>(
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

  /** Report a value and have the second person sign it off. */
  const reportAndVerify = async (
    line: string,
    parameterId: string,
    value: string,
  ): Promise<void> => {
    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/submit`)
      .set(auth(token))
      .send({ values: [{ testParameterId: parameterId, value }] })
      .expect(200);

    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/verify`)
      .set(auth(verifierToken))
      .send({})
      .expect(200);
  };

  const generate = async (orderId: string, t: string = token, status = 200) =>
    request(httpServer(app)).post(`/api/v1/orders/${orderId}/report`).set(auth(t)).expect(status);

  const release = async (reportId: string, t: string = token, status = 200) =>
    request(httpServer(app))
      .post(`/api/v1/reports/${reportId}/release`)
      .set(auth(t))
      .expect(status);

  const amend = async (reportId: string, reason: string, t: string = token, status = 200) =>
    request(httpServer(app))
      .post(`/api/v1/reports/${reportId}/amend`)
      .set(auth(t))
      .send({ reason })
      .expect(status);

  const detailOf = async (reportId: string, t: string = token) =>
    dataOf<ReportDetail>(
      await request(httpServer(app)).get(`/api/v1/reports/${reportId}`).set(auth(t)).expect(200),
    );

  const pdfOf = async (reportId: string, versionId: string) => {
    const response = await request(httpServer(app))
      .get(`/api/v1/reports/${reportId}/versions/${versionId}/pdf`)
      .set(auth(token))
      .expect(200);
    return Buffer.from(response.body as Buffer);
  };

  /** The tests on the only report version there is. */
  const printedTests = async (): Promise<string[]> => {
    const rows = await dataSource.query<{ test: string }[]>(
      `SELECT section->>'testName' AS test
         FROM "report_versions", jsonb_array_elements("content" #> '{document,sections}') section
        ORDER BY 1`,
    );
    return rows.map((row) => row.test);
  };

  /** An order with one verified liver panel, ready to report. */
  const verifiedOrder = async (value = "7.2"): Promise<OrderRow> => {
    const order = await orderAndReceive([liver.id]);
    await reportAndVerify(lineFor(order, liver), totalProtein.id, value);
    return order;
  };

  // ------------------------------------------------------------- generation

  describe("generation", () => {
    it("numbers the report, keeps no PDF and makes it version 1", async () => {
      const order = await verifiedOrder();
      const detail = dataOf<ReportDetail>(await generate(order.id));

      expect(detail.report.reportNumber).toBe(`R${order.orderNumber}`);
      expect(detail.report.status).toBe("GENERATED");
      expect(detail.report.releasedAt).toBeNull();
      expect(detail.versions).toHaveLength(1);
      expect(detail.versions[0]).toMatchObject({
        versionNumber: 1,
        releasedAt: null,
        releaseReason: null,
      });
      expect(detail.versions[0]?.createdBy).toBe(alpha.user.id);

      const pdf = await pdfOf(detail.report.id, detail.versions[0]?.id ?? "");
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(pdf.length).toBeGreaterThan(1024);

      expect(await dataSource.query(`SELECT 1 FROM "files"`)).toEqual([]);
      // What it says is for the PDF and is not on every list that names a version.
      expect(detail.versions[0]).not.toHaveProperty("content");
    });

    it("keeps the older numbering for an order numbered the older way", async () => {
      const order = await verifiedOrder();
      await dataSource.query(`UPDATE "orders" SET "order_number" = $1 WHERE "id" = $2`, [
        "ORD-2026-000006",
        order.id,
      ]);

      const detail = dataOf<ReportDetail>(await generate(order.id));
      expect(detail.report.reportNumber).toMatch(/^REP-\d{4}-\d{6}$/);
    });

    /** Both branches count from one, so their first reports share a number. */
    it("lets two branches each make their first report", async () => {
      const first = await verifiedOrder();

      const north = await dataSource.getRepository(Branch).save({
        tenantId: alpha.tenant.id,
        name: "Alpha North",
        code: "NORTH",
        status: "ACTIVE" as const,
      });
      for (const member of [alpha, verifier]) {
        await dataSource.getRepository(BranchMembership).save({
          tenantId: alpha.tenant.id,
          membershipId: member.membership.id,
          branchId: north.id,
        });
      }
      const [visit] = await dataSource.query<{ patient_id: string }[]>(
        `SELECT "patient_id" FROM "visits" WHERE "id" = $1`,
        [visitId],
      );
      visitId = dataOf<{ id: string }>(
        await request(httpServer(app))
          .post("/api/v1/visits")
          .set(auth(token))
          .send({ patientId: visit?.patient_id, branchId: north.id })
          .expect(201),
      ).id;
      const second = await verifiedOrder();
      expect(second.orderNumber).toBe(first.orderNumber);

      for (const order of [first, second]) {
        const detail = dataOf<ReportDetail>(await generate(order.id));
        expect(detail.report.reportNumber).toBe(`R${order.orderNumber}`);
      }
    });

    /** The phase's first rule, and the reason a report is trustworthy. */
    it("refuses to generate when nothing has been verified", async () => {
      const order = await orderAndReceive([liver.id]);

      // Submitted but not signed off.
      await request(httpServer(app))
        .post(`/api/v1/order-items/${lineFor(order, liver)}/results/submit`)
        .set(auth(token))
        .send({ values: [{ testParameterId: totalProtein.id, value: "7.2" }] })
        .expect(200);

      const refused = await generate(order.id, token, 400);
      expect(errorOf(refused).message).toMatch(/verified/i);
    });

    it("leaves an unverified test off the document", async () => {
      const order = await orderAndReceive([liver.id, glucose.id]);
      await reportAndVerify(lineFor(order, liver), totalProtein.id, "7.2");

      // The glucose is submitted only, so it is not part of what the
      // laboratory has said.
      await request(httpServer(app))
        .post(`/api/v1/order-items/${lineFor(order, glucose)}/results/submit`)
        .set(auth(token))
        .send({ values: [{ testParameterId: glucoseParameter.id, value: "5.1" }] })
        .expect(200);

      const document = dataOf<{ sections: { testName: string }[]; awaiting: string[] }>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/report/preview`)
          .set(auth(token))
          .expect(200),
      );
      // The *preview* shows both, so a verifier can see what is coming.
      expect(document.sections.map((section) => section.testName).sort()).toEqual([
        "Fasting Glucose",
        "Liver Panel",
      ]);
      // Submitted is not signed off, so the document says it is not whole.
      expect(document.awaiting).toEqual(["Fasting Glucose"]);

      // Generating is the narrower question, and it renders without error
      // because the liver panel alone is a report.
      const detail = dataOf<ReportDetail>(await generate(order.id));
      expect(detail.versions).toHaveLength(1);
    });

    it("leaves a line with nothing stated off what is generated, though the preview prints its form", async () => {
      const order = await orderAndReceive([liver.id, glucose.id]);
      await reportAndVerify(lineFor(order, liver), totalProtein.id, "7.2");

      // Nothing at all against the glucose — not a draft, not a submission.
      const preview = dataOf<{ sections: { testName: string; pending: boolean }[] }>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/report/preview`)
          .set(auth(token))
          .expect(200),
      );

      // The preview prints it as the form the result will fill in
      // (`docs/UI_IMPLEMENTATION_PLAN.md` §Y.2).
      expect(preview.sections.map((section) => section.testName).sort()).toEqual([
        "Fasting Glucose",
        "Liver Panel",
      ]);
      expect(
        preview.sections.find((section) => section.testName === "Fasting Glucose")?.pending,
      ).toBe(true);

      // What a patient would hold says nothing about it. This is the half
      // of the rule the preview relaxed, and it is asserted against the
      // document rather than the PDF because the bytes are opaque.
      const generated = await app
        .get(ReportDocumentService)
        .forOrder(systemContext(alpha.tenant.id, [alpha.branch.id]), order.id, {
          watermark: null,
          verifiedOnly: true,
        });

      expect(generated.sections.map((section) => section.testName)).toEqual(["Liver Panel"]);
      expect(generated.sections.every((section) => !section.pending)).toBe(true);
      // Left off the results, and named as still to come.
      expect(generated.awaiting).toEqual(["Fasting Glucose"]);

      await reportAndVerify(lineFor(order, glucose), glucoseParameter.id, "5.1");
      const whole = await app
        .get(ReportDocumentService)
        .forOrder(systemContext(alpha.tenant.id, [alpha.branch.id]), order.id, {
          watermark: null,
          verifiedOnly: true,
        });
      expect(whole.awaiting).toEqual([]);
    });

    it("makes the unreleased version again in place rather than adding one", async () => {
      const order = await verifiedOrder();
      const first = dataOf<ReportDetail>(await generate(order.id));
      await dataSource.query(`UPDATE "patients" SET "first_name" = 'Suresh'`);

      const second = dataOf<ReportDetail>(await generate(order.id));

      // Still one version, still number 1 — nothing outside the laboratory
      // has seen it, so it is a working document.
      expect(second.versions).toHaveLength(1);
      expect(second.versions[0]?.versionNumber).toBe(1);
      expect(second.report.reportNumber).toBe(first.report.reportNumber);
      const [kept] = await dataSource.query<{ name: string }[]>(
        `SELECT "content" #>> '{document,patient,name}' AS "name" FROM "report_versions"`,
      );
      expect(kept?.name).toBe("Suresh Kumar");
    });

    /** Both use the laboratory's one design, and each has its own address on it. */
    it("prints the branch the report is from, not one its maker works in", async () => {
      await dataSource.query(`UPDATE "branches" SET "legal_name" = 'Alpha Main Road'`);
      const north = await dataSource.getRepository(Branch).save({
        tenantId: alpha.tenant.id,
        name: "Alpha North",
        legalName: "Alpha North Road",
        code: "NORTH",
        status: "ACTIVE" as const,
      });
      const chrome = app.get(DocumentChromeService);
      const both = [alpha.branch.id, north.id];
      for (const branches of [both, both.toReversed()]) {
        const context = systemContext(alpha.tenant.id, branches);
        const heads = await Promise.all(
          both.map(async (id) => (await chrome.forBranch(context, id, "REPORT")).header?.name),
        );
        expect(heads).toEqual(["Alpha Main Road", "Alpha North Road"]);
      }
    });

    it("refuses a second report for the same order", async () => {
      const order = await verifiedOrder();
      const first = dataOf<ReportDetail>(await generate(order.id));

      const byOrder = dataOf<ReportDetail>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/report`)
          .set(auth(token))
          .expect(200),
      );
      expect(byOrder.report.id).toBe(first.report.id);
    });

    /**
     * A two-line order, so verifying one line does not complete it — Phase
     * 11.5 completes an order when its last live test line is signed, and
     * `COMPLETED` is terminal, so a completed order cannot be cancelled at
     * all.
     */
    it("refuses to report a cancelled order", async () => {
      const order = await orderAndReceive([liver.id, glucose.id]);
      await reportAndVerify(lineFor(order, liver), totalProtein.id, "7.2");

      await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set(auth(token))
        .send({ reason: "Patient withdrew consent" })
        .expect(200);

      const refused = await generate(order.id, token, 409);
      expect(errorOf(refused).message).toMatch(/cancelled/i);
    });

    it("needs report:generate, which report:read does not grant", async () => {
      const reader = await seedColleague(dataSource, passwords, alpha, "READER", [
        "order:read",
        "report:read",
      ]);
      const readerToken = await login(reader.user.email, reader.password);
      const order = await verifiedOrder();

      const refused = await generate(order.id, readerToken, 403);
      expect(errorOf(refused).code).toBe("FORBIDDEN");
    });

    it("is another laboratory's 404, never its 403", async () => {
      const order = await verifiedOrder();
      const refused = await generate(order.id, betaToken, 404);
      expect(errorOf(refused).code).toBe("NOT_FOUND");
    });
  });

  // ---------------------------------------------------------- attribution

  describe("the verifier's attribution", () => {
    it("prints the configured name, designation and registration", async () => {
      await request(httpServer(app))
        .post(`/api/v1/branches/${alpha.branch.id}/signatories`)
        .set(auth(token))
        .send({
          name: "Dr A Mohanty",
          designation: "Consultant Pathologist",
          registrationNumber: "OMC-5521",
          userId: verifier.user.id,
        })
        .expect(201);

      const order = await verifiedOrder();

      const document = dataOf<{
        sections: {
          verifiedBy: {
            name: string;
            designation: string | null;
            registrationNumber: string | null;
          } | null;
          verifiedAt: string | null;
        }[];
      }>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/report/preview`)
          .set(auth(token))
          .expect(200),
      );

      expect(document.sections[0]?.verifiedBy).toMatchObject({
        name: "Dr A Mohanty",
        designation: "Consultant Pathologist",
        registrationNumber: "OMC-5521",
      });
      expect(document.sections[0]?.verifiedAt).not.toBeNull();
    });

    /**
     * An imperfectly attributed verified result beats an unattributed one:
     * the signature still has to name somebody.
     */
    it("falls back to the user's own name when no signatory links to them", async () => {
      const order = await verifiedOrder();

      const document = dataOf<{ sections: { verifiedBy: { name: string } | null }[] }>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/report/preview`)
          .set(auth(token))
          .expect(200),
      );

      expect(document.sections[0]?.verifiedBy?.name).toBe(verifier.user.name);
    });
  });

  // --------------------------------------------------------------- preview

  describe("the live preview", () => {
    it("names the report an order already carries", async () => {
      const order = await verifiedOrder();

      const before = dataOf<{ report: unknown }>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/report/preview`)
          .set(auth(token))
          .expect(200),
      );
      // Nothing has been generated, so there is no number to print.
      expect(before.report).toBeNull();

      const generated = dataOf<ReportDetail>(await generate(order.id));

      const after = dataOf<{ report: { number: string; version: number } | null }>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/report/preview`)
          .set(auth(token))
          .expect(200),
      );

      // The report screen draws its live document from this endpoint. It
      // answered null whether or not a report existed, so a screen sitting
      // on REP-… printed a page with no report number on it.
      expect(after.report).not.toBeNull();
      expect(after.report?.number).toBe(generated.report.reportNumber);
      // The current version, never a guess at the next one: regenerating
      // reuses it rather than advancing it.
      expect(after.report?.version).toBe(generated.versions[0]?.versionNumber);
    });
  });

  // --------------------------------------------------------------- release

  describe("release", () => {
    it("stamps the report and the version, and releases the results with it", async () => {
      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));

      const released = dataOf<ReportDetail>(await release(generated.report.id));

      expect(released.report.status).toBe("RELEASED");
      expect(released.report.releasedAt).not.toBeNull();
      expect(released.versions[0]?.releasedAt).not.toBeNull();

      // `RESULT_STATUSES` reserved `RELEASED` for this phase; this is the
      // last edge of the result lifecycle to be reached.
      const results = await dataSource.query<{ status: string }[]>(
        `SELECT "status" FROM "results" WHERE "tenant_id" = $1`,
        [alpha.tenant.id],
      );
      expect(results.every((row) => row.status === "RELEASED")).toBe(true);
    });

    it("goes out with a test signed after the report was made", async () => {
      const order = await orderAndReceive([liver.id, glucose.id]);
      await reportAndVerify(lineFor(order, liver), totalProtein.id, "7.2");
      const generated = dataOf<ReportDetail>(await generate(order.id));
      expect(generated.outOfDate).toBe(false);
      expect((await detailOf(generated.report.id)).outOfDate).toBe(false);

      await reportAndVerify(lineFor(order, glucose), glucoseParameter.id, "5.1");
      expect((await detailOf(generated.report.id)).outOfDate).toBe(true);

      const released = dataOf<ReportDetail>(await release(generated.report.id));
      expect(released.outOfDate).toBe(false);
      expect(released.versions.map((version) => version.versionNumber)).toEqual([1]);
      expect(await printedTests()).toEqual(["Fasting Glucose", "Liver Panel"]);
    });

    it("stops when a result is signed while the report is being released", async () => {
      const order = await orderAndReceive([liver.id, glucose.id]);
      await reportAndVerify(lineFor(order, liver), totalProtein.id, "7.2");
      const generated = dataOf<ReportDetail>(await generate(order.id));

      const documents = app.get(ReportDocumentService);
      const assemble = documents.assemble.bind(documents);
      const between = vi.spyOn(documents, "assemble").mockImplementationOnce(async (...asked) => {
        const document = await assemble(...asked);
        await reportAndVerify(lineFor(order, glucose), glucoseParameter.id, "5.1");
        return document;
      });
      await release(generated.report.id, token, 409);
      between.mockRestore();

      // Nothing went out, and nothing says that it did.
      const after = await detailOf(generated.report.id);
      expect(after.report.status).toBe("GENERATED");
      expect(after.versions[0]?.releasedAt).toBeNull();
      const results = await dataSource.query<{ status: string }[]>(
        `SELECT "status" FROM "results"`,
      );
      expect(results.map((row) => row.status)).toEqual(["VERIFIED", "VERIFIED"]);

      await release(generated.report.id);
      expect(await printedTests()).toEqual(["Fasting Glucose", "Liver Panel"]);
    });

    it("refuses a second release", async () => {
      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));
      await release(generated.report.id);

      const refused = await release(generated.report.id, token, 409);
      expect(errorOf(refused).message).toMatch(/already been released/i);
    });

    it("needs report:release, which report:generate does not grant", async () => {
      const clerk = await seedColleague(dataSource, passwords, alpha, "CLERK", [
        "order:read",
        "report:read",
        "report:generate",
      ]);
      const clerkToken = await login(clerk.user.email, clerk.password);

      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));

      const refused = await release(generated.report.id, clerkToken, 403);
      expect(errorOf(refused).code).toBe("FORBIDDEN");
    });

    /**
     * The promise Phase 11.2 made when it built
     * `critical_value_acknowledgements`, kept here.
     */
    it("refuses while a critical value has no clinician recorded as told", async () => {
      const order = await orderAndReceive([liver.id]);
      // 13.0 is past `critical_high` of 12.
      await reportAndVerify(lineFor(order, liver), totalProtein.id, "13.0");

      const generated = dataOf<ReportDetail>(await generate(order.id));

      const refused = await release(generated.report.id, token, 409);
      expect(errorOf(refused).message).toMatch(/Total Protein/);
      expect(errorOf(refused).message).toMatch(/critical value/i);

      // Record the call, and it goes.
      const results = await dataSource.query<{ id: string }[]>(
        `SELECT "id" FROM "results" WHERE "tenant_id" = $1`,
        [alpha.tenant.id],
      );
      await request(httpServer(app))
        .post(`/api/v1/results/${results[0]?.id ?? ""}/acknowledge`)
        .set(auth(token))
        .send({ notifiedPerson: "Dr Sharma", readBack: "Total protein 13.0 g/dL" })
        .expect(200);

      const released = dataOf<ReportDetail>(await release(generated.report.id));
      expect(released.report.status).toBe("RELEASED");
    });
  });

  // ------------------------------------------------- immutability and amendment

  describe("released reports are immutable", () => {
    it("refuses to regenerate a released report", async () => {
      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));
      await release(generated.report.id);

      const refused = await generate(order.id, token, 409);
      expect(errorOf(refused).message).toMatch(/already been released/i);
      expect(errorOf(refused).message).toMatch(/amend/i);
    });

    it("supersedes it with a new version carrying a reason", async () => {
      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));
      await release(generated.report.id);

      const before = await detailOf(generated.report.id);
      const version1 = before.versions[0];

      const amended = dataOf<ReportDetail>(
        await amend(generated.report.id, "Total protein re-run on a fresh aliquot."),
      );

      expect(amended.versions).toHaveLength(2);
      expect(amended.versions[0]).toMatchObject({
        versionNumber: 2,
        releasedAt: null,
        releaseReason: "Total protein re-run on a fresh aliquot.",
      });
      expect(amended.report.currentVersionNumber).toBe(2);
      // The patient holds a document the laboratory has superseded, and the
      // status says exactly that.
      expect(amended.report.status).toBe("AMENDED");
      expect(amended.report.releasedAt).toBeNull();

      // Version 1 is untouched: same release stamp, and no reason of its own.
      const stillVersion1 = amended.versions[1];
      expect(stillVersion1?.versionNumber).toBe(1);
      expect(stillVersion1?.releasedAt).toBe(version1?.releasedAt);
      expect(stillVersion1?.releaseReason).toBeNull();
    });

    /** The completion criterion, measured in the PDF itself. */
    it("renders a released version identically on every later retrieval", async () => {
      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));
      await release(generated.report.id);

      const versionId = generated.versions[0]?.id ?? "";
      const asReleased = await pdfOf(generated.report.id, versionId);

      // Amend the result underneath it, then amend the report.
      await request(httpServer(app))
        .post(`/api/v1/order-items/${lineFor(order, liver)}/results/amend`)
        .set(auth(token))
        .send({
          reason: "Transcription error.",
          values: [{ testParameterId: totalProtein.id, value: "9.4" }],
        })
        .expect(200);
      await request(httpServer(app))
        .post(`/api/v1/order-items/${lineFor(order, liver)}/results/verify`)
        .set(auth(verifierToken))
        .send({})
        .expect(200);
      const amended = dataOf<ReportDetail>(
        await amend(generated.report.id, "Corrected total protein."),
      );

      const laterRetrieval = await pdfOf(generated.report.id, versionId);
      expect(undated(laterRetrieval)).toBe(undated(asReleased));

      const corrected = await pdfOf(generated.report.id, amended.versions[0]?.id ?? "");
      expect(undated(corrected)).not.toBe(undated(asReleased));
    });

    it("reaches nothing already released, whatever is changed afterwards", async () => {
      const send = (method: "post" | "put" | "patch", path: string) =>
        request(httpServer(app))[method](`/api/v1/${path}`).set(auth(token));
      const branch = `branches/${alpha.branch.id}`;
      const picture = (path: string) => send("post", path).attach("file", PNG, "picture.png");

      const { id: signatoryId } = dataOf<{ id: string }>(
        await send("post", `${branch}/signatories`)
          .send({ name: "Dr A Mohanty", userId: verifier.user.id })
          .expect(201),
      );
      const signature = `${branch}/signatories/${signatoryId}/signature`;
      await picture(signature).expect(200);
      await picture(`${branch}/report-identity/letterhead`).expect(200);

      // The reports' own: the design editor's sample has another.
      const html = app.select(ReportsModule).get(ReportHtmlService, { strict: true });
      const drawn = vi.spyOn(html, "render");
      const words = async (report: ReportDetail, version = 0) => {
        await pdfOf(report.report.id, report.versions[version]?.id ?? "");
        return drawn.mock.results.at(-1)?.value as string;
      };

      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));
      await release(generated.report.id);
      const before = await words(generated);
      expect(before).toContain("Ramesh Kumar");
      expect(before).toContain("Dr A Mohanty");
      expect(before).toContain(PNG.toString("base64"));

      await picture(signature).expect(200);
      for (const change of [
        `UPDATE "patients" SET "first_name" = 'Other', "date_of_birth" = '2020-01-01'`,
        `UPDATE "tests" SET "name" = 'Other test', "method" = 'Other method'`,
        `UPDATE "test_parameters" SET "name" = 'Other parameter'`,
        `UPDATE "reference_ranges" SET "low_value" = 1`,
        `UPDATE "results" SET "value_numeric" = 9.9, "unit" = 'other'`,
        `UPDATE "departments" SET "name" = 'Other department'`,
        `UPDATE "report_signatories" SET "name" = 'Other signatory'`,
        `UPDATE "samples" SET "collected_at" = now() - interval '9 days'`,
      ]) {
        await dataSource.query(change);
      }

      expect(await words(generated)).toBe(before);

      const amended = dataOf<ReportDetail>(await amend(generated.report.id, "Everything."));
      const after = await words(amended);
      for (const word of ["Other Kumar", "Other test", "Other signatory"]) {
        expect(after).toContain(word);
        expect(before).not.toContain(word);
      }
      drawn.mockRestore();
    });

    /** What it says is held, and how it looks is the laboratory's of now (§BO). */
    it("is drawn in the template as it is now, whenever it was released", async () => {
      const html = app.select(ReportsModule).get(ReportHtmlService, { strict: true });
      const drawn = vi.spyOn(html, "render");
      const order = await verifiedOrder();
      const { report } = dataOf<ReportDetail>(await generate(order.id));
      const released = dataOf<ReportDetail>(await release(report.id));
      const words = async () => {
        await pdfOf(report.id, released.versions[0]?.id ?? "");
        return drawn.mock.results.at(-1)?.value as string;
      };
      const before = await words();

      // A new look, and a patient whose name was changed as well.
      const put = (path: string, body: object) =>
        request(httpServer(app)).put(`/api/v1/${path}`).set(auth(token)).send(body).expect(200);
      await put("branding", { primaryColor: "#aa0000", phone: "0674 000000" });
      await put(`branches/${alpha.branch.id}/report-identity`, { legalName: "New Name" });
      await dataSource.query(`UPDATE "patients" SET "first_name" = 'Other'`);

      const now = await words();
      for (const word of ["New Name", "#aa0000", "0674 000000"]) {
        expect(now).toContain(word);
        expect(before).not.toContain(word);
      }
      expect(now).toContain("Ramesh Kumar");
      expect(now).not.toContain("Other Kumar");

      // One that a correction replaced is still what it said, in the same new look.
      await amend(report.id, "Re-read.");
      expect(await words()).toBe(now);
      drawn.mockRestore();
    });

    it("is held to by the database, and not by the code alone", async () => {
      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));
      await release(generated.report.id);

      for (const change of [
        `"content" = jsonb_set("content", '{document,patient,name}', '"Somebody"')`,
        `"content" = NULL`,
        `"released_at" = NULL`,
        `"version_number" = 7`,
      ]) {
        await expect(dataSource.query(`UPDATE "report_versions" SET ${change}`)).rejects.toThrow(
          /released report version cannot be changed/,
        );
      }
    });

    it("goes on giving an older report the very PDF it was released as", async () => {
      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));
      const versionId = generated.versions[0]?.id ?? "";

      // As every version was, before versions held what they say.
      const stored = await app
        .get(FilesService)
        .store(systemContext(alpha.tenant.id, [alpha.branch.id]), {
          entityType: "REPORT",
          entityId: generated.report.id,
          mimeType: "application/pdf",
          bytes: Buffer.from("%PDF-1.7 the one the patient has"),
        });
      await dataSource.query(
        `UPDATE "report_versions" SET "content" = NULL, "file_id" = $1, "released_at" = now()`,
        [stored.id],
      );
      await dataSource.query(`UPDATE "reports" SET "status" = 'RELEASED', "released_at" = now()`);

      const pdf = await pdfOf(generated.report.id, versionId);
      expect(pdf.toString()).toBe("%PDF-1.7 the one the patient has");

      const amended = dataOf<ReportDetail>(await amend(generated.report.id, "Re-read."));
      expect(amended.versions.map((version) => version.fileId)).toEqual([null, stored.id]);
      expect((await pdfOf(generated.report.id, versionId)).equals(pdf)).toBe(true);
    });

    it("releases an older one that was still waiting as what the results say now", async () => {
      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));
      const stored = await app
        .get(FilesService)
        .store(systemContext(alpha.tenant.id, [alpha.branch.id]), {
          entityType: "REPORT",
          entityId: generated.report.id,
          mimeType: "application/pdf",
          bytes: Buffer.from("%PDF-1.7 from before"),
        });
      await dataSource.query(`UPDATE "report_versions" SET "content" = NULL, "file_id" = $1`, [
        stored.id,
      ]);

      const released = dataOf<ReportDetail>(await release(generated.report.id));
      expect(released.versions[0]?.fileId).toBeNull();
      expect(await printedTests()).toEqual(["Liver Panel"]);
    });

    it("keeps every prior version retrievable", async () => {
      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));
      await release(generated.report.id);
      const amended = dataOf<ReportDetail>(await amend(generated.report.id, "Re-read."));

      for (const version of amended.versions) {
        const pdf = await pdfOf(generated.report.id, version.id);
        expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      }
    });

    it("refuses an amendment with no reason, and one before release", async () => {
      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));

      const tooSoon = await amend(generated.report.id, "Nope", token, 409);
      expect(errorOf(tooSoon).message).toMatch(/not been released/i);

      await release(generated.report.id);

      const noReason = await amend(generated.report.id, "   ", token, 400);
      expect(errorOf(noReason).code).toBe("VALIDATION_FAILED");
    });

    it("releases the amended version as a further release", async () => {
      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));
      await release(generated.report.id);
      await amend(generated.report.id, "Re-read.");

      const released = dataOf<ReportDetail>(await release(generated.report.id));

      expect(released.report.status).toBe("RELEASED");
      expect(released.versions[0]?.releasedAt).not.toBeNull();
      // And version 1's own release stamp is still its own.
      expect(released.versions[1]?.releasedAt).not.toBeNull();
      expect(released.versions[1]?.releasedAt).not.toBe(released.versions[0]?.releasedAt);
    });
  });

  // ------------------------------------------------------------ the listing

  describe("finding reports", () => {
    it("filters to what is waiting to go out, amended included", async () => {
      const waiting = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(waiting.id));

      const sent = await orderAndReceive([glucose.id]);
      await reportAndVerify(lineFor(sent, glucose), glucoseParameter.id, "5.1");
      const sentReport = dataOf<ReportDetail>(await generate(sent.id));
      await release(sentReport.report.id);

      const list = (
        await request(httpServer(app))
          .get("/api/v1/reports")
          .query({ status: "AWAITING_RELEASE" })
          .set(auth(token))
          .expect(200)
      ).body as Envelope<ReportRow[]>;

      expect(list.data.map((row) => row.id)).toEqual([generated.report.id]);

      // An amendment puts the released one back into the queue.
      await amend(sentReport.report.id, "Re-read.");

      const after = (
        await request(httpServer(app))
          .get("/api/v1/reports")
          .query({ status: "AWAITING_RELEASE" })
          .set(auth(token))
          .expect(200)
      ).body as Envelope<ReportRow[]>;

      expect(after.meta?.total).toBe(2);
    });

    it("shows another laboratory nothing", async () => {
      const order = await verifiedOrder();
      await generate(order.id);

      const list = (
        await request(httpServer(app)).get("/api/v1/reports").set(auth(betaToken)).expect(200)
      ).body as Envelope<ReportRow[]>;

      expect(list.data).toEqual([]);
    });

    it("refuses a version reached through the wrong report", async () => {
      const first = await verifiedOrder();
      const firstReport = dataOf<ReportDetail>(await generate(first.id));

      const second = await orderAndReceive([glucose.id]);
      await reportAndVerify(lineFor(second, glucose), glucoseParameter.id, "5.1");
      const secondReport = dataOf<ReportDetail>(await generate(second.id));

      const refused = await request(httpServer(app))
        .get(
          `/api/v1/reports/${firstReport.report.id}/versions/${secondReport.versions[0]?.id ?? ""}/pdf`,
        )
        .set(auth(token))
        .expect(404);

      expect(errorOf(refused).code).toBe("NOT_FOUND");
    });
  });

  // ------------------------------------------------------------- dashboard

  describe("the dashboard tile", () => {
    it("counts what the report list shows as awaiting release", async () => {
      const order = await verifiedOrder();
      const generated = dataOf<ReportDetail>(await generate(order.id));

      const dashboard = dataOf<Dashboard>(
        await request(httpServer(app)).get("/api/v1/dashboard").set(auth(token)).expect(200),
      );

      expect(dashboard.reports?.awaitingRelease).toBe(1);
      expect(dashboard.reports?.oldestAwaiting[0]?.id).toBe(generated.report.id);

      await release(generated.report.id);

      const after = dataOf<Dashboard>(
        await request(httpServer(app)).get("/api/v1/dashboard").set(auth(token)).expect(200),
      );
      expect(after.reports?.awaitingRelease).toBe(0);
    });

    /** Absent, not zero, for a caller who cannot open the screen behind it. */
    it("is absent for a caller who cannot read reports", async () => {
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

      expect(dashboard.reports).toBeUndefined();
    });
  });
});
