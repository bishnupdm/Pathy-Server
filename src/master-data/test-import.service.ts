import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import type { EntityManager } from "typeorm";

import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import {
  AGE_UNITS,
  PARAMETER_DATA_TYPES,
  REFERENCE_GENDERS,
  RESULT_TYPES,
} from "../database/entities/status.js";
import type { ParameterDataType, ResultType } from "../database/entities/status.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { parseCsv } from "./csv.js";
import { CODE_PATTERN } from "./dto/catalogue.dto.js";
import { Container } from "./entities/container.entity.js";
import { Department } from "./entities/department.entity.js";
import { SampleType } from "./entities/sample-type.entity.js";
import { TestParameterOption } from "./entities/test-parameter-option.entity.js";
import { TestParameter } from "./entities/test-parameter.entity.js";
import { Test } from "./entities/test.entity.js";
import { FormulaService } from "./formula.service.js";
import type { FormulaSibling } from "./formula.service.js";
import { ReferenceRangesService } from "./reference-ranges.service.js";
import type { ImportTestsDto } from "./dto/test-import.dto.js";
import type { CreateReferenceRangeDto } from "./dto/reference-range.dto.js";

/**
 * Bulk creation of tests, their parameters and their first reference ranges
 * (`docs/API.md` §12.1).
 *
 * ## Four decisions this file rests on
 *
 * **It creates; it never updates.** A code that already exists is reported,
 * not overwritten. Editing configuration the whole laboratory orders against,
 * in bulk, from a spreadsheet, is a different and far more dangerous
 * operation than adding to it, and nothing here should be mistaken for it.
 *
 * **Everything is referenced by code.** A department, sample type or
 * container is named by its code, never its id: a UUID cannot be typed into
 * a spreadsheet by the person who knows what the test is, and codes are
 * already unique per laboratory.
 *
 * **Nothing is written unless everything can be.** One transaction for the
 * whole submission. A half-applied catalogue — some tests with their ranges,
 * some without — is worse than a refused one, because the operator cannot
 * tell which half they are looking at, and the fix is to edit the file and
 * send it again.
 *
 * **Every failure carries the line it came from.** A bulk import whose
 * errors cannot be traced to a row in the operator's own file is not usable,
 * which is why `parseCsv` tracks lines and why the validation pass collects
 * issues rather than throwing at the first one. An operator fixing twelve
 * typos should learn about all twelve from one attempt.
 *
 * ## Why a clean report is still not written on a dry run
 *
 * `dryRun` runs every check and writes nothing. It cannot promise the apply
 * will succeed — another session may claim a code in between — but every
 * failure it can see without writing, it reports.
 */

export interface ImportIssue {
  /** 1-based line in the submitted text. Null when it cannot be attributed. */
  line: number | null;
  /** Where in the catalogue — `"CBC"`, `"CBC → HGB"`. Null for the file. */
  at: string | null;
  message: string;
}

export interface ImportReport {
  dryRun: boolean;
  /** Whether anything was written. False for a dry run, and for any failure. */
  applied: boolean;
  counts: { tests: number; parameters: number; options: number; referenceRanges: number };
  tests: { code: string; name: string; parameters: number; referenceRanges: number }[];
  issues: ImportIssue[];
  /**
   * Things the operator has to act on that do not stop the file being
   * written — currently one: a test imported with no specimen type.
   *
   * ## Why that is a warning and not an issue
   *
   * Such a test **cannot be ordered**: `OrdersService.resolveLines` refuses
   * an order containing it, the entry sheet refuses to open, and the
   * catalogue lists it as "Not configured". So the unsafe outcome is already
   * impossible, and refusing the import would buy no safety — it would only
   * force a laboratory to decide every specimen type before it can load a
   * price list, which is a legitimate order of work to do it in.
   *
   * It is reported rather than passed over because the import's standard is
   * that one attempt tells you everything about the file, and "these forty
   * tests cannot be ordered yet" is the most useful thing this response can
   * say.
   */
  warnings: ImportIssue[];
}

// --------------------------------------------------------------- source model

/**
 * What a submission says, before any of it is believed.
 *
 * Scalars are strings here whatever the format they arrived in, so that one
 * validation pass serves both CSV and JSON. Two passes would be two sets of
 * rules, and the day they disagreed a file would import through one format
 * and be refused through the other.
 */
interface SourceOption {
  line: number | null;
  value?: string;
  label?: string;
  displayOrder?: string;
}

interface SourceRange {
  line: number | null;
  gender?: string;
  ageMin?: string;
  ageMax?: string;
  ageUnit?: string;
  lowValue?: string;
  highValue?: string;
  criticalLow?: string;
  criticalHigh?: string;
}

interface SourceParameter {
  line: number | null;
  name?: string;
  code?: string;
  dataType?: string;
  unit?: string;
  displayOrder?: string;
  /** Explicit in JSON; in CSV it is a formula being present (§12.1). */
  isCalculated?: boolean;
  formula?: string;
  /** CSV only: the semicolon-separated cell, expanded during validation. */
  optionsText?: string;
  options: SourceOption[];
  ranges: SourceRange[];
}

interface SourceTest {
  line: number | null;
  name?: string;
  code?: string;
  description?: string;
  departmentCode?: string;
  /** "true"/"false" and the usual yes/no, 1/0 spellings; absent means true. */
  requiresSpecimen?: string;
  sampleTypeCode?: string;
  containerCode?: string;
  price?: string;
  turnaroundTime?: string;
  resultType?: string;
  method?: string;
  status?: string;
  parameters: SourceParameter[];
}

// -------------------------------------------------------------- planned model

interface PlannedParameter {
  name: string;
  code: string;
  dataType: ParameterDataType;
  unit: string | null;
  displayOrder: number;
  isCalculated: boolean;
  formula: string | null;
  options: { value: string; label: string | null; displayOrder: number }[];
  ranges: CreateReferenceRangeDto[];
}

