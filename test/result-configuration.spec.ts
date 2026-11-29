import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { FormulaService } from "../src/master-data/formula.service.js";
import {
  createTestingApp,
  dataOf,
  errorOf,
  httpServer,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

interface Saved {
  id: string;
  code: string;
  name: string;
  status: string;
}

interface Parameter extends Saved {
  dataType: string;
  isCalculated: boolean;
  formula: string | null;
}

/**
 * The master data every result depends on (docs/PHASES.md Phase 11.1).
 *
 * This slice exists to be settled *before* results, so what is tested here
 * is the shape rather than any workflow: which columns a test and a
 * parameter carry, and — the phase's Critical Rule — that a calculated
 * parameter is computed by PostgreSQL over NUMERIC and never in JavaScript.
 */
describe("result configuration", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let formulas: FormulaService;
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
    formulas = moduleRef.get(FormulaService, { strict: false });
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

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    token = await login(alpha);
    betaToken = await login(beta);
  });

  /** A test plus the parameters a formula can be written over. */
  const seedLiverPanel = async () => {
    const test = dataOf<Saved>(
      await request(httpServer(app))
        .post("/api/v1/tests")
        .set(auth(token))
        .send({ name: "Liver panel", code: "LFT" })
        .expect(201),
    );

    const parameter = async (name: string, code: string, dataType = "NUMERIC") =>
      dataOf<Parameter>(
        await request(httpServer(app))
          .post(`/api/v1/tests/${test.id}/parameters`)
          .set(auth(token))
          .send({ name, code, dataType })
          .expect(201),
      );

    return {
      test,
      albumin: await parameter("Albumin", "ALB"),
      protein: await parameter("Total protein", "TP"),
      parameter,
    };
  };

  // ------------------------------------------------------- test shape

  describe("a test declares which result shape it produces", () => {
    it("defaults to QUANTITATIVE, so tests configured before Phase 11 are unchanged", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/tests")
        .set(auth(token))
        .send({ name: "Glucose", code: "GLU" })
        .expect(201);

      expect(dataOf<{ resultType: string }>(response).resultType).toBe("QUANTITATIVE");
    });

    it("records the discipline and the method line a report carries", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/tests")
        .set(auth(token))
        .send({
          name: "Histopathology",
          code: "HPE",
          resultType: "NARRATIVE",
          method: "H&E, light microscopy",
        })
        .expect(201);

      const test = dataOf<{ resultType: string; method: string }>(response);
      expect(test.resultType).toBe("NARRATIVE");
      expect(test.method).toBe("H&E, light microscopy");
    });

    it("refuses a result shape outside the three disciplines", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/tests")
        .set(auth(token))
        .send({ name: "Nonsense", code: "NON", resultType: "SPREADSHEET" })
        .expect(400);

      expect(errorOf(response).code).toBe("VALIDATION_FAILED");
    });
  });

  // -------------------------------------------- calculated parameters

  describe("calculated parameters", () => {
    it("stores a normalised formula and marks the parameter calculated", async () => {
      const { test } = await seedLiverPanel();

      const response = await request(httpServer(app))
        .post(`/api/v1/tests/${test.id}/parameters`)
        .set(auth(token))
        .send({
          name: "A:G ratio",
          code: "AG",
          isCalculated: true,
          // Deliberately ragged spacing: what comes back is canonical.
          formula: "[ALB]/(  [TP]-[ALB] )",
        })
        .expect(201);

      const parameter = dataOf<Parameter>(response);
      expect(parameter.isCalculated).toBe(true);
      expect(parameter.formula).toBe("[ALB] / ([TP] - [ALB])");
    });

    it("refuses a formula referencing a parameter the test does not have", async () => {
      const { test } = await seedLiverPanel();

      const response = await request(httpServer(app))
        .post(`/api/v1/tests/${test.id}/parameters`)
        .set(auth(token))
        .send({ name: "Bad", code: "BAD", isCalculated: true, formula: "[ALB] / [GLOB]" })
        .expect(400);

      expect(errorOf(response).message).toContain("GLOB");
    });

    it("refuses a formula over a parameter that is not numeric", async () => {
      const { test, parameter } = await seedLiverPanel();
      await parameter("Appearance", "APP", "TEXT");

      const response = await request(httpServer(app))
        .post(`/api/v1/tests/${test.id}/parameters`)
        .set(auth(token))
        .send({ name: "Bad", code: "BAD2", isCalculated: true, formula: "[ALB] + [APP]" })
        .expect(400);

      expect(errorOf(response).message).toContain("NUMERIC");
    });

    it("refuses a parameter calculated from itself", async () => {
      const { test } = await seedLiverPanel();

      const response = await request(httpServer(app))
        .post(`/api/v1/tests/${test.id}/parameters`)
        .set(auth(token))
        .send({ name: "Loop", code: "LOOP", isCalculated: true, formula: "[LOOP] + 1" })
        .expect(400);

      expect(errorOf(response).message).toContain("itself");
    });

    it("refuses a cycle that closes through another parameter", async () => {
      const { test } = await seedLiverPanel();

      // A is calculated from ALB; B is then calculated from A; making A
      // depend on B would close the loop.
      const first = dataOf<Parameter>(
        await request(httpServer(app))
          .post(`/api/v1/tests/${test.id}/parameters`)
          .set(auth(token))
          .send({ name: "First", code: "ONE", isCalculated: true, formula: "[ALB] * 2" })
          .expect(201),
      );

      await request(httpServer(app))
        .post(`/api/v1/tests/${test.id}/parameters`)
        .set(auth(token))
        .send({ name: "Second", code: "TWO", isCalculated: true, formula: "[ONE] + 1" })
        .expect(201);

      const response = await request(httpServer(app))
        .patch(`/api/v1/tests/${test.id}/parameters/${first.id}`)
        .set(auth(token))
        .send({ formula: "[TWO] - 1" })
        .expect(400);

      expect(errorOf(response).message).toContain("depends on itself");
    });

    it("refuses an expression that is not arithmetic", async () => {
      const { test } = await seedLiverPanel();

      for (const formula of ["[ALB] +", "[ALB] + * 2", "([ALB] / 2", "[ALB]; DROP TABLE tests"]) {
        const response = await request(httpServer(app))
          .post(`/api/v1/tests/${test.id}/parameters`)
          .set(auth(token))
          .send({ name: "Bad", code: "BADX", isCalculated: true, formula })
          .expect(400);

        expect(errorOf(response).code).toBe("VALIDATION_FAILED");
      }
    });

    it("refuses the two fields disagreeing in either direction", async () => {
      const { test } = await seedLiverPanel();

      const withoutFlag = await request(httpServer(app))
        .post(`/api/v1/tests/${test.id}/parameters`)
        .set(auth(token))
        .send({ name: "Bad", code: "BAD3", formula: "[ALB] * 2" })
        .expect(400);
      expect(errorOf(withoutFlag).message).toContain("isCalculated");

      const withoutFormula = await request(httpServer(app))
        .post(`/api/v1/tests/${test.id}/parameters`)
        .set(auth(token))
        .send({ name: "Bad", code: "BAD4", isCalculated: true })
        .expect(400);
      expect(errorOf(withoutFormula).message).toContain("needs a formula");
    });

    it("refuses to delete a parameter another formula is computed from", async () => {
      const { test, albumin } = await seedLiverPanel();

      await request(httpServer(app))
        .post(`/api/v1/tests/${test.id}/parameters`)
        .set(auth(token))
        .send({ name: "Doubled", code: "DBL", isCalculated: true, formula: "[ALB] * 2" })
        .expect(201);

      const response = await request(httpServer(app))
        .delete(`/api/v1/tests/${test.id}/parameters/${albumin.id}`)
        .set(auth(token))
        .expect(400);

      expect(errorOf(response).message).toContain("Doubled");
    });

    it("refuses to move a depended-on parameter off NUMERIC", async () => {
      const { test, albumin } = await seedLiverPanel();

      await request(httpServer(app))
        .post(`/api/v1/tests/${test.id}/parameters`)
        .set(auth(token))
        .send({ name: "Doubled", code: "DBL", isCalculated: true, formula: "[ALB] * 2" })
        .expect(201);

      await request(httpServer(app))
        .patch(`/api/v1/tests/${test.id}/parameters/${albumin.id}`)
        .set(auth(token))
        .send({ dataType: "TEXT" })
        .expect(400);
    });

    it("clearing the flag clears the formula with it", async () => {
      const { test } = await seedLiverPanel();

      const created = dataOf<Parameter>(
        await request(httpServer(app))
          .post(`/api/v1/tests/${test.id}/parameters`)
          .set(auth(token))
          .send({ name: "Doubled", code: "DBL", isCalculated: true, formula: "[ALB] * 2" })
          .expect(201),
      );

      const response = await request(httpServer(app))
        .patch(`/api/v1/tests/${test.id}/parameters/${created.id}`)
        .set(auth(token))
        .send({ isCalculated: false })
        .expect(200);

      const updated = dataOf<Parameter>(response);
      expect(updated.isCalculated).toBe(false);
      expect(updated.formula).toBeNull();
    });
  });

  // ---------------------------------------- the phase's Critical Rule

  describe("a formula is evaluated by the database, over NUMERIC", () => {
    it("is exact where a JavaScript double is not", async () => {
      // 0.1 + 0.2 is 0.30000000000000004 in every IEEE-754 double, which is
      // the entire reason this is not computed in JavaScript
      // (docs/DATABASE.md §2).
      expect(0.1 + 0.2).not.toBe(0.3);

      const value = await formulas.evaluate("[A] + [B]", { A: "0.1", B: "0.2" });

      expect(value).toBe("0.3");
    });

    it("returns the value as a string, like every other NUMERIC", async () => {
      const value = await formulas.evaluate("[ALB] / ([TP] - [ALB])", { ALB: "4.2", TP: "7.0" });

      expect(typeof value).toBe("string");
      expect(Number(value)).toBe(1.5);
    });

    it("keeps precision a double would lose", async () => {
      const value = await formulas.evaluate("[BIG] + [SMALL]", {
        BIG: "9007199254740993",
        SMALL: "0.01",
      });

      expect(value).toBe("9007199254740993.01");
    });

    it("has no value when an input is missing", async () => {
      expect(await formulas.evaluate("[A] + [B]", { A: "1" })).toBeNull();
      expect(await formulas.evaluate("[A] + [B]", { A: "1", B: null })).toBeNull();
    });

    it("has no value rather than an error when the denominator is zero", async () => {
      // An A:G ratio with no globulin is not a failure, it is simply not a
      // number worth reporting.
      expect(await formulas.evaluate("[ALB] / ([TP] - [ALB])", { ALB: "4", TP: "4" })).toBeNull();
    });

    it("honours bracketing rather than left-to-right order", async () => {
      expect(await formulas.evaluate("[A] + [B] * 2", { A: "1", B: "3" })).toBe("7");
      expect(await formulas.evaluate("([A] + [B]) * 2", { A: "1", B: "3" })).toBe("8");
    });

    it("divides as decimals, never as integers", async () => {
      // Inlined SQL integer literals would make this 0.
      expect(Number(await formulas.evaluate("1 / 2", {}))).toBe(0.5);
    });
  });

  // ---------------------------------------- microbiology master data

  describe("organism and antibiotic masters", () => {
    it("are tenant-owned: another laboratory's organism is 404, never 403", async () => {
      const organism = dataOf<Saved>(
        await request(httpServer(app))
          .post("/api/v1/organisms")
          .set(auth(token))
          .send({ name: "Escherichia coli", code: "ECOLI", gramStain: "NEGATIVE" })
          .expect(201),
      );

      await request(httpServer(app))
        .get(`/api/v1/organisms/${organism.id}`)
        .set(auth(betaToken))
        .expect(404);
    });

    it("let both laboratories use the same code", async () => {
      for (const t of [token, betaToken]) {
        await request(httpServer(app))
          .post("/api/v1/antibiotics")
          .set(auth(t))
          .send({ name: "Amoxicillin", code: "AMX", antibioticClass: "Beta-lactam" })
          .expect(201);
      }
    });

    it("refuses a Gram reaction outside the value set", async () => {
      await request(httpServer(app))
        .post("/api/v1/organisms")
        .set(auth(token))
        .send({ name: "Mystery", code: "MYST", gramStain: "PURPLE" })
        .expect(400);
    });

    it("defaults an organism with no Gram reaction to NOT_APPLICABLE", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/organisms")
        .set(auth(token))
        .send({ name: "Candida albicans", code: "CALB" })
        .expect(201);

      expect(dataOf<{ gramStain: string }>(response).gramStain).toBe("NOT_APPLICABLE");
    });

    it("retires rather than deletes, so an isolate keeps resolving", async () => {
      const organism = dataOf<Saved>(
        await request(httpServer(app))
          .post("/api/v1/organisms")
          .set(auth(token))
          .send({ name: "Staphylococcus aureus", code: "SAUR", gramStain: "POSITIVE" })
          .expect(201),
      );

      await request(httpServer(app))
        .put(`/api/v1/organisms/${organism.id}/status`)
        .set(auth(token))
        .send({ status: "INACTIVE" })
        .expect(200);

      const active = await request(httpServer(app))
        .get("/api/v1/organisms")
        .set(auth(token))
        .expect(200);
      expect(dataOf<Saved[]>(active)).toHaveLength(0);

      const all = await request(httpServer(app))
        .get("/api/v1/organisms?status=ALL")
        .set(auth(token))
        .expect(200);
      expect(dataOf<Saved[]>(all)).toHaveLength(1);
    });
  });

  // ------------------------------------------------------- templates

  describe("report prose templates", () => {
    it("holds interpretation and comment templates against a test", async () => {
      const { test } = await seedLiverPanel();

      await request(httpServer(app))
        .post(`/api/v1/tests/${test.id}/templates`)
        .set(auth(token))
        .send({ kind: "INTERPRETATION", title: "Raised ALT", body: "Suggests hepatocellular…" })
        .expect(201);

      const response = await request(httpServer(app))
        .get(`/api/v1/tests/${test.id}/templates`)
        .set(auth(token))
        .expect(200);

      expect(dataOf<{ kind: string }[]>(response)).toHaveLength(1);
    });

    it("cannot reach another laboratory's test", async () => {
      const { test } = await seedLiverPanel();

      await request(httpServer(app))
        .get(`/api/v1/tests/${test.id}/templates`)
        .set(auth(betaToken))
        .expect(404);
    });

    it("keys narrative templates on the specimen type and filters by it", async () => {
      const sampleType = dataOf<Saved>(
        await request(httpServer(app))
          .post("/api/v1/sample-types")
          .set(auth(token))
          .send({ name: "Gastric biopsy", code: "GBX" })
          .expect(201),
      );

      await request(httpServer(app))
        .post("/api/v1/narrative-templates")
        .set(auth(token))
        .send({
          name: "Normal gastric mucosa",
          code: "NGM",
          sampleTypeId: sampleType.id,
          grossDescription: "Three grey-tan fragments.",
          impression: "No evidence of malignancy.",
        })
        .expect(201);

      await request(httpServer(app))
        .post("/api/v1/narrative-templates")
        .set(auth(token))
        .send({ name: "Any specimen", code: "ANY", impression: "See microscopy." })
        .expect(201);

      const filtered = await request(httpServer(app))
        .get(`/api/v1/narrative-templates?sampleTypeId=${sampleType.id}`)
        .set(auth(token))
        .expect(200);

      const rows = dataOf<Saved[]>(filtered);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.code).toBe("NGM");
    });

    it("cannot key a narrative template to another laboratory's specimen type", async () => {
      const sampleType = dataOf<Saved>(
        await request(httpServer(app))
          .post("/api/v1/sample-types")
          .set(auth(betaToken))
          .send({ name: "Gastric biopsy", code: "GBX" })
          .expect(201),
      );

      await request(httpServer(app))
        .post("/api/v1/narrative-templates")
        .set(auth(token))
        .send({ name: "Stolen", code: "STOLEN", sampleTypeId: sampleType.id })
        .expect(404);
    });
  });

  // ----------------------------------------------------- permissions

  describe("permissions", () => {
    it("the new masters read with masterdata:read and change with masterdata:manage", async () => {
      const reader = await seedTenant(dataSource, passwords, "READER", ["masterdata:read"]);
      const readerToken = await login(reader);

      await request(httpServer(app)).get("/api/v1/organisms").set(auth(readerToken)).expect(200);

      await request(httpServer(app))
        .post("/api/v1/organisms")
        .set(auth(readerToken))
        .send({ name: "Escherichia coli", code: "ECOLI" })
        .expect(403);
    });
  });
});
