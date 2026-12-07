import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { Department } from "../src/master-data/entities/department.entity.js";
import { createTestingApp, dataOf, httpServer, seedTenant, truncateAll } from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

interface Report {
  dryRun: boolean;
  applied: boolean;
  counts: { tests: number; parameters: number; options: number; referenceRanges: number };
  tests: { code: string; name: string; parameters: number; referenceRanges: number }[];
  issues: { line: number | null; at: string | null; message: string }[];
  warnings: { line: number | null; at: string | null; message: string }[];
}

interface StoredTest {
  id: string;
  code: string;
  name: string;
  price: string;
  turnaround_time: number | null;
  department_id: string | null;
  requires_specimen: boolean;
  sample_type_id: string | null;
  result_type: string;
  status: string;
}

interface StoredParameter {
  id: string;
  code: string;
  name: string;
  unit: string | null;
  data_type: string;
  display_order: number;
  is_calculated: boolean;
  formula: string | null;
}

interface StoredRange {
  gender: string;
  age_min: number | null;
  age_max: number | null;
  low_value: string | null;
  high_value: string | null;
  critical_high: string | null;
  version: number;
  effective_to: string | null;
}

/**
 * Bulk import of the test catalogue (`docs/API.md` §12.1).
 *
 * The cases that matter here are not the happy path — they are the ones that
 * decide whether this endpoint is safe to point at a laboratory's
 * configuration: that a bad row writes nothing at all, that an existing code
 * is refused rather than overwritten, and that a code resolves inside the
 * caller's own laboratory and nowhere else.
 */