interface PlannedTest {
  name: string;
  code: string;
  description: string | null;
  departmentId: string | null;
  requiresSpecimen: boolean;
  sampleTypeId: string | null;
  containerId: string | null;
  price: string | null;
  turnaroundTime: number | null;
  resultType: ResultType;
  method: string | null;
  status: "ACTIVE" | "INACTIVE";
  parameters: PlannedParameter[];
}

// ------------------------------------------------------------- CSV vocabulary

/**
 * Accepted CSV headers, keyed by the header with case and punctuation
 * removed — so `Test Name`, `test_name` and `TESTNAME` are one column.
 *
 * Several spellings map to one field because a laboratory's existing
 * spreadsheet is what gets uploaded, and "TAT" is what that column is
 * called. Unknown columns are refused rather than ignored, for the reason
 * `docs/API.md` §7 refuses unknown properties: a misspelt `parametercode`
 * that was quietly dropped would import a catalogue missing its parameters.
 */
const CSV_COLUMNS: Readonly<Record<string, string>> = {
  testname: "testName",
  testcode: "testCode",
  testdescription: "description",
  description: "description",
  resulttype: "resultType",
  method: "method",
  price: "price",
  turnaroundtime: "turnaroundTime",
  turnaround: "turnaroundTime",
  turnaroundminutes: "turnaroundTime",
  tat: "turnaroundTime",
  departmentcode: "departmentCode",
  department: "departmentCode",
  requiresspecimen: "requiresSpecimen",
  needsspecimen: "requiresSpecimen",
  specimenrequired: "requiresSpecimen",
  sampletypecode: "sampleTypeCode",
  sampletype: "sampleTypeCode",
  containercode: "containerCode",
  container: "containerCode",
  status: "status",
  parametername: "parameterName",
  parametercode: "parameterCode",
  datatype: "dataType",
  unit: "unit",
  displayorder: "displayOrder",
  formula: "formula",
  options: "options",
  gender: "gender",
  agemin: "ageMin",
  agemax: "ageMax",
  ageunit: "ageUnit",
  lowvalue: "lowValue",
  low: "lowValue",
  highvalue: "highValue",
  high: "highValue",
  criticallow: "criticalLow",
  criticalhigh: "criticalHigh",
};

/** Fields describing the test, which repeat across its rows. */
const TEST_FIELDS = [
  "name",
  "description",
  "departmentCode",
  "requiresSpecimen",
  "sampleTypeCode",
  "containerCode",
  "price",
  "turnaroundTime",
  "resultType",
  "method",
  "status",
] as const;

/** Fields describing the parameter, which repeat across its range rows. */
const PARAMETER_FIELDS = ["name", "dataType", "unit", "displayOrder", "formula"] as const;

/** A row publishes a range when it carries at least one bound. */
const RANGE_BOUNDS = ["lowValue", "highValue", "criticalLow", "criticalHigh"] as const;

const RANGE_FIELDS = ["gender", "ageMin", "ageMax", "ageUnit", ...RANGE_BOUNDS] as const;

/** Accepted JSON keys, so an unknown one can be named rather than ignored. */
const JSON_TEST_KEYS = new Set([
  "name",
  "code",
  "description",
  "departmentCode",
  "requiresSpecimen",
  "sampleTypeCode",
  "containerCode",
  "price",
  "turnaroundTime",
  "resultType",
  "method",
  "status",
  "parameters",
]);

const JSON_PARAMETER_KEYS = new Set([
  "name",
  "code",
  "dataType",
  "unit",
  "displayOrder",
  "isCalculated",
  "formula",
  "options",
  "referenceRanges",
]);

const JSON_OPTION_KEYS = new Set(["value", "label", "displayOrder"]);

const JSON_RANGE_KEYS = new Set([
  "gender",
  "ageMin",
  "ageMax",
  "ageUnit",
  "lowValue",
  "highValue",
  "criticalLow",
  "criticalHigh",
]);

// --------------------------------------------------------------------- limits

/** `tests.price` is `numeric(12,2)`; bounds are `numeric(14,4)`. */
const PRICE = /^\d+(\.\d{1,2})?$/;
const DECIMAL = /^-?\d+(\.\d{1,4})?$/;
const INTEGER = /^\d+$/;

const MAX_PRICE_DIGITS = 10;
const MAX_DECIMAL_DIGITS = 10;

