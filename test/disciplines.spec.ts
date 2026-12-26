import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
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
import type { ColleagueFixture, TenantFixture, TokenResponse } from "./fixtures.js";

interface MicroResultRow {
  id: string;
  cultureResult: string | null;
  colonyCount: string | null;
  note: string | null;
  status: string;
  version: number;
  enteredBy: string | null;
  verifiedBy: string | null;
  isolates: {
    id: string;
    organismId: string;
    organismName: string;
    colonyCount: string | null;
    susceptibilities: {
      antibioticId: string;
      antibioticName: string;
      interpretation: string;
      mic: string | null;
    }[];
  }[];
}

interface MicroVersionRow {
  versionNumber: number;
  cultureResult: string | null;
  status: string;
  reason: string | null;
  isolates: {
    organismName: string;
    susceptibilities: { antibioticName: string; interpretation: string; mic: string | null }[];
  }[];
}

interface MicroSheet {
  orderItem: { id: string };
  enterable: boolean;
  blockedReason: string | null;
  revision: string;
  result: MicroResultRow | null;
  organisms: { id: string; name: string }[];
  antibiotics: { id: string; name: string }[];
  versions: MicroVersionRow[];
}

interface NarrativeResultRow {
  id: string;
  grossDescription: string | null;
  microscopy: string | null;
  impression: string | null;
  note: string | null;
  status: string;
  version: number;
  verifiedBy: string | null;
}

interface NarrativeSheet {
  revision: string;
  enterable: boolean;
  result: NarrativeResultRow | null;
  templates: { id: string; name: string }[];
  versions: {
    versionNumber: number;
    impression: string | null;
    status: string;
    reason: string | null;
  }[];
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
  stage: string;
  test: { name: string; resultType: string } | null;
}

interface Envelope<T> {
  data: T;
  meta?: { total: number };
}

interface Dashboard {
  results?: { awaitingVerification: number };
  samples?: { awaitingResults?: number };
}

/**
 * Phases 11.3 and 11.4 — microbiology and narrative results
 * (docs/PHASES.md §17).
 *
 * §17's claim is "one lifecycle, three result shapes", and these tests are
 * mostly about whether that is true rather than aspirational. Two things
 * get the most attention:
 *
 * - **The shapes really are different.** A susceptibility grid is two
 *   levels of children with a sparse crossing, and a narrative is four
 *   sections of prose. Neither is expressible as a `test_parameters` row,
 *   and the phase says not to try.
 * - **The lifecycle really is one.** Verification, the different-person
 *   rule, rejection with a reason and amendment as a new version behave
 *   identically in all three disciplines, because they are one service —
 *   and the worklist, the dashboard and order completion count all three
 *   alike, because they ask one view.
 */
