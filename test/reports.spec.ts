// Imported first, and deliberately: it puts values into `process.env` that
// the application reads while it is being imported, so anything below this
// point is already too late. See `environment.ts`.
import { CHROMIUM, STORAGE_ROOT } from "./environment.js";

import { rm } from "node:fs/promises";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { FilesService } from "../src/files/files.service.js";
import { DatabaseStorage } from "../src/files/storage/database.storage.js";
import { LocalDiskStorage } from "../src/files/storage/local-disk.storage.js";
import { systemContext } from "../src/tenant/types/tenant-context.js";
import { ReportHtmlService } from "../src/reports/report-html.service.js";
import { ReferenceRange } from "../src/master-data/entities/reference-range.entity.js";
import { Antibiotic } from "../src/master-data/entities/antibiotic.entity.js";
import { NarrativeTemplate } from "../src/master-data/entities/narrative-template.entity.js";
import { Organism } from "../src/master-data/entities/organism.entity.js";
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
import type { TenantFixture, TokenResponse } from "./fixtures.js";

interface Signatory {
  id: string;
  name: string;
  designation: string | null;
  registrationNumber: string | null;
  userId: string | null;
  signatureFileId: string | null;
  status: string;
}

interface ReportIdentity {
  branchId: string;
  branchName: string;
  legalName: string | null;
  accreditationNumber: string | null;
  address: string | null;
  reportFooter: string | null;
  letterheadFileId: string | null;
  signatories: Signatory[];
}

interface DocumentSection {
  kind: string;
  testName: string;
  verified: boolean;
  pending: boolean;
  departmentName: string | null;
  specimen: { barcode: string | null } | null;
  rows?: {
    parameter: string;
    value: string;
    unit: string | null;
    referenceRange: string | null;
    flag: string | null;
  }[];
  culture?: {
    result: string | null;
    isolates: {
      organism: string;
      susceptibilities: { antibiotic: string; interpretation: string }[];
    }[];
  };
  narrative?: { impression: string | null; microscopy: string | null };
}

interface ReportDocumentView {
  branch: {
    name: string;
    accreditationNumber: string | null;
    letterhead: string | null;
    footer: string | null;
  };
  patient: { name: string; code: string; age: string; gender: string };
  order: { number: string; referringDoctor: string | null };
  sections: DocumentSection[];
  signatories: { name: string; designation: string | null; signature: string | null }[];
  watermark: string | null;
}

interface OrderRow {
  id: string;
  items: { id: string; testId: string | null }[];
}

interface SampleRow {
  id: string;
}

/**
 * A one-pixel PNG.
 *
 * Real image bytes rather than a text file with a `.png` name, so the
 * upload path is exercised as a browser would exercise it and the stored
 * checksum is a checksum of something.
 */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * Phase 12.1 — files, branch report identity and rendering
 * (docs/PHASES.md §18).
 *
 * The slice stores nothing releasable, so these tests are about the three
 * things it does deliver:
 *
 * - **A file is stored, checksummed and tenant-scoped.** The storage key is
 *   built by the server and the path is not the security boundary — the row
 *   is — so another laboratory's file id has to be a 404 like any other
 *   record.
 * - **A branch can say who it is on a document**, with signatories that are
 *   retired rather than deleted, because Phase 12.2 resolves a released
 *   report's attribution through them.
 * - **Three layouts render.** The document model and the HTML are pure and
 *   are tested as such; the PDF is one end-to-end check that a real browser
 *   turns that HTML into a real PDF.
 */