@Injectable()
export class TestImportService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly formulas: FormulaService,
    private readonly ranges: ReferenceRangesService,
    private readonly dataSource: DataSource,
  ) {}

  async importTests(context: TenantContext, dto: ImportTestsDto): Promise<ImportReport> {
    const issues: ImportIssue[] = [];
    const warnings: ImportIssue[] = [];
    const dryRun = dto.dryRun ?? false;

    const source =
      dto.format === "CSV" ? readCsv(dto.content, issues) : readJson(dto.content, issues);

    if (source.length === 0 && issues.length === 0) {
      issues.push({ line: null, at: null, message: "The submission contains no tests." });
    }

    // Planned even when issues have already been found: an operator fixing a
    // file wants every problem in it, not the first one.
    const planned = await this.plan(context, source, issues, warnings);

    const report: ImportReport = {
      dryRun,
      applied: false,
      counts: {
        tests: planned.length,
        parameters: planned.reduce((total, test) => total + test.parameters.length, 0),
        options: planned.reduce(
          (total, test) =>
            total + test.parameters.reduce((sum, parameter) => sum + parameter.options.length, 0),
          0,
        ),
        referenceRanges: planned.reduce(
          (total, test) =>
            total + test.parameters.reduce((sum, parameter) => sum + parameter.ranges.length, 0),
          0,
        ),
      },
      tests: planned.map((test) => ({
        code: test.code,
        name: test.name,
        parameters: test.parameters.length,
        referenceRanges: test.parameters.reduce(
          (total, parameter) => total + parameter.ranges.length,
          0,
        ),
      })),
      issues,
      warnings,
    };

    if (issues.length > 0 || dryRun) return report;

    await this.write(context, planned);

    return { ...report, applied: true };
  }

  /**
   * Turn what the file says into what would be written, collecting every
   * reason it cannot be.
   *
   * The two reads this makes are the two things no amount of reading the file
   * can settle: whether the codes it references exist in this laboratory, and
   * whether the codes it defines are already taken.
   */
  private async plan(
    context: TenantContext,
    source: readonly SourceTest[],
    issues: ImportIssue[],
    warnings: ImportIssue[],
  ): Promise<PlannedTest[]> {
    const [departments, sampleTypes, containers, taken] = await Promise.all([
      this.resolveCodes(context, Department, source, "departmentCode"),
      this.resolveCodes(context, SampleType, source, "sampleTypeCode"),
      this.resolveCodes(context, Container, source, "containerCode"),
      this.existingTestCodes(context, source),
    ]);

    const planned: PlannedTest[] = [];
    const seen = new Map<string, number | null>();

    source.forEach((test, index) => {
      const at = test.code ?? `test ${String(index + 1)}`;
      const add = (message: string, line = test.line): void => {
        issues.push({ line, at, message });
      };
      const warn = (message: string, line = test.line): void => {
        warnings.push({ line, at, message });
      };

      const name = text(test.name, { max: 200 });
      const code = test.code;

      // Two causes, two messages: "needs a name" for a missing one is
      // actively misleading when the name is simply too long to store.
      if (test.name !== undefined && name === undefined) {
        add("The name is longer than 200 characters.");
      } else if (name === undefined) {
        add("A test needs a name.");
      }
      if (code === undefined || code === "") {
        add("A test needs a code.");
      } else if (!CODE_PATTERN.test(code)) {
        add(
          `"${code}" is not a valid code. Codes start with a letter or digit and contain only A-Z, 0-9, _ or -.`,
        );
      } else if (code.length > 50) {
        add(`"${code}" is longer than 50 characters.`);
      } else if (seen.has(code)) {
        const first = seen.get(code);
        add(
          `The code "${code}" is used twice in this file${first === null ? "" : `, first on line ${String(first)}`}.`,
        );
      } else if (taken.has(code)) {
        add(
          `A test with code "${code}" already exists in this laboratory. This import adds tests; it never overwrites one.`,
        );
      }

      if (code !== undefined && code !== "") seen.set(code, test.line);

      const resultType = oneOf(test.resultType, RESULT_TYPES, "QUANTITATIVE");
      if (resultType === undefined) {
        add(`"${test.resultType ?? ""}" is not a result type. Use ${RESULT_TYPES.join(", ")}.`);
      }

      const status = oneOf(test.status, ["ACTIVE", "INACTIVE"] as const, "ACTIVE");
      if (status === undefined) {
        add(`"${test.status ?? ""}" is not a status. Use ACTIVE or INACTIVE.`);
      }

      const price = test.price;
      if (price !== undefined) {
        if (!PRICE.test(price)) {
          add(
            `"${price}" is not a price. Use a non-negative decimal amount with at most two decimal places, such as 250.00.`,
          );
        } else if ((price.split(".")[0] ?? "").length > MAX_PRICE_DIGITS) {
          add(`"${price}" is too large a price.`);
        }
      }

      const turnaround = integer(test.turnaroundTime, { min: 1 });
      if (test.turnaroundTime !== undefined && turnaround === undefined) {
        add(`"${test.turnaroundTime}" is not a turnaround time. Use whole minutes, 1 or more.`);
      }

      const description = text(test.description, { max: 2000 });
      if (test.description !== undefined && description === undefined) {
        add("The description is longer than 2000 characters.");
      }

      const method = text(test.method, { max: 200 });
      if (test.method !== undefined && method === undefined) {
        add("The method is longer than 200 characters.");
      }

      const departmentId = this.reference(test.departmentCode, departments, "department", add);
      const sampleTypeId = this.reference(test.sampleTypeCode, sampleTypes, "sample type", add);
      const containerId = this.reference(test.containerCode, containers, "container", add);

      const requiresSpecimen = boolean(test.requiresSpecimen);
      if (test.requiresSpecimen !== undefined && requiresSpecimen === undefined) {
        add(
          `"${test.requiresSpecimen}" is not a yes or no. Use true or false for whether this ` +
            "test needs a specimen.",
        );
      }

      // **A warning, not an issue** — the reasoning is on `ImportReport.warnings`.
      // In short: such a test cannot be ordered, so nothing unsafe follows
      // from writing it, and refusing the file would force every specimen
      // type to be decided before a price list can be loaded.
      //
      // Saying `requiresSpecimen=false` is how a file declares a test that
      // genuinely needs no tube — a statement somebody made, which is the
      // whole distinction this column carries.
      if ((requiresSpecimen ?? true) && sampleTypeId === null) {
        warn(
          "No specimen type, so this test cannot be ordered until one is set. Add a " +
            "sampleType column naming one, or set requiresSpecimen to false if the test " +
            "genuinely needs no specimen.",
        );
      }

      const parameters = this.planParameters(test, at, issues);

      // A test that failed any of its own checks is still planned, so the
      // counts in the report describe the file rather than the subset that
      // happened to be well formed. Nothing is written while issues exist.
      planned.push({
        name: name ?? "",
        code: code ?? "",
        description: description ?? null,
        departmentId,
        requiresSpecimen: requiresSpecimen ?? true,
        sampleTypeId,
        containerId,
        price: price ?? null,
        turnaroundTime: turnaround ?? null,
        resultType: resultType ?? "QUANTITATIVE",
        method: method ?? null,
        status: status ?? "ACTIVE",
        parameters,
      });
    });

    return planned;
  }

  private planParameters(
    test: SourceTest,
    testAt: string,
    issues: ImportIssue[],
  ): PlannedParameter[] {
    const planned: PlannedParameter[] = [];
    const seen = new Map<string, number | null>();

    // Built before any formula is checked, because a formula may reference a
    // parameter defined further down the same file.
    test.parameters.forEach((parameter, index) => {
      const at = `${testAt} → ${parameter.code ?? `parameter ${String(index + 1)}`}`;
      const add = (message: string, line = parameter.line): void => {
        issues.push({ line, at, message });
      };

      const name = text(parameter.name, { max: 200 });
      const code = parameter.code;

      if (parameter.name !== undefined && name === undefined) {
        add("The name is longer than 200 characters.");
      } else if (name === undefined) {
        add("A parameter needs a name.");
      }
      if (code === undefined || code === "") {
        add("A parameter needs a code.");
      } else if (!CODE_PATTERN.test(code)) {
        add(
          `"${code}" is not a valid parameter code. Codes start with a letter or digit and contain only A-Z, 0-9, _ or -.`,
        );
      } else if (code.length > 50) {
        add(`"${code}" is longer than 50 characters.`);
      } else if (seen.has(code)) {
        const first = seen.get(code);
        add(
          `This test defines "${code}" twice${first === null ? "" : `, first on line ${String(first)}`}.`,
        );
      }

      if (code !== undefined && code !== "") seen.set(code, parameter.line);

      const formula = parameter.formula;
      // In CSV there is no column saying a parameter is derived: writing a
      // formula is what says so. That also makes the state the entry form
      // can produce by accident — a formula with the box unchecked —
      // unreachable from a file.
      const isCalculated = parameter.isCalculated ?? (formula !== undefined && formula !== "");

      const declaredType = oneOf(parameter.dataType, PARAMETER_DATA_TYPES, undefined);
      if (parameter.dataType !== undefined && declaredType === undefined) {
        add(`"${parameter.dataType}" is not a data type. Use ${PARAMETER_DATA_TYPES.join(", ")}.`);
      }

      // A derived value is arithmetic, so it can only be numeric — the
      // database enforces the same rule
      // (`ck_test_parameters_calculated_numeric`).
      if (isCalculated && declaredType !== undefined && declaredType !== "NUMERIC") {
        add(`A calculated parameter must be NUMERIC, not ${declaredType}.`);
      }

      const dataType = isCalculated ? "NUMERIC" : (declaredType ?? "NUMERIC");

      const unit = text(parameter.unit, { max: 50 });
      if (parameter.unit !== undefined && unit === undefined) {
        add("The unit is longer than 50 characters.");
      }

      const displayOrder = integer(parameter.displayOrder, { min: 0 });
      if (parameter.displayOrder !== undefined && displayOrder === undefined) {
        add(`"${parameter.displayOrder}" is not a display order. Use a whole number, 0 or more.`);
      }

      planned.push({
        name: name ?? "",
        code: code ?? "",
        dataType,
        unit: unit ?? null,
        // Absent, the file's own order is the intended print order — which is
        // what the person who wrote the file was expressing by its layout.
        displayOrder: displayOrder ?? index + 1,
        isCalculated,
        formula: null,
        options: this.planOptions(parameter, dataType, at, issues),
        ranges: this.planRanges(parameter, dataType, at, issues),
      });
    });

    // Formulas last, against the whole set the file defines.
    const siblings: FormulaSibling[] = planned.map((parameter) => ({
      code: parameter.code,
      dataType: parameter.dataType,
      isCalculated: parameter.isCalculated,
      formula: null,
    }));

    test.parameters.forEach((parameter, index) => {
      const target = planned[index];
      if (!target) return;

      const at = `${testAt} → ${parameter.code ?? `parameter ${String(index + 1)}`}`;
      const formula = parameter.formula;

      // The pairing of `isCalculated` and `formula` is restated here rather
      // than taken from `resolveParameterFormula`, because each failure has
      // to carry the line it came from and that method throws. The rules
      // about what a *valid formula* is are not restated: `validateAgainst`
      // is the only thing that decides those.
      if (!target.isCalculated) {
        if (formula !== undefined && formula !== "") {
          issues.push({
            line: parameter.line,
            at,
            message:
              "A formula was given for a parameter that is not marked as calculated. Remove the formula, or mark it calculated.",
          });
        }
        return;
      }

      if (formula === undefined || formula.trim() === "") {
        issues.push({
          line: parameter.line,
          at,
          message: "A calculated parameter needs a formula.",
        });
        return;
      }

      try {
        target.formula = this.formulas.validateAgainst(siblings, formula, { code: target.code });
      } catch (error) {
        issues.push({ line: parameter.line, at, message: messageOf(error) });
      }
    });

    return planned;
  }

  private planOptions(
    parameter: SourceParameter,
    dataType: ParameterDataType,
    at: string,
    issues: ImportIssue[],
  ): PlannedParameter["options"] {
    const source: readonly SourceOption[] =
      parameter.optionsText === undefined
        ? parameter.options
        : parameter.optionsText
            .split(";")
            .map((value) => value.trim())
            .filter((value) => value !== "")
            .map((value) => ({ line: parameter.line, value }));

    if (source.length === 0) return [];

    const add = (message: string, line: number | null): void => {
      issues.push({ line, at, message });
    };

    // The same rule the single-parameter route applies: options elsewhere
    // would be configuration nothing reads.
    if (dataType !== "OPTION") {
      add(
        `Options were given for a ${dataType} parameter; they apply only to OPTION.`,
        parameter.line,
      );
      return [];
    }

    const planned: PlannedParameter["options"] = [];
    const seen = new Set<string>();

    source.forEach((option, index) => {
      const value = text(option.value, { max: 100 });

      if (value === undefined) {
        add("An option needs a value of at most 100 characters.", option.line);
        return;
      }

      if (seen.has(value)) {
        add(`The option "${value}" is listed twice.`, option.line);
        return;
      }
      seen.add(value);

      const label = text(option.label, { max: 200 });
      if (option.label !== undefined && label === undefined) {
        add(`The label for "${value}" is longer than 200 characters.`, option.line);
      }

      const displayOrder = integer(option.displayOrder, { min: 0 });
      if (option.displayOrder !== undefined && displayOrder === undefined) {
        add(`"${option.displayOrder}" is not a display order.`, option.line);
      }

      planned.push({ value, label: label ?? null, displayOrder: displayOrder ?? index + 1 });
    });

    return planned;
  }

  private planRanges(
    parameter: SourceParameter,
    dataType: ParameterDataType,
    at: string,
    issues: ImportIssue[],
  ): CreateReferenceRangeDto[] {
    if (parameter.ranges.length === 0) return [];

    const add = (message: string, line: number | null): void => {
      issues.push({ line, at, message });
    };

    // Same argument as options on a non-OPTION parameter: a band on a value
    // that is never numeric is never compared against anything.
    if (dataType !== "NUMERIC") {
      add(
        `A reference range was given for a ${dataType} parameter; a range only interprets a NUMERIC value.`,
        parameter.line,
      );
      return [];
    }

    const planned: CreateReferenceRangeDto[] = [];

    for (const range of parameter.ranges) {
      const gender = oneOf(range.gender, REFERENCE_GENDERS, "ANY");
      if (gender === undefined) {
        add(
          `"${range.gender ?? ""}" is not a gender for a range. Use ${REFERENCE_GENDERS.join(", ")}.`,
          range.line,
        );
      }

      const ageUnit = oneOf(range.ageUnit, AGE_UNITS, "YEAR");
      if (ageUnit === undefined) {
        add(
          `"${range.ageUnit ?? ""}" is not an age unit. Use ${AGE_UNITS.join(", ")}.`,
          range.line,
        );
      }

      const ageMin = integer(range.ageMin, { min: 0 });
      if (range.ageMin !== undefined && ageMin === undefined) {
        add(
          `"${range.ageMin}" is not an age. Use a whole number of ${ageUnit ?? "YEAR"}s.`,
          range.line,
        );
      }

      const ageMax = integer(range.ageMax, { min: 0 });
      if (range.ageMax !== undefined && ageMax === undefined) {
        add(
          `"${range.ageMax}" is not an age. Use a whole number of ${ageUnit ?? "YEAR"}s.`,
          range.line,
        );
      }

      if (ageMin !== undefined && ageMax !== undefined && ageMin > ageMax) {
        add(`The age band ${String(ageMin)}–${String(ageMax)} runs backwards.`, range.line);
      }

      const bounds: Partial<Record<(typeof RANGE_BOUNDS)[number], string>> = {};

      for (const field of RANGE_BOUNDS) {
        const value = range[field];
        if (value === undefined) continue;

        if (!DECIMAL.test(value)) {
          add(
            `"${value}" is not a ${field} value. Use a decimal with at most four decimal places.`,
            range.line,
          );
          continue;
        }

        if ((value.replace("-", "").split(".")[0] ?? "").length > MAX_DECIMAL_DIGITS) {
          add(`"${value}" is too large a ${field} value.`, range.line);
          continue;
        }

        bounds[field] = value;
      }

      // Compared as scaled integers, never as JavaScript numbers: these are
      // NUMERIC values and a double is not what the database will store
      // (`docs/DATABASE.md` §2). The database refuses this pair anyway
      // (`ck_reference_ranges_value_order`); catching it here names the line.
      if (
        bounds.lowValue !== undefined &&
        bounds.highValue !== undefined &&
        scaled(bounds.lowValue) > scaled(bounds.highValue)
      ) {
        add(`The normal range ${bounds.lowValue}–${bounds.highValue} runs backwards.`, range.line);
      }

      planned.push({
        gender: gender ?? "ANY",
        ageUnit: ageUnit ?? "YEAR",
        ...(ageMin === undefined ? {} : { ageMin }),
        ...(ageMax === undefined ? {} : { ageMax }),
        ...bounds,
      });
    }

    return planned;
  }

  /** Resolve one referenced master-data code, reporting an unknown one. */
  private reference(
    code: string | undefined,
    known: Map<string, string>,
    label: string,
    add: (message: string) => void,
  ): string | null {
    if (code === undefined || code === "") return null;

    const id = known.get(code);
    if (id === undefined) {
      add(`No ${label} in this laboratory has the code "${code}".`);
      return null;
    }

    return id;
  }

  /**
   * Map the codes a submission references to ids, within this tenant.
   *
   * Scoped like every other read, so a code belonging to another laboratory
   * is simply not found — which is reported as an unknown code, never as a
   * record that exists elsewhere.
   */
  private async resolveCodes(
    context: TenantContext,
    entity: typeof Department | typeof SampleType | typeof Container,
    source: readonly SourceTest[],
    field: "departmentCode" | "sampleTypeCode" | "containerCode",
  ): Promise<Map<string, string>> {
    const codes = [
      ...new Set(
        source
          .map((test) => test[field])
          .filter((code): code is string => code !== undefined && code !== ""),
      ),
    ];

    if (codes.length === 0) return new Map();

    const rows = await this.repositories.for(entity, context).find({ where: { code: In(codes) } });

    return new Map(rows.map((row) => [row.code, row.id]));
  }

  private async existingTestCodes(
    context: TenantContext,
    source: readonly SourceTest[],
  ): Promise<Set<string>> {
    const codes = [
      ...new Set(
        source
          .map((test) => test.code)
          .filter((code): code is string => code !== undefined && code !== ""),
      ),
    ];

    if (codes.length === 0) return new Set();

    const rows = await this.repositories.for(Test, context).find({ where: { code: In(codes) } });

    return new Set(rows.map((row) => row.code));
  }

  /**
   * Write the whole catalogue, or none of it.
   *
   * Every write goes through the transaction's own manager, so the tests,
   * their parameters, their options and their ranges commit together. A
   * `supersede` on a different connection would commit independently of the
   * test it describes.
   */
  private async write(context: TenantContext, planned: readonly PlannedTest[]): Promise<void> {
    try {
      await this.dataSource.transaction(async (manager: EntityManager) => {
        for (const test of planned) {
          const row = await this.repositories.inTransaction(Test, context, manager).save({
            name: test.name,
            code: test.code,
            description: test.description,
            departmentId: test.departmentId,
            requiresSpecimen: test.requiresSpecimen,
            sampleTypeId: test.sampleTypeId,
            containerId: test.containerId,
            // Money as the string it arrived as. Nothing here parses it:
            // `numeric` is exact and a double is not (`docs/DATABASE.md` §2).
            ...(test.price === null ? {} : { price: test.price }),
            turnaroundTime: test.turnaroundTime,
            resultType: test.resultType,
            method: test.method,
            status: test.status,
          });

          for (const parameter of test.parameters) {
            const stored = await this.repositories
              .inTransaction(TestParameter, context, manager)
              .save({
                testId: row.id,
                name: parameter.name,
                code: parameter.code,
                dataType: parameter.dataType,
                unit: parameter.unit,
                displayOrder: parameter.displayOrder,
                isCalculated: parameter.isCalculated,
                formula: parameter.formula,
              });

            for (const option of parameter.options) {
              await this.repositories
                .inTransaction(TestParameterOption, context, manager)
                .save({ testParameterId: stored.id, ...option });
            }

            // Published through the one service that publishes a range, so
            // version numbering and `effective_from` are decided in a single
            // place (`docs/DATABASE.md` §13).
            for (const range of parameter.ranges) {
              await this.ranges.supersede(context, stored.id, range, manager);
            }
          }
        }
      });
    } catch (error) {
      // A code checked as free and taken before the write committed. Rare,
      // and a refusal rather than an overwrite is the only correct outcome.
      if (sqlStateOf(error) === SqlState.UNIQUE_VIOLATION) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message:
            "A code in this file was claimed while the import was running. Nothing was imported; validate it again.",
        });
      }
      throw error;
    }
  }
}

