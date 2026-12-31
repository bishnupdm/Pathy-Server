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
import { FormulaService } from "../src/master-data/formula.service.js";
import {
  powerBetween,
  powerOfTen,
  powerWritten,
  unitChoices,
} from "../src/master-data/unit-choices.js";
import type { MeasuredParameter } from "../src/master-data/unit-choices.js";
import {
  createTestingApp,
  dataOf,
  errorOf,
  httpServer,
  seedColleague,
  seedTenant,
  truncateAll,
  withOneConnection,
} from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

interface SheetRow {
  parameter: { code: string; unit: string | null; formula: string | null };
  unitChoices: string[];
  result: {
    id: string;
    value: string | null;
    unit: string | null;
    flag: string | null;
    status: string;
    deltaPercent: string | null;
    referenceRange?: Range | null;
  } | null;
  referenceRange: Range | null;
  previous: { value: string; unit: string | null } | null;
}

interface Range {
  id: string;
  lowValue: string | null;
  highValue: string | null;
  criticalLow: string | null;
  criticalHigh: string | null;
}

interface Sheet {
  rows: SheetRow[];
}

interface Entered {
  testParameterId: string;
  value: string | null;
  was?: string | null;
  unit?: string | null;
}

const measured = (name: string, code: string, unit: string | null): MeasuredParameter => ({
  name,
  code,
  unit,
  dataType: "NUMERIC",
});