describe("microbiology and narrative results", () => {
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

  let urine: SampleType;
  let tissue: SampleType;
  let culture: LabTest;
  let biopsy: LabTest;
  let glucose: LabTest;
  let ecoli: Organism;
  let klebsiella: Organism;
  let amoxicillin: Antibiotic;
  let gentamicin: Antibiotic;
  let template: NarrativeTemplate;
  let visitId: string;

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    verifier = await seedColleague(dataSource, passwords, alpha, "VERIFIER");

    token = await login(alpha.user.email, alpha.password);
    verifierToken = await login(verifier.user.email, verifier.password);
    betaToken = await login(beta.user.email, beta.password);

    const sampleTypes = dataSource.getRepository(SampleType);
    urine = await sampleTypes.save({
      tenantId: alpha.tenant.id,
      name: "Urine",
      code: "URN",
      status: "ACTIVE" as const,
    });
    tissue = await sampleTypes.save({
      tenantId: alpha.tenant.id,
      name: "Tissue",
      code: "TIS",
      status: "ACTIVE" as const,
    });

    const tests = dataSource.getRepository(LabTest);
    culture = await tests.save({
      tenantId: alpha.tenant.id,
      departmentId: alpha.department.id,
      name: "Urine Culture",
      code: "UCUL",
      price: "350.00",
      sampleTypeId: urine.id,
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
    glucose = await tests.save({
      tenantId: alpha.tenant.id,
      departmentId: alpha.department.id,
      name: "Fasting Glucose",
      code: "GLU",
      price: "120.00",
      sampleTypeId: urine.id,
      resultType: "QUANTITATIVE" as const,
      status: "ACTIVE" as const,
      version: 1,
    });

    await dataSource.getRepository(TestParameter).save({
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

    const organisms = dataSource.getRepository(Organism);
    ecoli = await organisms.save({
      tenantId: alpha.tenant.id,
      name: "Escherichia coli",
      code: "ECOLI",
      gramStain: "NEGATIVE" as const,
      status: "ACTIVE" as const,
    });
    klebsiella = await organisms.save({
      tenantId: alpha.tenant.id,
      name: "Klebsiella pneumoniae",
      code: "KPNE",
      gramStain: "NEGATIVE" as const,
      status: "ACTIVE" as const,
    });

    const antibiotics = dataSource.getRepository(Antibiotic);
    amoxicillin = await antibiotics.save({
      tenantId: alpha.tenant.id,
      name: "Amoxicillin",
      code: "AMX",
      antibioticClass: "Beta-lactam",
      displayOrder: 1,
      status: "ACTIVE" as const,
    });
    gentamicin = await antibiotics.save({
      tenantId: alpha.tenant.id,
      name: "Gentamicin",
      code: "GEN",
      antibioticClass: "Aminoglycoside",
      displayOrder: 2,
      status: "ACTIVE" as const,
    });

    template = await dataSource.getRepository(NarrativeTemplate).save({
      tenantId: alpha.tenant.id,
      sampleTypeId: tissue.id,
      name: "Gastric biopsy, routine",
      code: "GASTRIC",
      grossDescription: "Received in formalin, multiple grey-tan tissue fragments.",
      microscopy: "Sections show gastric mucosa with chronic inflammation.",
      impression: "Chronic gastritis.",
      note: null,
      status: "ACTIVE" as const,
    });

    const patientId = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({ firstName: "Sunita", lastName: "Das", gender: "FEMALE", dateOfBirth: "1975-02-11" })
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

  const post = async (path: string, body: object, t: string = token, status = 200) =>
    request(httpServer(app)).post(`/api/v1${path}`).set(auth(t)).send(body).expect(status);

  const microSheet = async (line: string, t: string = token) =>
    dataOf<MicroSheet>(
      await request(httpServer(app))
        .get(`/api/v1/order-items/${line}/micro-result`)
        .set(auth(t))
        .expect(200),
    );

  const narrativeSheet = async (line: string, t: string = token) =>
    dataOf<NarrativeSheet>(
      await request(httpServer(app))
        .get(`/api/v1/order-items/${line}/narrative-result`)
        .set(auth(t))
        .expect(200),
    );

  /** A culture growing E. coli, sensitive to gentamicin and resistant to amoxicillin. */
  const growth = () => ({
    cultureResult: "GROWTH",
    colonyCount: "10^5 CFU/mL",
    isolates: [
      {
        organismId: ecoli.id,
        colonyCount: "10^5 CFU/mL",
        susceptibilities: [
          { antibioticId: amoxicillin.id, interpretation: "RESISTANT" },
          { antibioticId: gentamicin.id, interpretation: "SUSCEPTIBLE", mic: "≤0.5" },
        ],
      },
    ],
  });

  // ------------------------------------------------------- 11.3 microbiology

  describe("the susceptibility grid", () => {
    it("records growth, a colony count and one row per isolated organism", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      const empty = await microSheet(line);
      expect(empty.result).toBeNull();
      expect(empty.enterable).toBe(true);
      // The masters travel with the sheet: the screen is a grid of pickers.
      expect(empty.organisms.map((o) => o.name)).toEqual([
        "Escherichia coli",
        "Klebsiella pneumoniae",
      ]);
      expect(empty.antibiotics.map((a) => a.name)).toEqual(["Amoxicillin", "Gentamicin"]);

      const saved = dataOf<MicroSheet>(await post(`/order-items/${line}/micro-result`, growth()));

      expect(saved.result?.cultureResult).toBe("GROWTH");
      expect(saved.result?.status).toBe("DRAFT");
      expect(saved.result?.isolates).toHaveLength(1);
      expect(saved.result?.isolates[0]?.organismName).toBe("Escherichia coli");
      expect(
        saved.result?.isolates[0]?.susceptibilities.map((s) => [
          s.antibioticName,
          s.interpretation,
          s.mic,
        ]),
      ).toEqual([
        ["Amoxicillin", "RESISTANT", null],
        ["Gentamicin", "SUSCEPTIBLE", "≤0.5"],
      ]);
    });

    /**
     * The grid is sparse on purpose. A drug that was not tested is a real
     * statement, and different from an organism that was resistant to it —
     * so an absent cell says so rather than a fourth interpretation.
     */
    it("leaves an untested antibiotic out of the grid rather than guessing", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      const saved = dataOf<MicroSheet>(
        await post(`/order-items/${line}/micro-result`, {
          cultureResult: "GROWTH",
          isolates: [
            {
              organismId: ecoli.id,
              susceptibilities: [{ antibioticId: gentamicin.id, interpretation: "SUSCEPTIBLE" }],
            },
          ],
        }),
      );

      expect(saved.result?.isolates[0]?.susceptibilities).toHaveLength(1);
    });

    it("replaces the grid on each save rather than merging it", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      await post(`/order-items/${line}/micro-result`, {
        cultureResult: "GROWTH",
        isolates: [
          { organismId: ecoli.id, susceptibilities: [] },
          { organismId: klebsiella.id, susceptibilities: [] },
        ],
      });

      // Re-read the plate and decide there was only one organism after all.
      const corrected = dataOf<MicroSheet>(
        await post(`/order-items/${line}/micro-result`, {
          cultureResult: "GROWTH",
          isolates: [{ organismId: klebsiella.id, susceptibilities: [] }],
        }),
      );

      expect(corrected.result?.isolates.map((i) => i.organismName)).toEqual([
        "Klebsiella pneumoniae",
      ]);
    });

    it("refuses to replace a culture that moved since it was opened", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);
      const path = `/order-items/${line}/micro-result`;
      const opened = (await microSheet(line)).revision;

      const saved = dataOf<MicroSheet>(await post(path, { ...growth(), expectedRevision: opened }));
      expect(saved.revision).not.toBe(opened);
      // The same save again, its first answer lost.
      await post(path, { ...growth(), expectedRevision: opened });

      await post(path, { cultureResult: "NO_GROWTH", expectedRevision: opened }, token, 409);
      expect((await microSheet(line)).result?.cultureResult).toBe("GROWTH");

      const now = (await microSheet(line)).revision;
      await post(path, { cultureResult: "NO_GROWTH", expectedRevision: now });
    });

    it("refuses the same organism twice on one culture", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      const refused = await post(
        `/order-items/${line}/micro-result`,
        {
          cultureResult: "GROWTH",
          isolates: [{ organismId: ecoli.id }, { organismId: ecoli.id }],
        },
        token,
        400,
      );
      expect(errorOf(refused).message).toMatch(/twice/i);
    });

    it("refuses a culture that contradicts itself", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      const withIsolates = await post(
        `/order-items/${line}/micro-result`,
        { cultureResult: "NO_GROWTH", isolates: [{ organismId: ecoli.id }] },
        token,
        400,
      );
      expect(errorOf(withIsolates).message).toMatch(/no growth/i);

      const withoutIsolates = await post(
        `/order-items/${line}/micro-result`,
        { cultureResult: "GROWTH", isolates: [] },
        token,
        400,
      );
      expect(errorOf(withoutIsolates).message).toMatch(/name what grew/i);
    });

    it("refuses another laboratory's organism", async () => {
      const foreign = await dataSource.getRepository(Organism).save({
        tenantId: beta.tenant.id,
        name: "Proteus mirabilis",
        code: "PMIR",
        gramStain: "NEGATIVE" as const,
        status: "ACTIVE" as const,
      });

      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      const refused = await post(
        `/order-items/${line}/micro-result`,
        { cultureResult: "GROWTH", isolates: [{ organismId: foreign.id }] },
        token,
        400,
      );
      expect(errorOf(refused).message).toMatch(/organism master/i);
    });

    it("refuses to submit a culture that has not said whether anything grew", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      const refused = await post(
        `/order-items/${line}/micro-result/submit`,
        { note: "Plate incubating." },
        token,
        400,
      );
      expect(errorOf(refused).message).toMatch(/whether anything grew/i);
    });

    it("reports no growth without naming an isolate", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      const submitted = dataOf<MicroSheet>(
        await post(`/order-items/${line}/micro-result/submit`, {
          cultureResult: "NO_GROWTH",
          note: "No growth after 48 hours.",
        }),
      );

      expect(submitted.result?.status).toBe("SUBMITTED");
      expect(submitted.result?.isolates).toEqual([]);
    });

    it("is not the screen for a quantitative test, and says so", async () => {
      const order = await orderAndReceive([glucose.id]);
      const line = lineFor(order, glucose);

      const refused = await request(httpServer(app))
        .get(`/api/v1/order-items/${line}/micro-result`)
        .set(auth(token))
        .expect(400);
      expect(errorOf(refused).message).toMatch(/quantitative/i);
    });

    it("is another laboratory's 404, never its 403", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      const refused = await request(httpServer(app))
        .get(`/api/v1/order-items/${line}/micro-result`)
        .set(auth(betaToken))
        .expect(404);
      expect(errorOf(refused).code).toBe("NOT_FOUND");
    });
  });

  describe("a culture through the lifecycle", () => {
    it("freezes the whole grid into each version", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      await post(`/order-items/${line}/micro-result/submit`, growth());
      await post(`/order-items/${line}/micro-result/verify`, {}, verifierToken);

      const amended = dataOf<MicroSheet>(
        await post(`/order-items/${line}/micro-result/amend`, {
          ...growth(),
          reason: "Re-identified on repeat testing.",
          isolates: [
            {
              organismId: klebsiella.id,
              susceptibilities: [{ antibioticId: gentamicin.id, interpretation: "RESISTANT" }],
            },
          ],
        }),
      );

      expect(amended.result?.isolates.map((i) => i.organismName)).toEqual([
        "Klebsiella pneumoniae",
      ]);
      // Back to submitted, unsigned: the previous verifier never saw this.
      expect(amended.result?.status).toBe("SUBMITTED");
      expect(amended.result?.verifiedBy).toBeNull();
      expect(amended.result?.version).toBe(2);

      // Version 1 still holds the grid it froze — which is what makes "we
      // reported the wrong organism" answerable afterwards.
      const [current, original] = amended.versions;
      expect(current?.versionNumber).toBe(2);
      expect(current?.reason).toBe("Re-identified on repeat testing.");
      expect(current?.isolates.map((i) => i.organismName)).toEqual(["Klebsiella pneumoniae"]);

      expect(original?.versionNumber).toBe(1);
      expect(original?.reason).toBeNull();
      expect(original?.isolates.map((i) => i.organismName)).toEqual(["Escherichia coli"]);
      expect(
        original?.isolates[0]?.susceptibilities.map((s) => [s.antibioticName, s.interpretation]),
      ).toEqual([
        ["Amoxicillin", "RESISTANT"],
        ["Gentamicin", "SUSCEPTIBLE"],
      ]);
    });

    it("cannot be verified by whoever reported it", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      await post(`/order-items/${line}/micro-result/submit`, growth());

      const refused = await post(`/order-items/${line}/micro-result/verify`, {}, token, 403);
      expect(errorOf(refused).code).toBe("FORBIDDEN");
      expect(errorOf(refused).message).toMatch(/somebody else has to verify/i);
    });

    it("cannot be edited once submitted, only sent back", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      await post(`/order-items/${line}/micro-result/submit`, growth());

      const refused = await post(`/order-items/${line}/micro-result`, growth(), token, 409);
      expect(errorOf(refused).message).toMatch(/already been submitted/i);

      const returned = dataOf<MicroSheet>(
        await post(
          `/order-items/${line}/micro-result/reject`,
          { reason: "Set the plate up again." },
          verifierToken,
        ),
      );
      expect(returned.result?.status).toBe("DRAFT");
      expect(returned.versions[0]).toMatchObject({
        versionNumber: 2,
        status: "DRAFT",
        reason: "Set the plate up again.",
      });

      // Editable again, and the findings stayed on the row.
      await post(`/order-items/${line}/micro-result`, growth());
    });

    it("runs through the claim step like any other discipline", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      await post(`/order-items/${line}/micro-result/submit`, growth());
      const claimed = dataOf<MicroSheet>(
        await post(`/order-items/${line}/micro-result/review`, {}, verifierToken),
      );
      expect(claimed.result?.status).toBe("UNDER_VERIFICATION");

      const verified = dataOf<MicroSheet>(
        await post(`/order-items/${line}/micro-result/verify`, {}, verifierToken),
      );
      expect(verified.result?.status).toBe("VERIFIED");
      expect(verified.result?.verifiedBy).toBe(verifier.user.id);
    });
  });

  // ---------------------------------------------------------- 11.4 narrative

  describe("a narrative report", () => {
    it("carries the four sections and the templates for its specimen", async () => {
      const order = await orderAndReceive([biopsy.id]);
      const line = lineFor(order, biopsy);

      const sheet = await narrativeSheet(line);
      expect(sheet.result).toBeNull();
      expect(sheet.templates.map((t) => t.name)).toEqual(["Gastric biopsy, routine"]);

      const saved = dataOf<NarrativeSheet>(
        await post(`/order-items/${line}/narrative-result`, {
          grossDescription: "Two fragments of grey tissue.",
          impression: "Awaiting deeper levels.",
        }),
      );

      expect(saved.result?.grossDescription).toBe("Two fragments of grey tissue.");
      expect(saved.result?.status).toBe("DRAFT");
      // An omitted section is absent, not merged: a narrative is one
      // document, and merging would make deleting a paragraph impossible.
      expect(saved.result?.microscopy).toBeNull();
    });

    it("refuses to replace a report that moved since it was opened", async () => {
      const order = await orderAndReceive([biopsy.id]);
      const line = lineFor(order, biopsy);
      const path = `/order-items/${line}/narrative-result`;
      const opened = (await narrativeSheet(line)).revision;

      await post(path, { impression: "Chronic gastritis", expectedRevision: opened });
      await post(path, { impression: "Chronic gastritis", expectedRevision: opened });
      await post(path, { impression: "Normal", expectedRevision: opened }, token, 409);
      expect((await narrativeSheet(line)).result?.impression).toBe("Chronic gastritis");
    });

    it("copies a template into the draft rather than referencing it", async () => {
      const order = await orderAndReceive([biopsy.id]);
      const line = lineFor(order, biopsy);

      const applied = dataOf<NarrativeSheet>(
        await post(`/order-items/${line}/narrative-result/apply-template`, {
          narrativeTemplateId: template.id,
        }),
      );

      expect(applied.result?.impression).toBe("Chronic gastritis.");
      expect(applied.result?.microscopy).toMatch(/chronic inflammation/i);

      // Editing the template afterwards must not change what was copied:
      // that is the whole reason §16.1 copies rather than points.
      await dataSource
        .getRepository(NarrativeTemplate)
        .update({ id: template.id }, { impression: "Something else entirely." });

      const sheet = await narrativeSheet(line);
      expect(sheet.result?.impression).toBe("Chronic gastritis.");
    });

    it("keeps text the template says nothing about", async () => {
      const order = await orderAndReceive([biopsy.id]);
      const line = lineFor(order, biopsy);

      await post(`/order-items/${line}/narrative-result`, { note: "Discussed with Dr Rao." });

      const applied = dataOf<NarrativeSheet>(
        await post(`/order-items/${line}/narrative-result/apply-template`, {
          narrativeTemplateId: template.id,
        }),
      );

      // The template has no note, so the one already written stands.
      expect(applied.result?.note).toBe("Discussed with Dr Rao.");
      expect(applied.result?.impression).toBe("Chronic gastritis.");
    });

    it("refuses to submit a report with no impression", async () => {
      const order = await orderAndReceive([biopsy.id]);
      const line = lineFor(order, biopsy);

      const refused = await post(
        `/order-items/${line}/narrative-result/submit`,
        { grossDescription: "Two fragments of grey tissue." },
        token,
        400,
      );
      expect(errorOf(refused).message).toMatch(/impression/i);
    });

    it("keeps paragraph breaks exactly as written", async () => {
      const order = await orderAndReceive([biopsy.id]);
      const line = lineFor(order, biopsy);

      const prose = "First paragraph.\n\nSecond paragraph, after a blank line.";
      const saved = dataOf<NarrativeSheet>(
        await post(`/order-items/${line}/narrative-result`, { microscopy: prose }),
      );

      expect(saved.result?.microscopy).toBe(prose);
    });

    it("supersedes a verified report with a new version carrying a reason", async () => {
      const order = await orderAndReceive([biopsy.id]);
      const line = lineFor(order, biopsy);

      await post(`/order-items/${line}/narrative-result/submit`, {
        microscopy: "Sections show gastric mucosa.",
        impression: "Chronic gastritis.",
      });
      await post(`/order-items/${line}/narrative-result/verify`, {}, verifierToken);

      const amended = dataOf<NarrativeSheet>(
        await post(`/order-items/${line}/narrative-result/amend`, {
          microscopy: "Sections show gastric mucosa with intestinal metaplasia.",
          impression: "Chronic gastritis with intestinal metaplasia.",
          reason: "Deeper levels reviewed.",
        }),
      );

      expect(amended.result?.impression).toBe("Chronic gastritis with intestinal metaplasia.");
      expect(amended.result?.status).toBe("SUBMITTED");
      expect(amended.result?.verifiedBy).toBeNull();
      expect(amended.result?.version).toBe(2);
      expect(amended.versions[0]).toMatchObject({
        versionNumber: 2,
        reason: "Deeper levels reviewed.",
      });
      expect(amended.versions[1]).toMatchObject({
        versionNumber: 1,
        impression: "Chronic gastritis.",
        reason: null,
      });
    });

    it("cannot be verified by whoever wrote it", async () => {
      const order = await orderAndReceive([biopsy.id]);
      const line = lineFor(order, biopsy);

      await post(`/order-items/${line}/narrative-result/submit`, { impression: "Benign." });

      const refused = await post(`/order-items/${line}/narrative-result/verify`, {}, token, 403);
      expect(errorOf(refused).code).toBe("FORBIDDEN");
    });

    it("refuses a retired template", async () => {
      await dataSource
        .getRepository(NarrativeTemplate)
        .update({ id: template.id }, { status: "INACTIVE" });

      const order = await orderAndReceive([biopsy.id]);
      const line = lineFor(order, biopsy);

      const refused = await post(
        `/order-items/${line}/narrative-result/apply-template`,
        { narrativeTemplateId: template.id },
        token,
        409,
      );
      expect(errorOf(refused).message).toMatch(/retired/i);
    });
  });

  // --------------------------------------------- one lifecycle, three shapes

  describe("the worklist, dashboard and order completion count all three", () => {
    it("lists every discipline and links only the ones with an entry screen", async () => {
      const order = await orderAndReceive([culture.id, biopsy.id, glucose.id]);

      const list = (
        await request(httpServer(app)).get("/api/v1/worklist").set(auth(token)).expect(200)
      ).body as Envelope<WorklistRow[]>;

      expect(list.meta?.total).toBe(3);
      expect([...list.data.map((row) => row.test?.resultType)].sort()).toEqual([
        "MICROBIOLOGY",
        "NARRATIVE",
        "QUANTITATIVE",
      ]);
      expect(list.data.every((row) => row.stage === "PENDING")).toBe(true);

      // A saved culture draft moves its line along, exactly as a saved
      // quantitative draft does.
      await post(`/order-items/${lineFor(order, culture)}/micro-result`, growth());

      const after = (
        await request(httpServer(app)).get("/api/v1/worklist").set(auth(token)).expect(200)
      ).body as Envelope<WorklistRow[]>;

      expect(after.data.find((row) => row.orderItemId === lineFor(order, culture))?.stage).toBe(
        "IN_PROGRESS",
      );
    });

    it("counts a culture and a narrative in the verification queue", async () => {
      const order = await orderAndReceive([culture.id, biopsy.id]);

      await post(`/order-items/${lineFor(order, culture)}/micro-result/submit`, growth());
      await post(`/order-items/${lineFor(order, biopsy)}/narrative-result/submit`, {
        impression: "Chronic gastritis.",
      });

      const dashboard = dataOf<Dashboard>(
        await request(httpServer(app)).get("/api/v1/dashboard").set(auth(token)).expect(200),
      );
      const awaiting = (
        await request(httpServer(app))
          .get("/api/v1/worklist")
          .query({ stage: "AWAITING_VERIFICATION" })
          .set(auth(token))
          .expect(200)
      ).body as Envelope<WorklistRow[]>;

      expect(dashboard.results?.awaitingVerification).toBe(2);
      expect(dashboard.results?.awaitingVerification).toBe(awaiting.meta?.total);
    });

    it("completes the order only when all three disciplines are signed off", async () => {
      const order = await orderAndReceive([culture.id, biopsy.id, glucose.id]);
      const glucoseParameter = await dataSource
        .getRepository(TestParameter)
        .findOneByOrFail({ testId: glucose.id });

      await post(`/order-items/${lineFor(order, culture)}/micro-result/submit`, growth());
      await post(`/order-items/${lineFor(order, culture)}/micro-result/verify`, {}, verifierToken);

      await post(`/order-items/${lineFor(order, biopsy)}/narrative-result/submit`, {
        impression: "Chronic gastritis.",
      });
      await post(
        `/order-items/${lineFor(order, biopsy)}/narrative-result/verify`,
        {},
        verifierToken,
      );

      let current = dataOf<OrderRow>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}`)
          .set(auth(token))
          .expect(200),
      );
      // Two of three signed: the glucose is still outstanding.
      expect(current.items.find((item) => item.testId === culture.id)?.status).toBe("COMPLETED");
      expect(current.status).toBe("IN_PROGRESS");

      await post(`/order-items/${lineFor(order, glucose)}/results/submit`, {
        values: [{ testParameterId: glucoseParameter.id, value: "5.1" }],
      });
      await post(`/order-items/${lineFor(order, glucose)}/results/verify`, {}, verifierToken);

      current = dataOf<OrderRow>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}`)
          .set(auth(token))
          .expect(200),
      );
      expect(current.status).toBe("COMPLETED");
    });

    it("counts a specimen carrying only a culture as awaiting results", async () => {
      await orderAndReceive([culture.id]);

      const before = dataOf<Dashboard>(
        await request(httpServer(app)).get("/api/v1/dashboard").set(auth(token)).expect(200),
      );
      expect(before.samples?.awaitingResults).toBe(1);
    });

    it("drops a signed-off culture off the worklist", async () => {
      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      await post(`/order-items/${line}/micro-result/submit`, growth());
      await post(`/order-items/${line}/micro-result/verify`, {}, verifierToken);

      const list = (
        await request(httpServer(app)).get("/api/v1/worklist").set(auth(token)).expect(200)
      ).body as Envelope<WorklistRow[]>;

      expect(list.data).toEqual([]);
    });
  });

  describe("authorisation", () => {
    it("needs result:enter to key a culture in and result:verify to sign it", async () => {
      const reader = await seedColleague(dataSource, passwords, alpha, "READER", ["result:read"]);
      const readerToken = await login(reader.user.email, reader.password);

      const order = await orderAndReceive([culture.id]);
      const line = lineFor(order, culture);

      await request(httpServer(app))
        .get(`/api/v1/order-items/${line}/micro-result`)
        .set(auth(readerToken))
        .expect(200);

      const refused = await post(`/order-items/${line}/micro-result`, growth(), readerToken, 403);
      expect(errorOf(refused).code).toBe("FORBIDDEN");

      await post(`/order-items/${line}/micro-result/submit`, growth());
      const unsigned = await post(`/order-items/${line}/micro-result/verify`, {}, readerToken, 403);
      expect(errorOf(unsigned).code).toBe("FORBIDDEN");
    });

    it("refuses a narrative report to another laboratory", async () => {
      const order = await orderAndReceive([biopsy.id]);
      const line = lineFor(order, biopsy);

      const refused = await post(
        `/order-items/${line}/narrative-result`,
        { impression: "Nothing to see." },
        betaToken,
        404,
      );
      expect(errorOf(refused).code).toBe("NOT_FOUND");
    });
  });
});