// ------------------------------------------------------------------ CSV reader

function normaliseHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * One CSV table into tests.
 *
 * Rows are grouped by test code, and within a test by parameter code, so one
 * flat table describes a tree: a test's rows repeat it, and each row may add
 * a parameter and a range. A **blank cell on a later row inherits** what the
 * test or parameter already says — which is how a person fills a spreadsheet
 * — while a cell that **disagrees** is an error rather than a silent winner.
 * Picking one of two prices is how a catalogue ends up billing the wrong
 * amount.
 */
function readCsv(content: string, issues: ImportIssue[]): SourceTest[] {
  const rows = parseCsv(content);
  const header = rows[0];

  if (!header) {
    issues.push({ line: null, at: null, message: "The file is empty." });
    return [];
  }

  const fields: (string | undefined)[] = [];
  const unknown: string[] = [];
  const present = new Set<string>();

  header.cells.forEach((cell, index) => {
    const key = normaliseHeader(cell);

    // A trailing empty header is what a spreadsheet leaves behind; it is not
    // a column anybody meant to add.
    if (key === "") return;

    const field = CSV_COLUMNS[key];
    if (field === undefined) {
      unknown.push(cell.trim());
      return;
    }

    if (present.has(field)) {
      issues.push({
        line: header.line,
        at: null,
        message: `The column "${cell.trim()}" repeats one already given.`,
      });
      return;
    }

    present.add(field);
    fields[index] = field;
  });

  if (unknown.length > 0) {
    issues.push({
      line: header.line,
      at: null,
      message: `Unrecognised column${unknown.length === 1 ? "" : "s"}: ${unknown
        .map((name) => `"${name}"`)
        .join(", ")}. Accepted columns are ${[...new Set(Object.values(CSV_COLUMNS))].join(", ")}.`,
    });
  }

  for (const required of ["testName", "testCode"]) {
    if (!present.has(required)) {
      issues.push({
        line: header.line,
        at: null,
        message: `The file has no ${required} column, so there is nothing to identify a test by.`,
      });
    }
  }

  if (issues.length > 0) return [];

  const tests: SourceTest[] = [];
  const byCode = new Map<string, SourceTest>();

  for (const row of rows.slice(1)) {
    if (row.cells.every((cell) => cell.trim() === "")) continue;

    if (row.cells.length > header.cells.length) {
      issues.push({
        line: row.line,
        at: null,
        message: `This row has ${String(row.cells.length)} values but the header has ${String(header.cells.length)} columns.`,
      });
      continue;
    }

    const cell = (field: string): string | undefined => {
      const index = fields.indexOf(field);
      if (index === -1) return undefined;
      const value = row.cells[index]?.trim();
      return value === undefined || value === "" ? undefined : value;
    };

    const testCode = cell("testCode")?.toUpperCase();
    if (testCode === undefined) {
      issues.push({
        line: row.line,
        at: null,
        message: "This row names no test code, so there is nothing to attach it to.",
      });
      continue;
    }

    let test = byCode.get(testCode);
    if (!test) {
      test = { line: row.line, code: testCode, parameters: [] };
      byCode.set(testCode, test);
      tests.push(test);
    }

    const label = `test "${testCode}"`;
    for (const field of TEST_FIELDS) {
      merge(test, field, cell(field === "name" ? "testName" : field), row.line, label, issues);
    }

    const parameterCode = cell("parameterCode")?.toUpperCase();
    const hasRange = RANGE_FIELDS.some((field) => cell(field) !== undefined);

    if (parameterCode === undefined) {
      if (cell("parameterName") !== undefined) {
        issues.push({
          line: row.line,
          at: label,
          message: "This row names a parameter but gives it no code.",
        });
      } else if (hasRange) {
        issues.push({
          line: row.line,
          at: label,
          message: "This row carries reference-range values but names no parameter.",
        });
      }
      continue;
    }

    let parameter = test.parameters.find((candidate) => candidate.code === parameterCode);
    if (!parameter) {
      parameter = { line: row.line, code: parameterCode, options: [], ranges: [] };
      test.parameters.push(parameter);
    }

    const parameterLabel = `parameter "${parameterCode}" of ${label}`;
    for (const field of PARAMETER_FIELDS) {
      merge(
        parameter,
        field,
        cell(field === "name" ? "parameterName" : field),
        row.line,
        parameterLabel,
        issues,
      );
    }
    merge(parameter, "optionsText", cell("options"), row.line, parameterLabel, issues);

    // A row publishes a range only when it carries a bound: a range with no
    // bounds interprets nothing.
    if (RANGE_BOUNDS.some((field) => cell(field) !== undefined)) {
      parameter.ranges.push({
        line: row.line,
        gender: cell("gender")?.toUpperCase(),
        ageMin: cell("ageMin"),
        ageMax: cell("ageMax"),
        ageUnit: cell("ageUnit")?.toUpperCase(),
        lowValue: cell("lowValue"),
        highValue: cell("highValue"),
        criticalLow: cell("criticalLow"),
        criticalHigh: cell("criticalHigh"),
      });
    } else if (RANGE_FIELDS.some((field) => cell(field) !== undefined)) {
      // Said who the range is for and then gave no values. Reported rather
      // than dropped: an operator who filled in the gender column meant to
      // publish a range, and silently importing the parameter without one
      // is how a laboratory discovers the omission from a report with no
      // normal band on it.
      issues.push({
        line: row.line,
        at: parameterLabel,
        message:
          "This row gives a gender or age band but no reference-range values, so it would publish no range.",
      });
    }
  }

  return tests;
}