describe("reports — files, identity and rendering", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let html: ReportHtmlService;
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
    html = moduleRef.get(ReportHtmlService);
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
  let tissue: SampleType;
  let liver: LabTest;
  let culture: LabTest;
  let biopsy: LabTest;
  let totalProtein: TestParameter;
  let ecoli: Organism;
  let gentamicin: Antibiotic;
  let visitId: string;

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    token = await login(alpha.user.email, alpha.password);
    betaToken = await login(beta.user.email, beta.password);

    const sampleTypes = dataSource.getRepository(SampleType);
    serum = await sampleTypes.save({
      tenantId: alpha.tenant.id,
      name: "Serum",
      code: "SER",
      status: "ACTIVE" as const,
    });
    tissue = await sampleTypes.save({
      tenantId: alpha.tenant.id,
      name: "Tissue",
      code: "TIS",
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
    culture = await tests.save({
      tenantId: alpha.tenant.id,
      departmentId: alpha.department.id,
      name: "Urine Culture",
      code: "UCUL",
      price: "350.00",
      sampleTypeId: serum.id,
      resultType: "MICROBIOLOGY" as const,
      status: "ACTIVE" as const,
      version: 1,
    });
    biopsy = await tests.save({
      tenantId: alpha.tenant.id,
      departmentId: alpha.department.id,
      name: "Gastric Biopsy",
      code: "HPE",
      price: "1200.00",
      sampleTypeId: tissue.id,
      resultType: "NARRATIVE" as const,
      status: "ACTIVE" as const,
      version: 1,
    });

    totalProtein = await dataSource.getRepository(TestParameter).save({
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

    await dataSource.getRepository(ReferenceRange).save({
      tenantId: alpha.tenant.id,
      testParameterId: totalProtein.id,
      gender: "ANY" as const,
      ageMin: null,
      ageMax: null,
      ageUnit: "YEAR" as const,
      lowValue: "6.0000",
      highValue: "8.3000",
      criticalLow: null,
      criticalHigh: null,
      effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
      effectiveTo: null,
      version: 1,
    });

    ecoli = await dataSource.getRepository(Organism).save({
      tenantId: alpha.tenant.id,
      name: "Escherichia coli",
      code: "ECOLI",
      gramStain: "NEGATIVE" as const,
      status: "ACTIVE" as const,
    });
    gentamicin = await dataSource.getRepository(Antibiotic).save({
      tenantId: alpha.tenant.id,
      name: "Gentamicin",
      code: "GEN",
      antibioticClass: "Aminoglycoside",
      displayOrder: 1,
      status: "ACTIVE" as const,
    });
    await dataSource.getRepository(NarrativeTemplate).save({
      tenantId: alpha.tenant.id,
      sampleTypeId: tissue.id,
      name: "Gastric biopsy",
      code: "GASTRIC",
      grossDescription: null,
      microscopy: null,
      impression: null,
      note: null,
      status: "ACTIVE" as const,
    });

    const patientId = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({
          firstName: "Ramesh",
          lastName: "Kumar",
          gender: "MALE",
          dateOfBirth: "1980-05-04",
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

  const identityOf = async (t: string = token, branchId: string = alpha.branch.id) =>
    dataOf<ReportIdentity>(
      await request(httpServer(app))
        .get(`/api/v1/branches/${branchId}/report-identity`)
        .set(auth(t))
        .expect(200),
    );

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

  const documentFor = async (orderId: string, t: string = token) =>
    dataOf<ReportDocumentView>(
      await request(httpServer(app))
        .get(`/api/v1/orders/${orderId}/report/preview`)
        .set(auth(t))
        .expect(200),
    );

  // --------------------------------------------------------------- files

  describe("the file store", () => {
    it("stores a letterhead, checksums it, and serves it back byte for byte", async () => {
      const saved = dataOf<ReportIdentity>(
        await request(httpServer(app))
          .post(`/api/v1/branches/${alpha.branch.id}/report-identity/letterhead`)
          .set(auth(token))
          .attach("file", PNG, { filename: "letterhead.png", contentType: "image/png" })
          .expect(200),
      );

      expect(saved.letterheadFileId).not.toBeNull();

      const [row] = await dataSource.query<
        { tenant_id: string; storage_key: string; checksum: string; size: string }[]
      >(`SELECT "tenant_id", "storage_key", "checksum", "size" FROM "files" WHERE "id" = $1`, [
        saved.letterheadFileId,
      ]);

      expect(row?.tenant_id).toBe(alpha.tenant.id);
      // Built by the server from ids it minted. The tenant segment is for a
      // human reading a bucket listing, not a security boundary.
      expect(row?.storage_key).toMatch(
        new RegExp(`^tenant/${alpha.tenant.id}/branch_letterhead/${alpha.branch.id}/`),
      );
      expect(row?.size).toBe(String(PNG.length));

      const served = await request(httpServer(app))
        .get(`/api/v1/branches/${alpha.branch.id}/report-identity/letterhead`)
        .set(auth(token))
        .expect(200);

      expect(served.headers["content-type"]).toContain("image/png");
      expect(Buffer.from(served.body as Buffer).equals(PNG)).toBe(true);
    });

    /** A report already made is drawn again with the letterhead it was made with. */
    it("replaces a letterhead and keeps the old one", async () => {
      const first = dataOf<ReportIdentity>(
        await request(httpServer(app))
          .post(`/api/v1/branches/${alpha.branch.id}/report-identity/letterhead`)
          .set(auth(token))
          .attach("file", PNG, { filename: "one.png", contentType: "image/png" })
          .expect(200),
      );

      const second = dataOf<ReportIdentity>(
        await request(httpServer(app))
          .post(`/api/v1/branches/${alpha.branch.id}/report-identity/letterhead`)
          .set(auth(token))
          .attach("file", PNG, { filename: "two.png", contentType: "image/png" })
          .expect(200),
      );

      expect(second.letterheadFileId).not.toBe(first.letterheadFileId);

      const rows = await dataSource.query<{ id: string }[]>(
        `SELECT "id" FROM "files" JOIN "file_contents" USING ("storage_key")
          ORDER BY "files"."created_at"`,
      );
      expect(rows.map((row) => row.id)).toEqual([first.letterheadFileId, second.letterheadFileId]);
    });

    it("reads a file from wherever it was put, whatever the setting says now", async () => {
      const files = app.get(FilesService);
      const context = systemContext(alpha.tenant.id, [alpha.branch.id]);
      const stored = await files.store(context, {
        entityType: "BRANCH_LETTERHEAD",
        entityId: alpha.branch.id,
        mimeType: "image/png",
        bytes: PNG,
      });
      expect(stored.storageProvider).toBe("DATABASE");

      await app.get(LocalDiskStorage).put(stored.storageKey, Buffer.from("on the disk"));
      expect((await files.read(context, stored.id)).bytes.equals(PNG)).toBe(true);
      await dataSource.query(`UPDATE "files" SET "storage_provider" = 'LOCAL_DISK'`);
      expect((await files.read(context, stored.id)).bytes.toString()).toBe("on the disk");
    });

    it("keeps nothing that does not name its laboratory", async () => {
      const store = app.get(DatabaseStorage);
      for (const key of ["picture.png", "tenant/", "../tenant/x", `tenant/${alpha.tenant.id}`]) {
        await expect(store.put(key, PNG)).rejects.toThrow(/name its laboratory/);
      }
      for (const folder of ["tenant", "", `tenant/${alpha.tenant.id}/report`]) {
        await expect(store.removeAll(folder)).rejects.toThrow(/name its laboratory/);
      }

      const [mine, theirs] = [alpha, beta].map(({ tenant }) => `tenant/${tenant.id}/a/b.png`);
      await store.put(mine ?? "", PNG);
      await store.put(theirs ?? "", PNG);
      await store.removeAll(`tenant/${alpha.tenant.id}`);
      await expect(store.get(mine ?? "")).rejects.toThrow();
      expect((await store.get(theirs ?? "")).equals(PNG)).toBe(true);
    });

    /** SVG is a document that can carry script, and it would be inlined. */
    it("refuses anything that is not an embeddable image", async () => {
      const refused = await request(httpServer(app))
        .post(`/api/v1/branches/${alpha.branch.id}/report-identity/letterhead`)
        .set(auth(token))
        .attach("file", Buffer.from("<svg/>"), {
          filename: "logo.svg",
          contentType: "image/svg+xml",
        })
        .expect(400);

      expect(errorOf(refused).message).toMatch(/PNG, JPEG or WebP/i);
    });

    it("is another laboratory's 404, never its 403", async () => {
      const refused = await request(httpServer(app))
        .get(`/api/v1/branches/${alpha.branch.id}/report-identity`)
        .set(auth(betaToken))
        .expect(404);

      expect(errorOf(refused).code).toBe("NOT_FOUND");
    });

    it("needs branch:manage to change and branch:read to look", async () => {
      const reader = await seedColleague(dataSource, passwords, alpha, "READER", ["branch:read"]);
      const readerToken = await login(reader.user.email, reader.password);

      await request(httpServer(app))
        .get(`/api/v1/branches/${alpha.branch.id}/report-identity`)
        .set(auth(readerToken))
        .expect(200);

      const refused = await request(httpServer(app))
        .put(`/api/v1/branches/${alpha.branch.id}/report-identity`)
        .set(auth(readerToken))
        .send({ legalName: "Nope" })
        .expect(403);

      expect(errorOf(refused).code).toBe("FORBIDDEN");
    });
  });

  // ---------------------------------------------------- report identity

  describe("a branch's report identity", () => {
    it("keeps the legal name apart from what staff call the place", async () => {
      const saved = dataOf<ReportIdentity>(
        await request(httpServer(app))
          .put(`/api/v1/branches/${alpha.branch.id}/report-identity`)
          .set(auth(token))
          .send({
            legalName: "Sunrise Diagnostics Private Limited",
            accreditationNumber: "NABL MC-1234",
            address: "12 Station Road\nBhubaneswar 751001",
            reportFooter: "Not for medico-legal purposes.",
          })
          .expect(200),
      );

      expect(saved.legalName).toBe("Sunrise Diagnostics Private Limited");
      expect(saved.branchName).toBe("ALPHA Main");
      expect(saved.accreditationNumber).toBe("NABL MC-1234");
    });

    it("leaves out what a request did not name", async () => {
      await request(httpServer(app))
        .put(`/api/v1/branches/${alpha.branch.id}/report-identity`)
        .set(auth(token))
        .send({ legalName: "Sunrise Diagnostics", accreditationNumber: "NABL MC-1234" })
        .expect(200);

      // A screen that edits only the footer must not blank the
      // accreditation number it never showed.
      const saved = dataOf<ReportIdentity>(
        await request(httpServer(app))
          .put(`/api/v1/branches/${alpha.branch.id}/report-identity`)
          .set(auth(token))
          .send({ reportFooter: "Results relate only to the specimen tested." })
          .expect(200),
      );

      expect(saved.accreditationNumber).toBe("NABL MC-1234");
      expect(saved.reportFooter).toBe("Results relate only to the specimen tested.");
    });

    it("retires a signatory rather than deleting one", async () => {
      const signatory = dataOf<Signatory>(
        await request(httpServer(app))
          .post(`/api/v1/branches/${alpha.branch.id}/signatories`)
          .set(auth(token))
          .send({
            name: "Dr A Mohanty",
            designation: "Consultant Pathologist",
            registrationNumber: "OMC-5521",
          })
          .expect(201),
      );

      const retired = dataOf<Signatory>(
        await request(httpServer(app))
          .delete(`/api/v1/branches/${alpha.branch.id}/signatories/${signatory.id}`)
          .set(auth(token))
          .expect(200),
      );

      expect(retired.status).toBe("INACTIVE");

      // Still there: a released report names the person who signed it.
      const identity = await identityOf();
      expect(identity.signatories.map((row) => row.id)).toEqual([signatory.id]);
    });

    it("names one signatory per user, so an attribution has one answer", async () => {
      const colleague = await seedColleague(dataSource, passwords, alpha, "SIGNER");

      await request(httpServer(app))
        .post(`/api/v1/branches/${alpha.branch.id}/signatories`)
        .set(auth(token))
        .send({ name: "Dr A Mohanty", userId: colleague.user.id })
        .expect(201);

      const refused = await request(httpServer(app))
        .post(`/api/v1/branches/${alpha.branch.id}/signatories`)
        .set(auth(token))
        .send({ name: "A Mohanty (again)", userId: colleague.user.id })
        .expect(409);

      expect(errorOf(refused).message).toMatch(/already a signatory/i);
    });

    it("refuses a signatory linked to another laboratory's user", async () => {
      const refused = await request(httpServer(app))
        .post(`/api/v1/branches/${alpha.branch.id}/signatories`)
        .set(auth(token))
        .send({ name: "Outsider", userId: beta.user.id })
        .expect(400);

      expect(errorOf(refused).message).toMatch(/not a member of this laboratory/i);
    });

    it("stores a signature image against a signatory", async () => {
      const signatory = dataOf<Signatory>(
        await request(httpServer(app))
          .post(`/api/v1/branches/${alpha.branch.id}/signatories`)
          .set(auth(token))
          .send({ name: "Dr A Mohanty" })
          .expect(201),
      );

      const signed = dataOf<Signatory>(
        await request(httpServer(app))
          .post(`/api/v1/branches/${alpha.branch.id}/signatories/${signatory.id}/signature`)
          .set(auth(token))
          .attach("file", PNG, { filename: "sig.png", contentType: "image/png" })
          .expect(200),
      );

      expect(signed.signatureFileId).not.toBeNull();

      const served = await request(httpServer(app))
        .get(`/api/v1/branches/${alpha.branch.id}/signatories/${signatory.id}/signature`)
        .set(auth(token))
        .expect(200);

      expect(Buffer.from(served.body as Buffer).equals(PNG)).toBe(true);
    });
  });

  // ------------------------------------------------------ the document

  describe("the report document", () => {
    it("assembles the letterhead, the patient and the signatures", async () => {
      await request(httpServer(app))
        .put(`/api/v1/branches/${alpha.branch.id}/report-identity`)
        .set(auth(token))
        .send({ legalName: "Sunrise Diagnostics", accreditationNumber: "NABL MC-1234" })
        .expect(200);
      await request(httpServer(app))
        .post(`/api/v1/branches/${alpha.branch.id}/report-identity/letterhead`)
        .set(auth(token))
        .attach("file", PNG, { filename: "l.png", contentType: "image/png" })
        .expect(200);
      await request(httpServer(app))
        .post(`/api/v1/branches/${alpha.branch.id}/signatories`)
        .set(auth(token))
        .send({ name: "Dr A Mohanty", designation: "Consultant Pathologist" })
        .expect(201);

      const order = await orderAndReceive([liver.id]);
      const document = await documentFor(order.id);

      expect(document.branch.name).toBe("Sunrise Diagnostics");
      expect(document.branch.accreditationNumber).toBe("NABL MC-1234");
      // Inlined, so a rendering depends on no URL still resolving.
      expect(document.branch.letterhead).toMatch(/^data:image\/png;base64,/);
      expect(document.patient.name).toBe("Ramesh Kumar");
      expect(document.patient.age).toMatch(/^\d+ y$/);
      expect(document.signatories[0]?.name).toBe("Dr A Mohanty");
      // 12.1 produces nothing releasable, and says so on every page.
      expect(document.watermark).toBe("PREVIEW");
    });

    it("prints a stated result, and a line with nothing on it as a pending form", async () => {
      const order = await orderAndReceive([liver.id, culture.id]);

      await request(httpServer(app))
        .post(`/api/v1/order-items/${lineFor(order, liver)}/results/submit`)
        .set(auth(token))
        .send({ values: [{ testParameterId: totalProtein.id, value: "9.1" }] })
        .expect(200);

      const document = await documentFor(order.id);

      // Both: a preview is read by somebody watching work in progress, so
      // it shows what is coming as well as what has arrived
      // (`docs/UI_IMPLEMENTATION_PLAN.md` §Y.2). The culture is marked
      // pending rather than printed as a finding of "nothing", and
      // `report-lifecycle.spec.ts` holds the other half of this: a
      // *generated* report leaves the line off entirely.
      expect(document.sections.map((section) => section.testName)).toEqual([
        "Liver Panel",
        "Urine Culture",
      ]);

      const section = document.sections[0];
      expect(section?.kind).toBe("QUANTITATIVE");
      expect(section?.pending).toBe(false);
      expect(section?.verified).toBe(false);
      expect(section?.specimen?.barcode).toMatch(/^S-/);
      expect(section?.rows?.[0]).toMatchObject({
        parameter: "Total Protein",
        value: "9.1000",
        unit: "g/dL",
        referenceRange: "6 – 8.3",
        flag: "HIGH",
      });

      const waiting = document.sections[1];
      expect(waiting?.pending).toBe(true);
      expect(waiting?.verified).toBe(false);
      expect(waiting?.culture?.result).toBeNull();
      expect(waiting?.culture?.isolates).toEqual([]);
    });

    it("gives a pending quantitative line its parameters, units and ranges", async () => {
      const order = await orderAndReceive([liver.id]);

      const document = await documentFor(order.id);
      const section = document.sections[0];

      // The form the result will fill in: every parameter the test
      // defines, with the range that will interpret it and no value. A
      // blank row with no range would be a table of nothing.
      expect(section?.pending).toBe(true);
      expect(section?.rows?.length).toBeGreaterThan(0);
      expect(section?.rows?.[0]).toMatchObject({
        parameter: "Total Protein",
        value: "",
        unit: "g/dL",
        referenceRange: "6 – 8.3",
        flag: null,
      });
    });

    it("names the department each test belongs to", async () => {
      const order = await orderAndReceive([liver.id]);

      const document = await documentFor(order.id);

      // The band the renderer groups under. Resolved, not null — it was
      // hard-coded null until §Y.
      expect(document.sections[0]?.departmentName).not.toBeNull();
    });

    it("assembles a susceptibility grid and a narrative", async () => {
      const order = await orderAndReceive([culture.id, biopsy.id]);

      await request(httpServer(app))
        .post(`/api/v1/order-items/${lineFor(order, culture)}/micro-result/submit`)
        .set(auth(token))
        .send({
          cultureResult: "GROWTH",
          colonyCount: "10^5 CFU/mL",
          isolates: [
            {
              organismId: ecoli.id,
              susceptibilities: [
                { antibioticId: gentamicin.id, interpretation: "SUSCEPTIBLE", mic: "≤0.5" },
              ],
            },
          ],
        })
        .expect(200);

      await request(httpServer(app))
        .post(`/api/v1/order-items/${lineFor(order, biopsy)}/narrative-result/submit`)
        .set(auth(token))
        .send({
          microscopy: "Sections show gastric mucosa.\n\nNo dysplasia.",
          impression: "Chronic gastritis.",
        })
        .expect(200);

      const document = await documentFor(order.id);
      const micro = document.sections.find((section) => section.kind === "MICROBIOLOGY");
      const narrative = document.sections.find((section) => section.kind === "NARRATIVE");

      expect(micro?.culture?.result).toBe("GROWTH");
      expect(micro?.culture?.isolates[0]?.organism).toBe("Escherichia coli");
      expect(micro?.culture?.isolates[0]?.susceptibilities[0]).toMatchObject({
        antibiotic: "Gentamicin",
        interpretation: "SUSCEPTIBLE",
      });
      expect(narrative?.narrative?.impression).toBe("Chronic gastritis.");
    });

    it("is another laboratory's 404", async () => {
      const order = await orderAndReceive([liver.id]);

      const refused = await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}/report/preview`)
        .set(auth(betaToken))
        .expect(404);

      expect(errorOf(refused).code).toBe("NOT_FOUND");
    });

    it("needs report:read", async () => {
      const clerk = await seedColleague(dataSource, passwords, alpha, "CLERK", ["order:read"]);
      const clerkToken = await login(clerk.user.email, clerk.password);
      const order = await orderAndReceive([liver.id]);

      const refused = await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}/report/preview`)
        .set(auth(clerkToken))
        .expect(403);

      expect(errorOf(refused).code).toBe("FORBIDDEN");
    });
  });

  // ----------------------------------------------------------- the HTML

  describe("the three layouts", () => {
    const base = {
      branch: {
        name: "Sunrise Diagnostics",
        address: "12 Station Road",
        phone: null,
        email: null,
        accreditationNumber: "NABL MC-1234",
        letterhead: null,
        footer: null,
      },
      patient: {
        name: "Ramesh Kumar",
        code: "P-2026-000001",
        gender: "MALE",
        age: "45 y",
        ageIsEstimated: false,
      },
      order: {
        number: "ORD-2026-000001",
        placedAt: new Date("2026-09-25T06:00:00.000Z"),
        priority: "ROUTINE",
        referringDoctor: null,
      },
      report: null,
      timeline: {
        registeredAt: new Date("2026-09-25T06:00:00.000Z"),
        collectedAt: null,
        receivedAt: null,
        reportedAt: null,
      },
      signatories: [],
      generatedAt: new Date("2026-09-25T07:00:00.000Z"),
      watermark: null,
      awaiting: [],
    };

    const section = {
      testCode: "X",
      method: null,
      departmentName: null,
      specimen: null,
      verified: true,
      verifiedBy: null,
      verifiedAt: null,
      pending: false,
    };

    it("prints its times in India time, whatever the server's own zone", () => {
      const output = html.render({
        ...base,
        timeline: { ...base.timeline, registeredAt: new Date("2026-12-19T20:00:00.000Z") },
        sections: [],
      });
      // 01:30 the next morning: the hour and the date both move.
      expect(output).toContain("20/12/2026 01:30");
    });

    it("renders a quantitative table with its reference range and flag", () => {
      const output = html.render({
        ...base,
        sections: [
          {
            ...section,
            testName: "Liver Panel",
            kind: "QUANTITATIVE",
            rows: [
              {
                parameter: "Total Protein",
                value: "9.1000",
                unit: "g/dL",
                referenceRange: "6 – 8.3",
                flag: "HIGH",
              },
            ],
          },
        ],
      });

      expect(output).toContain("Total Protein");
      // Trailing zeros dropped as string work, never through a double.
      expect(output).toContain("9.1");
      expect(output).toContain("6 – 8.3");
      // Abnormal is bold *and* labelled: a photocopy has no colour.
      expect(output).toContain("abnormal");
      expect(output).toContain("High");
    });

    it("renders a susceptibility grid with the letter and the word", () => {
      const output = html.render({
        ...base,
        sections: [
          {
            ...section,
            testName: "Urine Culture",
            kind: "MICROBIOLOGY",
            culture: {
              result: "GROWTH",
              colonyCount: "10^5 CFU/mL",
              note: null,
              isolates: [
                {
                  organism: "Escherichia coli",
                  colonyCount: null,
                  note: null,
                  susceptibilities: [
                    { antibiotic: "Gentamicin", interpretation: "SUSCEPTIBLE", mic: "≤0.5" },
                  ],
                },
              ],
            },
          },
        ],
      });

      expect(output).toContain("<em>Escherichia coli</em>");
      expect(output).toContain("Gentamicin");
      expect(output).toContain("<strong>S</strong> — Susceptible");
      expect(output).toContain("≤0.5");
    });

    it("renders a narrative, keeping the paragraph breaks somebody typed", () => {
      const output = html.render({
        ...base,
        sections: [
          {
            ...section,
            testName: "Gastric Biopsy",
            kind: "NARRATIVE",
            narrative: {
              grossDescription: null,
              microscopy: "First paragraph.\n\nSecond paragraph.",
              impression: "Chronic gastritis.",
              note: null,
            },
          },
        ],
      });

      expect(output).toContain("<p>First paragraph.</p><p>Second paragraph.</p>");
      expect(output).toContain("Chronic gastritis.");
      // A section nobody wrote is left out rather than printed empty.
      expect(output).not.toContain("Gross description");
    });

    /**
     * The output is fed to a real browser, and a patient's name is text
     * somebody typed.
     */
    it("escapes every value it interpolates", () => {
      const output = html.render({
        ...base,
        patient: { ...base.patient, name: `<script>alert("x")</script>` },
        sections: [
          {
            ...section,
            testName: "Gastric Biopsy",
            kind: "NARRATIVE",
            narrative: {
              grossDescription: null,
              microscopy: null,
              impression: `<img src=x onerror="alert(1)">`,
              note: null,
            },
          },
        ],
      });

      expect(output).not.toContain("<script>");
      expect(output).not.toContain("<img src=x");
      expect(output).toContain("&lt;script&gt;");
      expect(output).toContain("&lt;img src=x");
    });
  });

  // ------------------------------------------------------------ the PDF

  describe("rendering to PDF", () => {
    it.skipIf(CHROMIUM === null)(
      "turns the document into a real PDF",
      async () => {
        const order = await orderAndReceive([liver.id]);

        await request(httpServer(app))
          .post(`/api/v1/order-items/${lineFor(order, liver)}/results/submit`)
          .set(auth(token))
          .send({ values: [{ testParameterId: totalProtein.id, value: "7.2" }] })
          .expect(200);

        const response = await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/report/preview.pdf`)
          .set(auth(token))
          .expect(200);

        expect(response.headers["content-type"]).toContain("application/pdf");
        const pdf = Buffer.from(response.body as Buffer);
        expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
        // A one-page A4 report with a table is comfortably over a kilobyte;
        // anything smaller is an empty document that rendered nothing.
        expect(pdf.length).toBeGreaterThan(1024);
      },
      60_000,
    );
  });
});