describe("test catalogue import", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let beta: TenantFixture;
  let token: string;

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

  /** Posts a catalogue and returns the report. Always 200 — `applied` says what happened. */
  const importing = async (
    body: { format: string; content: string; dryRun?: boolean },
    as = token,
  ): Promise<Report> => {
    const response = await request(httpServer(app))
      .post("/api/v1/tests/import")
      .set(auth(as))
      .send(body)
      .expect(200);

    return dataOf<Report>(response);
  };

  const storedTests = () =>
    dataSource.query<StoredTest[]>(`SELECT * FROM tests WHERE tenant_id = $1 ORDER BY code`, [
      alpha.tenant.id,
    ]);

  const storedParameters = (testId: string) =>
    dataSource.query<StoredParameter[]>(
      `SELECT * FROM test_parameters WHERE test_id = $1 ORDER BY display_order`,
      [testId],
    );

  const storedRanges = (parameterId: string) =>
    dataSource.query<StoredRange[]>(
      `SELECT * FROM reference_ranges WHERE test_parameter_id = $1 ORDER BY gender`,
      [parameterId],
    );

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    token = await login(alpha);
  });

  describe("CSV", () => {
    const CATALOGUE = [
      "testName,testCode,resultType,price,TAT,departmentCode,parameterName,parameterCode,unit,gender,lowValue,highValue",
      "Complete Blood Count,CBC,QUANTITATIVE,300.00,60,BIO,Haemoglobin,HGB,g/dL,MALE,13,17",
      "Complete Blood Count,CBC,,,,,Haemoglobin,HGB,,FEMALE,12,15",
      "Complete Blood Count,CBC,,,,,Platelet Count,PLT,10^3/uL,ANY,150,410",
    ].join("\n");

    it("creates one test, its parameters and every range from a flat table", async () => {
      const report = await importing({ format: "CSV", content: CATALOGUE });

      expect(report.applied).toBe(true);
      expect(report.issues).toEqual([]);
      expect(report.counts).toEqual({
        tests: 1,
        parameters: 2,
        options: 0,
        referenceRanges: 3,
      });

      const [test] = await storedTests();
      expect(test?.code).toBe("CBC");
      expect(test?.name).toBe("Complete Blood Count");
      // Money arrives and is stored as a decimal string, never a double.
      expect(test?.price).toBe("300.00");
      expect(test?.turnaround_time).toBe(60);
      expect(test?.result_type).toBe("QUANTITATIVE");
      // Resolved by code, within this laboratory.
      expect(test?.department_id).toBe(alpha.department.id);

      const parameters = await storedParameters(test?.id ?? "");
      expect(parameters.map((parameter) => parameter.code)).toEqual(["HGB", "PLT"]);
      // Absent, the file's own order is the print order.
      expect(parameters.map((parameter) => parameter.display_order)).toEqual([1, 2]);
      expect(parameters[0]?.unit).toBe("g/dL");

      const ranges = await storedRanges(parameters[0]?.id ?? "");
      expect(ranges).toHaveLength(2);
      expect(ranges.map((range) => range.gender)).toEqual(["FEMALE", "MALE"]);
      expect(ranges.every((range) => range.version === 1)).toBe(true);
      expect(ranges.every((range) => range.effective_to === null)).toBe(true);
    });

    it("warns about a test it imported with no specimen type, without refusing the file", async () => {
      // The decision recorded on `ImportReport.warnings`: such a test cannot
      // be ordered, so writing it is safe, and refusing would force every
      // specimen type to be settled before a price list can be loaded.
      const report = await importing({ format: "CSV", content: CATALOGUE });

      expect(report.applied).toBe(true);
      expect(report.issues).toEqual([]);
      expect(report.warnings).toHaveLength(1);
      expect(report.warnings[0]?.at).toBe("CBC");
      expect(report.warnings[0]?.message).toContain("cannot be ordered until one is set");

      // Written, and written as needing a specimen — so ordering it is
      // refused rather than planning nothing.
      const [test] = await storedTests();
      expect(test?.requires_specimen).toBe(true);
      expect(test?.sample_type_id).toBeNull();
    });

    it("warns about nothing when the file declares a test needs no specimen", async () => {
      const content = [
        "testName,testCode,requiresSpecimen,parameterName,parameterCode,gender,lowValue,highValue",
        "Clinical Review,REVIEW,false,Score,SCORE,ANY,1,10",
      ].join("\n");

      const report = await importing({ format: "CSV", content });

      expect(report.applied).toBe(true);
      expect(report.issues).toEqual([]);
      expect(report.warnings).toEqual([]);

      const [test] = await storedTests();
      expect(test?.requires_specimen).toBe(false);
    });

    it("refuses a requiresSpecimen cell that is neither yes nor no", async () => {
      const content = [
        "testName,testCode,requiresSpecimen,parameterName,parameterCode,gender,lowValue,highValue",
        "Odd Test,ODD,maybe,Score,SCORE,ANY,1,10",
      ].join("\n");

      const report = await importing({ format: "CSV", content });

      expect(report.applied).toBe(false);
      expect(report.issues).toHaveLength(1);
      expect(report.issues[0]?.line).toBe(2);
      expect(report.issues[0]?.message).toContain("not a yes or no");
    });

    it("a dry run reports what would happen and writes nothing", async () => {
      const report = await importing({ format: "CSV", content: CATALOGUE, dryRun: true });

      expect(report.dryRun).toBe(true);
      expect(report.applied).toBe(false);
      expect(report.issues).toEqual([]);
      expect(report.counts.tests).toBe(1);
      expect(report.counts.referenceRanges).toBe(3);

      expect(await storedTests()).toHaveLength(0);
    });

    it("one bad row writes none of the file", async () => {
      const content = [
        "testName,testCode,parameterName,parameterCode,gender,lowValue,highValue",
        "Good Test,GOOD,Value,VAL,ANY,1,2",
        "Bad Test,BAD,Value,VAL,NEITHER,1,2",
      ].join("\n");

      const report = await importing({ format: "CSV", content });

      expect(report.applied).toBe(false);
      expect(report.issues).toHaveLength(1);
      expect(report.issues[0]?.line).toBe(3);
      expect(report.issues[0]?.message).toContain("not a gender");

      // Atomic: the well-formed test above the bad row is not written either.
      expect(await storedTests()).toHaveLength(0);
    });

    it("refuses a code that already exists rather than overwriting it", async () => {
      await request(httpServer(app))
        .post("/api/v1/tests")
        .set(auth(token))
        .send({ name: "Existing", code: "CBC", price: "99.00" })
        .expect(201);

      const report = await importing({ format: "CSV", content: CATALOGUE });

      expect(report.applied).toBe(false);
      expect(report.issues[0]?.message).toContain("already exists");

      const tests = await storedTests();
      expect(tests).toHaveLength(1);
      // Untouched: not renamed, not repriced, and given no parameters.
      expect(tests[0]?.name).toBe("Existing");
      expect(tests[0]?.price).toBe("99.00");
      expect(await storedParameters(tests[0]?.id ?? "")).toHaveLength(0);
    });

    it("reports a code that belongs to another laboratory as unknown", async () => {
      await dataSource.getRepository(Department).save({
        tenantId: beta.tenant.id,
        name: "Haematology",
        code: "HAEM",
        status: "ACTIVE" as const,
      });

      const report = await importing({
        format: "CSV",
        content: [
          "testName,testCode,departmentCode,parameterName,parameterCode",
          "Borrowed,BORROW,HAEM,Value,VAL",
        ].join("\n"),
      });

      expect(report.applied).toBe(false);
      expect(report.issues[0]?.message).toContain(
        'No department in this laboratory has the code "HAEM"',
      );
      expect(await storedTests()).toHaveLength(0);
    });

    it("computes a formula against parameters defined later in the same file", async () => {
      const content = [
        "testName,testCode,parameterName,parameterCode,unit,formula",
        "Liver Panel,LFT,Albumin,ALB,g/dL,",
        "Liver Panel,LFT,A:G Ratio,AGR,,([ALB] / ([TP] - [ALB]))",
        "Liver Panel,LFT,Total Protein,TP,g/dL,",
      ].join("\n");

      const report = await importing({ format: "CSV", content });

      expect(report.issues).toEqual([]);
      expect(report.applied).toBe(true);

      const [test] = await storedTests();
      const parameters = await storedParameters(test?.id ?? "");
      const ratio = parameters.find((parameter) => parameter.code === "AGR");

      // Writing a formula is what marks a parameter calculated in CSV, and a
      // calculated parameter is NUMERIC because the arithmetic requires it.
      expect(ratio?.is_calculated).toBe(true);
      expect(ratio?.data_type).toBe("NUMERIC");
      expect(ratio?.formula).toBe("([ALB] / ([TP] - [ALB]))");
    });

    it("refuses a formula referencing a parameter the file never defines", async () => {
      const report = await importing({
        format: "CSV",
        content: [
          "testName,testCode,parameterName,parameterCode,formula",
          "Liver Panel,LFT,A:G Ratio,AGR,([ALB] / [TP])",
        ].join("\n"),
      });

      expect(report.applied).toBe(false);
      expect(report.issues[0]?.message).toContain('"ALB" is not a parameter of this test');
      expect(await storedTests()).toHaveLength(0);
    });

    it("refuses two rows of one test that disagree", async () => {
      const report = await importing({
        format: "CSV",
        content: [
          "testName,testCode,price,parameterName,parameterCode",
          "Complete Blood Count,CBC,300.00,Haemoglobin,HGB",
          "Complete Blood Count,CBC,450.00,Platelet Count,PLT",
        ].join("\n"),
      });

      expect(report.applied).toBe(false);
      expect(report.issues[0]?.line).toBe(3);
      expect(report.issues[0]?.message).toContain("450.00");
      expect(report.issues[0]?.message).toContain("300.00");
    });

    it("names an unrecognised column rather than ignoring it", async () => {
      const report = await importing({
        format: "CSV",
        content: ["testName,testCode,parameterCode,prarmeterName", "A Test,AT,VAL,Value"].join(
          "\n",
        ),
      });

      expect(report.applied).toBe(false);
      expect(report.issues[0]?.message).toContain('"prarmeterName"');
    });

    it("reads quoted cells containing commas", async () => {
      const content = [
        "testName,testCode,parameterName,parameterCode,gender,lowValue,highValue",
        '"Urea, Serum",UREA,"Urea, blood",UREA,ANY,10,50',
      ].join("\n");

      const report = await importing({ format: "CSV", content });

      expect(report.issues).toEqual([]);
      expect(report.applied).toBe(true);

      const [test] = await storedTests();
      // One cell, comma included — not two columns, which would have shifted
      // every value after it.
      expect(test?.name).toBe("Urea, Serum");
    });

    it("attributes a failure past a newline inside a quoted cell to the right line", async () => {
      const content = [
        "testName,testCode,parameterName,parameterCode,gender,lowValue,highValue",
        '"Urea,',
        'Serum",UREA,Urea,UREA,ANY,10,50',
        "Bad Test,BAD,Value,VAL,NOPE,1,2",
      ].join("\n");

      const report = await importing({ format: "CSV", content });

      // The quoted name spans lines 2 and 3, so the bad row is line 4 — not
      // row 3, which is what counting records rather than lines would say.
      expect(report.issues).toHaveLength(1);
      expect(report.issues[0]?.line).toBe(4);
      expect(report.issues[0]?.message).toContain("not a gender");
    });

    it("reports a gender given with no range values rather than dropping it", async () => {
      const report = await importing({
        format: "CSV",
        content: [
          "testName,testCode,parameterName,parameterCode,gender",
          "A Test,AT,Value,VAL,MALE",
        ].join("\n"),
      });

      expect(report.applied).toBe(false);
      expect(report.issues[0]?.message).toContain("no reference-range values");
    });
  });

  describe("JSON", () => {
    it("creates a nested catalogue with options and ranges", async () => {
      const content = JSON.stringify([
        {
          name: "Lipid Profile",
          code: "LIPID",
          price: 450,
          turnaroundTime: 240,
          departmentCode: "BIO",
          parameters: [
            {
              name: "Total Cholesterol",
              code: "CHOL",
              unit: "mg/dL",
              referenceRanges: [{ highValue: "200", criticalHigh: "300" }],
            },
            { name: "Blood Group", code: "ABO", dataType: "OPTION", options: ["A", "B", "O"] },
          ],
        },
      ]);

      const report = await importing({ format: "JSON", content });

      expect(report.issues).toEqual([]);
      expect(report.counts).toEqual({ tests: 1, parameters: 2, options: 3, referenceRanges: 1 });

      const [test] = await storedTests();
      // A JSON number is accepted and kept as text all the way to NUMERIC.
      expect(test?.price).toBe("450.00");
      expect(test?.turnaround_time).toBe(240);

      const parameters = await storedParameters(test?.id ?? "");
      const cholesterol = parameters.find((parameter) => parameter.code === "CHOL");
      const ranges = await storedRanges(cholesterol?.id ?? "");

      expect(ranges).toHaveLength(1);
      expect(ranges[0]?.gender).toBe("ANY");
      expect(ranges[0]?.low_value).toBeNull();
      expect(ranges[0]?.high_value).toBe("200.0000");
      expect(ranges[0]?.critical_high).toBe("300.0000");

      const options = await dataSource.query<{ value: string }[]>(
        `SELECT value FROM test_parameter_options WHERE test_parameter_id = $1 ORDER BY display_order`,
        [parameters.find((parameter) => parameter.code === "ABO")?.id],
      );
      expect(options.map((option) => option.value)).toEqual(["A", "B", "O"]);
    });

    it("names an unrecognised field rather than ignoring it", async () => {
      const report = await importing({
        format: "JSON",
        content: JSON.stringify([{ name: "A Test", code: "AT", pirce: "10" }]),
      });

      expect(report.applied).toBe(false);
      expect(report.issues[0]?.message).toContain('"pirce"');
    });

    it("reports unreadable JSON as one issue rather than failing the request", async () => {
      const report = await importing({ format: "JSON", content: "[{name: broken}]" });

      expect(report.applied).toBe(false);
      expect(report.issues).toHaveLength(1);
      expect(report.issues[0]?.message).toContain("could not be read");
    });

    it("refuses options on a parameter that is not an OPTION", async () => {
      const report = await importing({
        format: "JSON",
        content: JSON.stringify([
          {
            name: "A Test",
            code: "AT",
            parameters: [{ name: "Value", code: "VAL", dataType: "NUMERIC", options: ["A"] }],
          },
        ]),
      });

      expect(report.applied).toBe(false);
      expect(report.issues[0]?.message).toContain("apply only to OPTION");
    });
  });

  describe("authorisation", () => {
    it("needs masterdata:manage, not merely read", async () => {
      const reader = await seedTenant(dataSource, passwords, "GAMMA", ["masterdata:read"]);
      const readerToken = await login(reader);

      await request(httpServer(app))
        .post("/api/v1/tests/import")
        .set(auth(readerToken))
        .send({ format: "CSV", content: "testName,testCode\nA Test,AT" })
        .expect(403);
    });

    it("rejects a format it does not implement", async () => {
      await request(httpServer(app))
        .post("/api/v1/tests/import")
        .set(auth(token))
        .send({ format: "XLSX", content: "anything" })
        .expect(400);
    });
  });
});