/** Blank inherits; a different value is a contradiction, not an update. */
function merge<T extends object>(
  target: T,
  field: keyof T & string,
  value: string | undefined,
  line: number | null,
  label: string,
  issues: ImportIssue[],
): void {
  if (value === undefined) return;

  const existing: unknown = target[field];

  if (typeof existing !== "string") {
    (target as Record<string, unknown>)[field] = value;
    return;
  }

  if (existing !== value) {
    issues.push({
      line,
      at: label,
      message: `${field} is "${value}" on this row and "${existing}" on an earlier row of the same ${label}.`,
    });
  }
}

// ----------------------------------------------------------------- JSON reader

function readJson(content: string, issues: ImportIssue[]): SourceTest[] {
  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch (error) {
    issues.push({
      line: null,
      at: null,
      message: `The JSON could not be read: ${messageOf(error)}`,
    });
    return [];
  }

  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.tests)
      ? parsed.tests
      : undefined;

  if (!list) {
    issues.push({
      line: null,
      at: null,
      message: 'Expected an array of tests, or an object with a "tests" array.',
    });
    return [];
  }

  return list.map((entry, index) => readJsonTest(entry, index, issues));
}

function readJsonTest(entry: unknown, index: number, issues: ImportIssue[]): SourceTest {
  const at = `test ${String(index + 1)}`;

  if (!isRecord(entry)) {
    issues.push({ line: null, at, message: "Each test must be an object." });
    return { line: null, parameters: [] };
  }

  reportUnknownKeys(entry, JSON_TEST_KEYS, at, issues);

  const scalar = (key: string): string | undefined => jsonScalar(entry[key], key, at, issues);
  const code = scalar("code")?.toUpperCase();

  const parameters = Array.isArray(entry.parameters)
    ? entry.parameters.map((parameter, position) =>
        readJsonParameter(parameter, position, code ?? at, issues),
      )
    : [];

  if (entry.parameters !== undefined && !Array.isArray(entry.parameters)) {
    issues.push({ line: null, at: code ?? at, message: "parameters must be an array." });
  }

  return {
    line: null,
    code,
    name: scalar("name"),
    description: scalar("description"),
    departmentCode: scalar("departmentCode")?.toUpperCase(),
    requiresSpecimen: scalar("requiresSpecimen"),
    sampleTypeCode: scalar("sampleTypeCode")?.toUpperCase(),
    containerCode: scalar("containerCode")?.toUpperCase(),
    price: scalar("price"),
    turnaroundTime: scalar("turnaroundTime"),
    resultType: scalar("resultType")?.toUpperCase(),
    method: scalar("method"),
    status: scalar("status")?.toUpperCase(),
    parameters,
  };
}