/** The unit dropdown on the result sheet (docs/UI_IMPLEMENTATION_PLAN.md §BM). */
describe("units on the result sheet", () => {
  describe("which parameters have a choice", () => {
    it.each([
      ["Haemoglobin", "HGB", "g/dL", ["g/dL", "g/L"]],
      ["Hemoglobin (Hb)", "HAEM", "gm/dl", ["gm/dl", "g/L"]],
      ["MCHC", "MCHC", "g/dL", ["g/dL", "g/L"]],
      ["Haematocrit (PCV)", "HCT", "%", ["%", "L/L"]],
      ["Total Leucocyte Count", "TLC", "10^3/uL", ["10^3/uL", "cells/uL"]],
      ["Total WBC Count", "WBC", "/cumm", ["10^3/uL", "/cumm"]],
      ["Platelet Count", "PLT", "10^3/uL", ["10^3/uL", "lakh/uL", "cells/uL"]],
      ["Platelet Count", "PLT", "x10³/µL", ["x10³/µL", "lakh/µL", "cells/µL"]],
      ["Platelet Count", "PLT", "lakhs/cumm", ["10^3/uL", "lakhs/cumm", "cells/uL"]],
      ["Neutrophils", "NEUT", "%", ["%", "fraction"]],
    ])("%s in %s: %s offers a choice", (name, code, unit, choices) => {
      expect(unitChoices(measured(name, code, unit))).toEqual(choices);
    });

    it.each([
      ["Plateletcrit", "PCT", "%"],
      ["HbA1c", "HBA1C", "%"],
      ["RDW-CV", "RDW-CV", "%"],
      ["Reticulocyte Count", "RETIC", "%"],
      ["Albumin", "ALB", "g/dL"],
      ["RBC Count", "RBC", "10^6/uL"],
      ["Absolute Neutrophil Count", "ANC", "cells/uL"],
      ["Glucose", "GLU", "mg/dL"],
      ["Haemoglobin", "HGB", "mmol/L"],
      ["Haemoglobin", "HGB", null],
    ])("%s (%s) in %s stays plain text", (name, code, unit) => {
      expect(unitChoices(measured(name, code, unit))).toEqual([]);
    });

    it("knows how far apart two units are, and only of one thing", () => {
      const platelets = measured("Platelet Count", "PLT", "10^3/uL");
      expect(powerBetween(platelets, "10^3/uL", "lakh/uL")).toBe(-2);
      expect(powerBetween(platelets, "lakhs/cumm", "cells/uL")).toBe(5);
      expect(powerBetween(platelets, "10^9/L", "10³/µL")).toBe(0);
      expect(powerBetween(platelets, "10^3/uL", "%")).toBeNull();
      expect(powerBetween(platelets, null, "cells/uL")).toBeNull();
    });

    it("writes powers of ten as text, and reads them back", () => {
      for (const [power, text] of [
        [3, "1000"],
        [0, "1"],
        [-1, "0.1"],
        [-3, "0.001"],
      ] as const) {
        expect(powerOfTen(power)).toBe(text);
        expect(powerWritten(text)).toBe(power);
      }
      expect(powerWritten("250")).toBeNull();
      expect(powerWritten("0.02")).toBeNull();
    });
  });

  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let formulas: FormulaService;
  let alpha: TenantFixture;
  let token: string;
  let verifierToken: string;

  beforeAll(async () => {
    const moduleRef = await createTestingApp();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix("api", { exclude: ["health"] });
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();

    dataSource = moduleRef.get(DataSource);
    passwords = moduleRef.get(PasswordService);
    formulas = moduleRef.get(FormulaService);
  });

  afterAll(async () => {
    await app.close();
  });

  describe("a formula, when a unit it reads moves", () => {
    const COUNT = "([WBC] * [NEUT] * 10)";

    it.each([
      [COUNT, { WBC: 3 }, 0, "(([WBC] * 0.001) * [NEUT] * 10)"],
      [COUNT, { NEUT: -2 }, 0, "([WBC] * ([NEUT] * 100) * 10)"],
      ["[HGB] / [HCT] * 100", { HCT: -2 }, 0, "[HGB] / ([HCT] * 100) * 100"],
      ["[HGB] / [HCT] * 100", {}, 1, "([HGB] / [HCT] * 100) * 10"],
      ["([HGB] / [HCT]) * 100", {}, 1, "([HGB] / [HCT]) * 1000"],
      ["([HGB] / [HCT]) * 100", {}, -2, "([HGB] / [HCT])"],
      ["100 - [A] - [B]", { A: -2, B: -2 }, -2, "(100 - ([A] * 100) - ([B] * 100)) * 0.01"],
      ["([A] * 10 * [B])", { A: 1 }, 0, "(([A] * 0.1) * 10 * [B])"],
      ["-[A] + 3", { A: 1 }, 0, "- ([A] * 0.1) + 3"],
      ["[A] / [B]", { C: 1 }, 0, "[A] / [B]"],
    ])("%s, moved by %o and %i", (formula, inputs, own, expected) => {
      expect(formulas.rescale(formula, new Map(Object.entries(inputs)), own)).toBe(expected);
    });

    it("comes back to what it was, however often a unit goes to and fro", () => {
      let formula = COUNT;
      for (const power of [3, -3, 3, -5, 2]) {
        formula = formulas.rescale(formula, new Map([["WBC", power]]), 0);
        expect(formula.length).toBeLessThan(40);
      }
      expect(formula).toBe(COUNT);
    });

    it("gives the same answer from the value in its new unit", async () => {
      const before = await formulas.evaluate(COUNT, { WBC: "7.25", NEUT: "61.5" });
      const moved = new Map([
        ["WBC", 3],
        ["NEUT", -2],
      ]);
      const after = await formulas.evaluate(formulas.rescale(COUNT, moved, 0), {
        WBC: "7250",
        NEUT: "0.615",
      });
      expect(Number(after)).toBe(Number(before));
    });
  });

  // -------------------------------------------------------------------------

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const login = async (email: string, password: string) =>
    dataOf<TokenResponse>(
      await request(httpServer(app))
        .post("/api/v1/auth/login")
        .send({ email, password })
        .expect(200),
    ).accessToken;

  const parameters: Record<string, TestParameter> = {};
  let blood: SampleType;
  let cbc: LabTest;
  let hb: LabTest;
  let fluid: LabTest;
  let patientId: string;

  const seedType = async (name: string, code: string, fixture = alpha) =>
    dataSource.getRepository(SampleType).save({
      tenantId: fixture.tenant.id,
      name,
      code,
      status: "ACTIVE" as const,
    });

  const seedTest = async (name: string, code: string, type: SampleType, fixture = alpha) =>
    dataSource.getRepository(LabTest).save({
      tenantId: fixture.tenant.id,
      departmentId: fixture.department.id,
      name,
      code,
      price: "300.00",
      sampleTypeId: type.id,
      resultType: "QUANTITATIVE" as const,
      status: "ACTIVE" as const,
      version: 1,
    });

  const seedParameter = async (
    test: LabTest,
    name: string,
    code: string,
    unit: string,
    range: [string, string, string?, string?] | null = null,
    formula: string | null = null,
  ) => {
    const parameter = await dataSource.getRepository(TestParameter).save({
      tenantId: test.tenantId,
      testId: test.id,
      name,
      code,
      dataType: "NUMERIC" as const,
      unit,
      isCalculated: formula !== null,
      formula,
      displayOrder: 1,
    });
    if (range) {
      await dataSource.getRepository(ReferenceRange).save({
        tenantId: test.tenantId,
        testParameterId: parameter.id,
        gender: "ANY" as const,
        ageMin: null,
        ageMax: null,
        ageUnit: "YEAR" as const,
        lowValue: range[0],
        highValue: range[1],
        criticalLow: range[2] ?? null,
        criticalHigh: range[3] ?? null,
        effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
        effectiveTo: null,
        version: 1,
      });
    }
    return parameter;
  };

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    const verifier = await seedColleague(dataSource, passwords, alpha, "VERIFIER");
    token = await login(alpha.user.email, alpha.password);
    verifierToken = await login(verifier.user.email, verifier.password);

    blood = await seedType("Whole blood", "EDTA");
    cbc = await seedTest("Complete Blood Count", "CBC", blood);
    hb = await seedTest("Haemoglobin", "HB", blood);
    fluid = await seedTest("CSF Examination", "CSF", await seedType("CSF", "CSF"));

    Object.assign(parameters, {
      HGB: await seedParameter(cbc, "Haemoglobin", "HGB", "g/dL", ["13", "17", "7", "20"]),
      HCT: await seedParameter(cbc, "Haematocrit (PCV)", "HCT", "%", ["40", "50", "20", "60"]),
      MCHC: await seedParameter(
        cbc,
        "MCHC",
        "MCHC",
        "g/dL",
        ["31.5", "34.5"],
        "([HGB] / [HCT] * 100)",
      ),
      WBC: await seedParameter(cbc, "Total Leucocyte Count", "WBC", "10^3/uL", ["4", "11"]),
      NEUT: await seedParameter(cbc, "Neutrophils", "NEUT", "%", ["40", "80"]),
      ANC: await seedParameter(
        cbc,
        "Absolute Neutrophil Count",
        "ANC",
        "cells/uL",
        ["2000", "7000"],
        "([WBC] * [NEUT] * 10)",
      ),
      HB: await seedParameter(hb, "Haemoglobin", "HGB", "g/dL", ["13", "17"]),
      CSF: await seedParameter(fluid, "WBC Count", "WBC", "10^3/uL", ["0", "0.005"]),
    });

    patientId = dataOf<{ id: string }>(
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
  });

  /** A test ordered for the patient, its specimen taken and received. */
  const order = async (test: LabTest): Promise<string> => {
    const visit = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/visits")
        .set(auth(token))
        .send({ patientId })
        .expect(201),
    );
    const made = dataOf<{ id: string; items: { id: string }[] }>(
      await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId: visit.id, items: [{ testId: test.id }] })
        .expect(201),
    );
    const samples = dataOf<{ id: string }[]>(
      await request(httpServer(app))
        .get(`/api/v1/orders/${made.id}/samples`)
        .set(auth(token))
        .expect(200),
    );
    for (const { id } of samples) {
      for (const step of ["collect", "receive"]) {
        await request(httpServer(app))
          .post(`/api/v1/samples/${id}/${step}`)
          .set(auth(token))
          .send({})
          .expect(200);
      }
    }
    return made.items[0]?.id ?? "";
  };

  const post = async (line: string, step: string, body: object, status = 200, t = token) =>
    request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results${step}`)
      .set(auth(t))
      .send(body)
      .expect(status);

  const sheetOf = async (line: string) =>
    dataOf<Sheet>(
      await request(httpServer(app))
        .get(`/api/v1/order-items/${line}/results`)
        .set(auth(token))
        .expect(200),
    );

  const change = async (line: string, parameter: string, unit: string, status = 200, t = token) =>
    post(line, "/unit", { parameter, unit }, status, t);

  const typed = (code: string, value: string | null, more: Partial<Entered> = {}): Entered => ({
    testParameterId: parameters[code]?.id ?? "",
    value,
    ...more,
  });

  const row = (sheet: Sheet, code: string): SheetRow => {
    const found = sheet.rows.find((candidate) => candidate.parameter.code === code);
    if (!found) throw new Error(`no row for ${code}`);
    return found;
  };

  const stored = async (code: string) =>
    dataSource.getRepository(TestParameter).findOneByOrFail({ id: parameters[code]?.id ?? "" });

  const rangesOf = async (code: string) =>
    dataSource
      .getRepository(ReferenceRange)
      .find({ where: { testParameterId: parameters[code]?.id ?? "" }, order: { version: "ASC" } });

  describe("changing one", () => {
    it("offers the choices on the sheet, and answers with the new unit and range", async () => {
      // The specimen was drawn before the change, and is read against it all the same.
      const line = await order(cbc);
      const before = await sheetOf(line);
      expect(row(before, "HCT").unitChoices).toEqual(["%", "L/L"]);
      expect(row(before, "ANC").unitChoices).toEqual([]);

      const after = dataOf<Sheet>(await change(line, "HCT", "L/L"));
      expect(row(after, "HCT").parameter.unit).toBe("L/L");
      expect(row(after, "HCT").unitChoices).toEqual(["%", "L/L"]);
      expect(row(after, "HCT").referenceRange).toMatchObject({
        lowValue: "0.4000",
        highValue: "0.5000",
        criticalLow: "0.2000",
        criticalHigh: "0.6000",
      });
      expect(row(after, "HGB").parameter.unit).toBe("g/dL");
    });

    it("stays for the next patient, and flags what is typed for them", async () => {
      await change(await order(cbc), "HCT", "L/L");

      const line = await order(cbc);
      const sheet = dataOf<Sheet>(
        await post(line, "/submit", { values: [typed("HCT", "0.62"), typed("HGB", "15")] }),
      );
      expect(row(sheet, "HCT").result).toMatchObject({ unit: "L/L", flag: "CRITICAL_HIGH" });
      expect(row(sheet, "HGB").result?.flag).toBe("NORMAL");
    });

    it("leaves what is calculated from it as it was", async () => {
      const values = async () => {
        const line = await order(cbc);
        const sheet = await sheetOf(line);
        const inUnit = (code: string, first: string, second: string) =>
          typed(code, row(sheet, code).parameter.unit === unitOf[code] ? first : second);
        const done = dataOf<Sheet>(
          await post(line, "/submit", {
            values: [
              inUnit("WBC", "7.2", "7200"),
              inUnit("NEUT", "60", "0.6"),
              inUnit("HGB", "15", "150"),
              inUnit("HCT", "45", "0.45"),
            ],
          }),
        );
        return [row(done, "ANC").result, row(done, "MCHC").result];
      };
      const unitOf: Record<string, string> = { WBC: "10^3/uL", NEUT: "%", HGB: "g/dL", HCT: "%" };

      const [count, share] = await values();
      expect(count).toMatchObject({ value: "4320.0000", unit: "cells/uL", flag: "NORMAL" });
      expect(share).toMatchObject({ value: "33.3333", unit: "g/dL", flag: "NORMAL" });

      const line = await order(cbc);
      await change(line, "WBC", "cells/uL");
      await change(line, "NEUT", "fraction");
      await change(line, "HGB", "g/L");
      await change(line, "HCT", "L/L");
      const [sameCount, sameShare] = await values();
      expect(sameCount).toMatchObject({ value: "4320.0000", unit: "cells/uL", flag: "NORMAL" });
      expect(sameShare).toMatchObject({ value: "33.3333", unit: "g/dL", flag: "NORMAL" });

      // And one that is itself calculated answers in the unit chosen for it.
      await change(line, "MCHC", "g/L");
      const [, inLitres] = await values();
      expect(inLitres).toMatchObject({ value: "333.3333", unit: "g/L", flag: "NORMAL" });
    });

    it("moves the same thing in other tests, and only in the same specimen", async () => {
      await change(await order(cbc), "HGB", "g/L");
      await change(await order(cbc), "WBC", "cells/uL");

      expect((await stored("HB")).unit).toBe("g/L");
      expect((await rangesOf("HB")).at(-1)).toMatchObject({
        lowValue: "130.0000",
        effectiveTo: null,
      });
      // White cells in spinal fluid are another count altogether.
      expect((await stored("CSF")).unit).toBe("10^3/uL");
      expect(await rangesOf("CSF")).toHaveLength(1);
    });

    it("comes back to exactly what it was", async () => {
      const line = await order(cbc);
      const formulasBefore = [(await stored("MCHC")).formula, (await stored("ANC")).formula];

      await change(line, "HCT", "L/L");
      await change(line, "WBC", "cells/uL");
      expect((await stored("MCHC")).formula).not.toBe(formulasBefore[0]);
      await change(line, "HCT", "%");
      const back = dataOf<Sheet>(await change(line, "WBC", "10^3/uL"));

      expect([(await stored("MCHC")).formula, (await stored("ANC")).formula]).toEqual(
        formulasBefore,
      );
      expect(row(back, "HCT").referenceRange).toMatchObject({
        lowValue: "40.0000",
        highValue: "50.0000",
      });
      // One range in force, the older ones kept for the results that name them.
      const ranges = await rangesOf("HCT");
      expect(ranges.map((range) => range.version)).toEqual([1, 2, 3]);
      expect(ranges.filter((range) => range.effectiveTo === null)).toHaveLength(1);
    });

    it("changes nothing when the unit is the one it has", async () => {
      await change(await order(cbc), "HCT", "%");
      expect(await rangesOf("HCT")).toHaveLength(1);
    });

    it("refuses a unit it does not know, and a parameter that has no choice", async () => {
      const line = await order(cbc);
      expect(errorOf(await change(line, "HCT", "g/dL", 400)).message).toBe(
        "Haematocrit (PCV) can be entered in % or L/L.",
      );
      expect(errorOf(await change(line, "ANC", "10^3/uL", 400)).message).toMatch(/Settings/);
      expect(errorOf(await change(line, "NOPE", "%", 400)).message).toMatch(/no parameter/);
    });

    it("works with one database connection to be had", async () => {
      const line = await order(cbc);
      const sheet = dataOf<Sheet>(
        await withOneConnection(dataSource, () => change(line, "HGB", "g/L")),
      );
      expect(row(sheet, "HGB").parameter.unit).toBe("g/L");
    });
  });

  describe("what was already typed", () => {
    it("shows and saves a draft in the new unit", async () => {
      const [mine, other] = [await order(cbc), await order(cbc)];
      await post(other, "", { values: [typed("HCT", "45.3"), typed("HGB", "14")] });

      await change(mine, "HCT", "L/L");
      expect(row(await sheetOf(other), "HCT").result).toMatchObject({
        value: "0.4530",
        unit: "L/L",
        status: "DRAFT",
      });

      const sheet = dataOf<Sheet>(await post(other, "/submit", {}));
      expect(row(sheet, "HCT").result).toMatchObject({
        value: "0.4530",
        unit: "L/L",
        flag: "NORMAL",
      });
      expect(row(sheet, "MCHC").result?.value).toBe("30.9051");
    });

    it("refuses a number typed beside the old unit, on a sheet opened before", async () => {
      const [mine, other] = [await order(cbc), await order(cbc)];
      await post(other, "", { values: [typed("HGB", "14", { was: null, unit: "g/dL" })] });
      await change(mine, "HCT", "L/L");

      const values = [
        typed("HGB", "14", { was: "14.0000", unit: "g/dL" }),
        typed("HCT", "45", { was: null, unit: "%" }),
      ];
      for (const step of ["", "/submit"]) {
        const refused = await post(other, step, { values }, 409);
        expect(errorOf(refused).message).toBe(
          "Haematocrit (PCV) is now entered in L/L, not %. Nothing was saved.",
        );
      }
      expect(row(await sheetOf(other), "HCT").result?.value ?? null).toBeNull();

      // Read again and typed for the unit it shows, it goes through.
      await post(other, "/submit", {
        values: [values[0], typed("HCT", "0.45", { was: null, unit: "L/L" })],
      });
    });

    it("saves the rest of a sheet whose untouched value has changed unit", async () => {
      const [mine, other] = [await order(cbc), await order(cbc)];
      await post(other, "", { values: [typed("HCT", "45")] });
      await change(mine, "HCT", "L/L");

      const sheet = dataOf<Sheet>(
        await post(other, "", {
          values: [
            typed("HCT", "45.0000", { was: "45.0000", unit: "%" }),
            typed("HGB", "14", { was: null, unit: "g/dL" }),
          ],
        }),
      );
      expect(row(sheet, "HCT").result?.value).toBe("0.4500");
      expect(row(sheet, "HGB").result?.value).toBe("14.0000");
    });

    it("converts a result that was sent back after the change", async () => {
      const line = await order(cbc);
      await post(line, "/submit", { values: [typed("HCT", "45")] });
      await change(await order(cbc), "HCT", "L/L");
      await post(line, "/reject", { reason: "Check it" }, 200, verifierToken);

      expect(row(await sheetOf(line), "HCT").result).toMatchObject({
        value: "0.4500",
        unit: "L/L",
      });
      const again = dataOf<Sheet>(await post(line, "/submit", {}));
      expect(row(again, "HCT").result).toMatchObject({ value: "0.4500", flag: "NORMAL" });
    });
  });

  describe("what was already stated", () => {
    const verified = async (values: Entered[]) => {
      const line = await order(cbc);
      await post(line, "/submit", { values });
      await post(line, "/verify", {}, 200, verifierToken);
      return line;
    };

    it("keeps its own unit and its own range", async () => {
      const line = await verified([typed("HCT", "45")]);
      const before = row(await sheetOf(line), "HCT").result;
      await change(await order(cbc), "HCT", "L/L");

      const after = row(await sheetOf(line), "HCT").result;
      expect(after).toMatchObject({ value: "45.0000", unit: "%", status: "VERIFIED" });
      expect(after?.referenceRange).toMatchObject({ lowValue: "40.0000", highValue: "50.0000" });
      expect(after?.referenceRange?.id).toBe(before?.referenceRange?.id);
    });

    it("is amended in the new unit, and leaves alone what did not move", async () => {
      const line = await verified([
        typed("HGB", "15"),
        typed("HCT", "45"),
        typed("WBC", "7.2"),
        typed("NEUT", "60"),
      ]);
      await change(await order(cbc), "WBC", "cells/uL");
      await change(await order(cbc), "MCHC", "g/L");
      await change(await order(cbc), "HCT", "L/L");

      const refused = await post(
        line,
        "/amend",
        { reason: "Misread", values: [typed("HCT", "50", { unit: "%" })] },
        409,
      );
      expect(errorOf(refused).message).toMatch(/now entered in L\/L, not %/);

      const sheet = dataOf<Sheet>(
        await post(line, "/amend", {
          reason: "Misread",
          values: [typed("HCT", "0.5", { unit: "L/L" })],
        }),
      );
      expect(row(sheet, "HCT").result).toMatchObject({
        value: "0.5000",
        unit: "L/L",
        flag: "NORMAL",
        status: "SUBMITTED",
      });
      // Calculated from it, so it follows, in the unit it has now.
      expect(row(sheet, "MCHC").result).toMatchObject({
        value: "300.0000",
        unit: "g/L",
        flag: "LOW",
        status: "SUBMITTED",
      });
      // Not calculated from it. Its white cells are still stated in the old unit.
      expect(row(sheet, "ANC").result).toMatchObject({ value: "4320.0000", status: "VERIFIED" });
      expect(row(sheet, "WBC").result).toMatchObject({ value: "7.2000", unit: "10^3/uL" });
    });

    it("does not restate a calculated value for being written in another unit", async () => {
      const line = await verified([typed("HGB", "15"), typed("HCT", "50"), typed("WBC", "7")]);
      await change(await order(cbc), "MCHC", "g/L");

      const sheet = dataOf<Sheet>(
        await post(line, "/amend", { reason: "Recount", values: [typed("WBC", "7.5")] }),
      );
      expect(row(sheet, "MCHC").result).toMatchObject({
        value: "30.0000",
        unit: "g/dL",
        status: "VERIFIED",
      });
    });

    it("is compared with the next one in one unit", async () => {
      await verified([typed("HCT", "40")]);
      const line = await order(cbc);
      await change(line, "HCT", "L/L");
      expect(row(await sheetOf(line), "HCT").previous).toMatchObject({
        value: "0.4000",
        unit: "L/L",
      });

      const sheet = dataOf<Sheet>(await post(line, "/submit", { values: [typed("HCT", "0.5")] }));
      expect(row(sheet, "HCT").result?.deltaPercent).toBe("25.00");
    });
  });

  it("never flags a value in one unit against the range of the other", async () => {
    const lines = [await order(cbc), await order(cbc), await order(cbc), await order(cbc)];
    const other = await order(cbc);
    const units = ["L/L", "%", "L/L", "%"];

    for (const [index, line] of lines.entries()) {
      await post(line, "", { values: [typed("HCT", index % 2 === 0 ? "45" : "0.45")] });
      const [submitted] = await Promise.all([
        post(line, "/submit", {}),
        change(other, "HCT", units[index] ?? "%"),
      ]);
      expect(row(dataOf<Sheet>(submitted), "HCT").result?.flag).toBe("NORMAL");
    }
  });

  describe("who may, and where", () => {
    it("takes what entering results takes, and nothing more", async () => {
      const line = await order(cbc);
      const enters = await seedColleague(dataSource, passwords, alpha, "BENCH", [
        "result:read",
        "result:enter",
      ]);
      const reads = await seedColleague(dataSource, passwords, alpha, "READER", ["result:read"]);

      await change(line, "HCT", "L/L", 403, await login(reads.user.email, reads.password));
      await change(line, "HCT", "L/L", 200, await login(enters.user.email, enters.password));
    });

    it("never reaches another laboratory", async () => {
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const theirs = await seedTest(
        "Haemoglobin",
        "HB",
        await seedType("Whole blood", "EDTA", beta),
        beta,
      );
      const parameter = await seedParameter(theirs, "Haemoglobin", "HGB", "g/dL", ["13", "17"]);
      const line = await order(cbc);

      await change(line, "HGB", "g/L", 404, await login(beta.user.email, beta.password));
      await change(line, "HGB", "g/L");
      expect(
        (await dataSource.getRepository(TestParameter).findOneByOrFail({ id: parameter.id })).unit,
      ).toBe("g/dL");
    });
  });
});