function readJsonParameter(
  entry: unknown,
  index: number,
  testAt: string,
  issues: ImportIssue[],
): SourceParameter {
  const at = `${testAt} → parameter ${String(index + 1)}`;

  if (!isRecord(entry)) {
    issues.push({ line: null, at, message: "Each parameter must be an object." });
    return { line: null, options: [], ranges: [] };
  }

  reportUnknownKeys(entry, JSON_PARAMETER_KEYS, at, issues);

  const scalar = (key: string): string | undefined => jsonScalar(entry[key], key, at, issues);

  let isCalculated: boolean | undefined;
  if (entry.isCalculated !== undefined) {
    if (typeof entry.isCalculated === "boolean") {
      isCalculated = entry.isCalculated;
    } else {
      issues.push({ line: null, at, message: "isCalculated must be true or false." });
    }
  }

  return {
    line: null,
    code: scalar("code")?.toUpperCase(),
    name: scalar("name"),
    dataType: scalar("dataType")?.toUpperCase(),
    unit: scalar("unit"),
    displayOrder: scalar("displayOrder"),
    isCalculated,
    formula: scalar("formula"),
    options: readJsonOptions(entry.options, at, issues),
    ranges: readJsonRanges(entry.referenceRanges, at, issues),
  };
}

function readJsonOptions(value: unknown, at: string, issues: ImportIssue[]): SourceOption[] {
  if (value === undefined) return [];

  if (!Array.isArray(value)) {
    issues.push({ line: null, at, message: "options must be an array." });
    return [];
  }

  return value.map((entry) => {
    // A bare string is the natural way to write a list of allowed values.
    if (typeof entry === "string") return { line: null, value: entry };

    if (!isRecord(entry)) {
      issues.push({ line: null, at, message: "Each option must be a string or an object." });
      return { line: null };
    }

    reportUnknownKeys(entry, JSON_OPTION_KEYS, at, issues);

    return {
      line: null,
      value: jsonScalar(entry.value, "value", at, issues),
      label: jsonScalar(entry.label, "label", at, issues),
      displayOrder: jsonScalar(entry.displayOrder, "displayOrder", at, issues),
    };
  });
}

function readJsonRanges(value: unknown, at: string, issues: ImportIssue[]): SourceRange[] {
  if (value === undefined) return [];

  if (!Array.isArray(value)) {
    issues.push({ line: null, at, message: "referenceRanges must be an array." });
    return [];
  }

  return value.map((entry) => {
    if (!isRecord(entry)) {
      issues.push({ line: null, at, message: "Each reference range must be an object." });
      return { line: null };
    }

    reportUnknownKeys(entry, JSON_RANGE_KEYS, at, issues);

    const scalar = (key: string): string | undefined => jsonScalar(entry[key], key, at, issues);

    return {
      line: null,
      gender: scalar("gender")?.toUpperCase(),
      ageMin: scalar("ageMin"),
      ageMax: scalar("ageMax"),
      ageUnit: scalar("ageUnit")?.toUpperCase(),
      lowValue: scalar("lowValue"),
      highValue: scalar("highValue"),
      criticalLow: scalar("criticalLow"),
      criticalHigh: scalar("criticalHigh"),
    };
  });
}

/**
 * A JSON scalar as the text the validation pass expects.
 *
 * A number is accepted and stringified rather than refused: `"price": 300`
 * is what a hand-written file says, and `String(300)` is exactly the digits
 * it meant. It never becomes a JavaScript number on the way to a NUMERIC
 * column — it is already text, and stays text (`docs/DATABASE.md` §2).
 */
function jsonScalar(
  value: unknown,
  key: string,
  at: string,
  issues: ImportIssue[],
): string | undefined {
  if (value === undefined || value === null) return undefined;

  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
  }

  // Integers and plain decimals only. An exponent or a non-finite value is
  // not something a laboratory meant to write.
  if (typeof value === "number" && Number.isFinite(value)) {
    const text = String(value);
    if (!text.includes("e") && !text.includes("E")) return text;
  }

  // A JSON file writes a yes-or-no as a boolean, not as the string "false".
  // Carried through as text because every cell in this parser is text by the
  // time it is validated — the CSV path has no other option — and one
  // representation means one validator.
  if (typeof value === "boolean") return String(value);

  issues.push({ line: null, at, message: `${key} must be text, a number or true/false.` });
  return undefined;
}

function reportUnknownKeys(
  entry: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  at: string,
  issues: ImportIssue[],
): void {
  const unknown = Object.keys(entry).filter((key) => !allowed.has(key));

  if (unknown.length === 0) return;

  issues.push({
    line: null,
    at,
    message: `Unrecognised field${unknown.length === 1 ? "" : "s"}: ${unknown
      .map((key) => `"${key}"`)
      .join(", ")}.`,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ------------------------------------------------------------------- scalars

function text(value: string | undefined, limits: { max: number }): string | undefined {
  if (value === undefined) return undefined;

  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > limits.max) return undefined;

  return trimmed;
}

function integer(value: string | undefined, limits: { min: number }): number | undefined {
  if (value === undefined || !INTEGER.test(value)) return undefined;

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < limits.min) return undefined;

  return parsed;
}

/**
 * A yes-or-no cell, or `undefined` when it is neither.
 *
 * Generous about spelling because a spreadsheet produces all of these from
 * the same intent: a checkbox exports as TRUE, a hand-typed column says
 * "yes", and a numeric one says 1. Undefined means the column was absent,
 * which the caller reads as its own default rather than as false — the
 * difference between "nobody said" and "somebody said no" is the whole
 * point of the column this feeds.
 */
function boolean(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;

  const normalised = value.trim().toLowerCase();
  if (["true", "yes", "y", "1"].includes(normalised)) return true;
  if (["false", "no", "n", "0"].includes(normalised)) return false;

  return undefined;
}

function oneOf<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  fallback: T | undefined,
): T | undefined {
  if (value === undefined) return fallback;

  const upper = value.toUpperCase();
  return allowed.find((candidate) => candidate === upper);
}

/**
 * A decimal string as an exact scaled integer, for comparison only.
 *
 * Four decimal places, matching `numeric(14,4)`. Through `BigInt` rather
 * than `Number`, for the same reason the browser's running total uses
 * integer paise: a double cannot hold these values exactly, and a bound
 * compared wrongly is a reference range that silently flags the wrong
 * results.
 */
function scaled(value: string): bigint {
  const negative = value.startsWith("-");
  const [whole = "0", fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const digits = `${whole}${fraction.padEnd(4, "0")}`;

  return BigInt(negative ? `-${digits}` : digits);
}

function messageOf(error: unknown): string {
  if (error instanceof BadRequestException) {
    const response = error.getResponse();
    if (isRecord(response) && typeof response.message === "string") return response.message;
  }

  return error instanceof Error ? error.message : "Invalid value.";
}
