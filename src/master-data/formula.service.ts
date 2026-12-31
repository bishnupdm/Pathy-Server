import { BadRequestException, Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { sqlStateOf } from "../common/db/sql-state.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import type { ParameterDataType } from "../database/entities/status.js";
import { TestParameter } from "./entities/test-parameter.entity.js";
import { powerOfTen, powerWritten } from "./unit-choices.js";

/**
 * Calculated test parameters — the A:G ratio, LDL by Friedewald, eGFR
 * (docs/PHASES.md Phase 11.1).
 *
 * ## The rule this file exists to keep
 *
 * **A formula is evaluated by the database, over NUMERIC, never in
 * JavaScript.** JavaScript has one numeric type and it is a double, so
 * `0.1 + 0.2` is not `0.3` and a laboratory value computed through it is
 * wrong in a way nobody can see on screen (docs/DATABASE.md §2). PostgreSQL
 * NUMERIC is exact decimal arithmetic, so the expression is handed to the
 * database and the result comes back as a string, exactly as every other
 * NUMERIC in this system does.
 *
 * ## Why parameters are referenced in brackets
 *
 * A formula names other parameters of the same test by their **code**,
 * wrapped in square brackets: `([ALB] / ([TP] - [ALB]))`.
 *
 * Bare codes were the obvious alternative and they are ambiguous twice
 * over. A code may start with a digit (`17OH`), so `17OH` and the number
 * `17` cannot be told apart by a tokeniser; and a code may contain a hyphen
 * (`17-OH`), which is also the subtraction operator, so `TP-ALB` could be
 * one parameter or two minus each other. Brackets remove both questions,
 * and they make a formula readable to the person maintaining it.
 *
 * ## Why the SQL is safe to build as a string
 *
 * The expression is parsed into tokens first, and **only tokens survive**.
 * Operators and parentheses are re-emitted from a fixed vocabulary; numbers
 * and parameter values are never emitted at all, they become bind
 * parameters. Nothing the user typed reaches the query text, so there is no
 * injection surface even though the SQL is assembled at runtime.
 *
 * Numbers are bound rather than inlined for a second reason: SQL integer
 * division truncates, so an inlined `1/2` is `0` where a bound
 * `CAST($1 AS numeric) / CAST($2 AS numeric)` is `0.5`.
 */

/**
 * What a formula is checked against: the other parameters of its own test.
 *
 * Structural rather than `TestParameter`, because they do not always exist
 * as rows yet. A bulk import validates a formula against the parameters in
 * the submitted file, inside the transaction that is still writing them, and
 * a DB read there would see none of them (`docs/API.md` §12).
 *
 * `id` is therefore optional, and every comparison against it has to be
 * guarded — two absent ids are not the same parameter.
 */
export interface FormulaSibling {
  id?: string;
  code: string;
  dataType: ParameterDataType;
  isCalculated: boolean;
  formula: string | null;
}

/** What a parsed formula is made of. Nothing else is representable. */
type Token =
  | { kind: "ref"; code: string }
  | { kind: "number"; literal: string }
  | { kind: "operator"; symbol: "+" | "-" | "*" | "/" }
  | { kind: "paren"; symbol: "(" | ")" };

/** `division_by_zero`. A formula that divides by nothing has no value. */
const DIVISION_BY_ZERO = "22012";

/**
 * One token, anchored at the current position.
 *
 * The alternatives are ordered so the longest wins: a bracketed reference
 * is tried before anything could mistake its contents for an operator.
 */
const TOKEN = /\s*(?:(\[[^\]]*\])|(\d+(?:\.\d+)?)|([+\-*/])|([()]))/y;

/** The code alphabet, matching `CODE_PATTERN` in `catalogue.dto.ts`. */
const REFERENCE_CODE = /^[A-Z0-9][A-Z0-9_-]*$/;

@Injectable()
export class FormulaService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly repositories: TenantRepositoryFactory,
  ) {}

  /**
   * Parse and structurally validate a formula.
   *
   * Returns the codes it references, in first-seen order. Throws for
   * anything that is not a well-formed arithmetic expression — an unknown
   * character, an unbalanced bracket, a dangling operator.
   */
  parse(formula: string): { tokens: Token[]; references: string[] } {
    const tokens = tokenise(formula);
    // A full parse, not a bracket count: `1 + * 2` balances and means
    // nothing, and the SQL it would produce is a syntax error at the worst
    // possible moment — while somebody is verifying a patient's result.
    assertWellFormed(formula, tokens);

    const references: string[] = [];
    for (const token of tokens) {
      if (token.kind === "ref" && !references.includes(token.code)) references.push(token.code);
    }

    return { tokens, references };
  }

  /**
   * Check a formula against the test it belongs to, and return it
   * normalised.
   *
   * Every referenced code must be another parameter of the **same test**,
   * must be `NUMERIC`, and must not lead back to the parameter being saved.
   * A cycle is checked across the whole test rather than just one hop: A
   * depending on B depending on A would otherwise be accepted and then hang
   * or recurse forever at evaluation time.
   */
  async validateForTest(
    context: TenantContext,
    testId: string,
    formula: string,
    options: { parameterId?: string; code?: string } = {},
  ): Promise<string> {
    const siblings = await this.repositories
      .for(TestParameter, context)
      .find({ where: { testId } });

    return this.validateAgainst(siblings, formula, options);
  }

  /**
   * The same check, against a given set of parameters rather than a stored
   * test.
   *
   * This is where the rules actually live; `validateForTest` is it plus the
   * read that loads the test's own parameters. Split out so a bulk import can
   * apply exactly these rules to parameters that are still only rows in a
   * file — the alternative being a second, drifting copy of them, which is
   * what `docs/PHASES.md` Phase 11.1 forbids for the evaluator and the same
   * argument covers the validator.
   */
  validateAgainst(
    siblings: readonly FormulaSibling[],
    formula: string,
    options: { parameterId?: string; code?: string } = {},
  ): string {
    const { tokens, references } = this.parse(formula);

    const byCode = new Map(siblings.map((parameter) => [parameter.code, parameter]));

    // Before the codes are resolved, not after: on a create the parameter
    // has no row yet, so referencing its own code looks like referencing a
    // code that does not exist and would be reported as that.
    if (options.code !== undefined && references.includes(options.code)) {
      throw this.invalid(`"${options.code}" cannot be calculated from itself.`);
    }

    for (const code of references) {
      const referenced = byCode.get(code);

      if (!referenced) {
        throw this.invalid(
          `"${code}" is not a parameter of this test. A formula may only reference the test's own parameters, by code.`,
        );
      }

      if (referenced.dataType !== "NUMERIC") {
        throw this.invalid(
          `"${code}" has data type ${referenced.dataType}. A formula can only be computed from NUMERIC parameters.`,
        );
      }

      if (options.parameterId !== undefined && referenced.id === options.parameterId) {
        throw this.invalid(`"${code}" cannot be calculated from itself.`);
      }
    }

    this.assertNoCycle(siblings, references, options);

    return normalise(tokens);
  }

  /**
   * Settle what a parameter's `is_calculated` / `formula` pair should
   * become, validating the formula if there is one.
   *
   * The two fields are one fact stated twice and a CHECK constraint refuses
   * to hold them apart, so this resolves them together rather than letting
   * a partial update produce a row the database will reject with a
   * constraint name nobody can act on.
   *
   * `current` is the stored row on an update, absent on a create.
   *
   * `siblings` overrides where the formula's references are resolved from.
   * An import passes the parameters in its own file, because the test it is
   * writing has none stored yet.
   */
  async resolveParameterFormula(
    context: TenantContext,
    testId: string,
    patch: { isCalculated?: boolean; formula?: string; code?: string },
    current?: TestParameter,
    siblings?: readonly FormulaSibling[],
  ): Promise<{ isCalculated: boolean; formula: string | null }> {
    const isCalculated = patch.isCalculated ?? current?.isCalculated ?? false;
    const formula = patch.formula ?? current?.formula ?? undefined;

    if (!isCalculated) {
      if (patch.formula !== undefined && patch.formula !== "") {
        throw this.invalid(
          "A formula was given for a parameter that is not marked as calculated. Set isCalculated, or remove the formula.",
        );
      }

      return { isCalculated: false, formula: null };
    }

    if (formula === undefined || formula.trim() === "") {
      throw this.invalid("A calculated parameter needs a formula.");
    }

    const options = { parameterId: current?.id, code: patch.code ?? current?.code };

    return {
      isCalculated: true,
      formula: siblings
        ? this.validateAgainst(siblings, formula, options)
        : await this.validateForTest(context, testId, formula, options),
    };
  }

  /**
   * Refuse a change that would leave another parameter's formula dangling.
   *
   * Deleting a referenced parameter, or changing one away from `NUMERIC`,
   * breaks every formula that reads it. The database cannot see this — the
   * reference is a code inside a text column, not a foreign key — so it is
   * checked here, where the alternative is a formula that fails at result
   * entry with a patient waiting.
   */
  async assertNotDependedOn(
    context: TenantContext,
    parameter: TestParameter,
    change: string,
  ): Promise<void> {
    const siblings = await this.repositories
      .for(TestParameter, context)
      .find({ where: { testId: parameter.testId } });

    const dependents = siblings.filter(
      (sibling) =>
        sibling.id !== parameter.id &&
        sibling.isCalculated &&
        sibling.formula !== null &&
        this.parse(sibling.formula).references.includes(parameter.code),
    );

    if (dependents.length === 0) return;

    const names = dependents.map((dependent) => `"${dependent.name}"`).join(", ");

    throw this.invalid(
      `${parameter.name} cannot be ${change}: ${names} ${dependents.length === 1 ? "is" : "are"} calculated from it.`,
    );
  }

  /**
   * The same formula, once what it reads or what it answers in has moved by a
   * power of ten (`UnitsService`).
   *
   * `inputs` says how far each parameter's values moved, by code, and `own` how
   * far the answer has to. `[HCT]` that is now in L/L becomes `([HCT] * 100)`,
   * and moving it back leaves `[HCT]` again: a power of ten already standing
   * there is combined with, never piled on, so changing a unit to and fro does
   * not grow the formula.
   */
  rescale(formula: string, inputs: ReadonlyMap<string, number>, own: number): string {
    const { tokens, references } = this.parse(formula);
    if (own === 0 && !references.some((code) => inputs.has(code))) return formula;

    const scaled: Token[] = [];
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index] as Token;
      const power = token.kind === "ref" ? (inputs.get(token.code) ?? 0) : 0;
      if (power === 0) {
        scaled.push(token);
        continue;
      }

      const alone = isSymbol(tokens[index - 1], "(") && isSymbol(tokens[index + 3], ")");
      const standing = alone ? powerAfter(tokens, index + 1) : null;
      if (standing !== null) {
        scaled.pop();
        index += 3;
      }
      const factor = (standing ?? 0) - power;
      scaled.push(...(factor === 0 ? [token] : bracketed([token, ...times(factor)])));
    }

    if (own === 0) return normalise(scaled);

    // The whole answer, already multiplied at the end: `( … ) * 100`.
    const standing = powerAfter(scaled, scaled.length - 2);
    const inner = standing === null ? scaled : scaled.slice(0, -2);
    const whole = isOneFactor(inner);
    const factor = own + (whole ? (standing ?? 0) : 0);
    const body = whole ? inner : bracketed(scaled);

    return normalise(factor === 0 ? body : [...body, ...times(factor)]);
  }

  /**
   * Evaluate a formula against measured values, in PostgreSQL, over NUMERIC.
   *
   * `values` maps a parameter code to what was measured, as a **string** —
   * the same representation NUMERIC crosses every other boundary in. A code
   * that is absent or null makes the whole expression null: a derived value
   * computed from a missing input is not a value.
   *
   * Returns the result as a string, or null when it cannot be computed.
   */
  async evaluate(
    formula: string,
    values: Readonly<Record<string, string | null | undefined>>,
    manager?: EntityManager,
  ): Promise<string | null> {
    const { tokens } = this.parse(formula);

    const bindings: (string | null)[] = [];
    const expression = tokens
      .map((token) => {
        switch (token.kind) {
          case "ref": {
            const value = values[token.code];
            bindings.push(value ?? null);
            return `CAST($${String(bindings.length)} AS numeric)`;
          }
          case "number": {
            bindings.push(token.literal);
            return `CAST($${String(bindings.length)} AS numeric)`;
          }
          // Operators and parentheses come from the token's own fixed
          // vocabulary, never from the input text.
          case "operator":
          case "paren":
            return token.symbol;
        }
      })
      .join(" ");

    const runner = manager ?? this.dataSource.manager;

    try {
      const rows = await runner.query<{ value: string | null }[]>(
        `SELECT (${expression})::numeric AS value`,
        bindings,
      );

      return rows[0]?.value ?? null;
    } catch (error) {
      // A zero denominator is ordinary laboratory data, not a fault: an A:G
      // ratio with no globulin simply has no value. Anything else is a real
      // failure and must not be swallowed.
      if (sqlStateOf(error) === DIVISION_BY_ZERO) return null;
      throw error;
    }
  }

  /**
   * Refuse a formula that would eventually depend on itself.
   *
   * Walks the calculated parameters of the test, following each one's
   * references, and stops if the walk reaches the parameter being saved.
   * The parameter's own formula is the one under test, so it is taken from
   * the request rather than from the row that may not exist yet.
   */
  private assertNoCycle(
    siblings: readonly FormulaSibling[],
    references: readonly string[],
    options: { parameterId?: string; code?: string },
  ): void {
    const byCode = new Map(siblings.map((parameter) => [parameter.code, parameter]));
    const seen = new Set<string>();
    const queue = [...references];

    while (queue.length > 0) {
      const code = queue.shift();
      if (code === undefined || seen.has(code)) continue;
      seen.add(code);

      const parameter = byCode.get(code);
      if (!parameter) continue;

      // Both comparisons are guarded: an imported parameter has no id yet,
      // and `undefined === undefined` would read as "this is the same
      // parameter" for every one of them.
      if (
        (options.parameterId !== undefined && parameter.id === options.parameterId) ||
        (options.code !== undefined && parameter.code === options.code)
      ) {
        throw this.invalid(
          `This formula depends on itself through "${code}". A calculated parameter cannot be part of a cycle.`,
        );
      }

      if (parameter.isCalculated && parameter.formula) {
        // A stored formula was validated when it was saved, so it parses.
        queue.push(...this.parse(parameter.formula).references);
      }
    }
  }

  private invalid(message: string): BadRequestException {
    return new BadRequestException({ code: ApiErrorCode.VALIDATION_FAILED, message });
  }
}

/** Split the text into tokens, rejecting anything not in the vocabulary. */
function tokenise(formula: string): Token[] {
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;

  let position = 0;

  while (position < formula.length) {
    TOKEN.lastIndex = position;
    const match = TOKEN.exec(formula);

    if (!match) {
      // Trailing whitespace is not a token but is not an error either.
      if (formula.slice(position).trim() === "") break;

      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: `The formula contains something that is not a number, an operator or a [PARAMETER] reference, at "${formula.slice(position, position + 12)}".`,
      });
    }

    position = TOKEN.lastIndex;
    const [, reference, number, operator, paren] = match;

    if (reference !== undefined) {
      const code = reference.slice(1, -1).trim().toUpperCase();

      if (!REFERENCE_CODE.test(code)) {
        throw new BadRequestException({
          code: ApiErrorCode.VALIDATION_FAILED,
          message: `"${reference}" is not a parameter code. Codes start with a letter or digit and contain only A-Z, 0-9, _ or -.`,
        });
      }

      tokens.push({ kind: "ref", code });
    } else if (number !== undefined) {
      tokens.push({ kind: "number", literal: number });
    } else if (operator !== undefined) {
      tokens.push({ kind: "operator", symbol: operator as "+" | "-" | "*" | "/" });
    } else if (paren !== undefined) {
      tokens.push({ kind: "paren", symbol: paren as "(" | ")" });
    }
  }

  if (tokens.length === 0) {
    throw new BadRequestException({
      code: ApiErrorCode.VALIDATION_FAILED,
      message: "A calculated parameter needs a formula.",
    });
  }

  return tokens;
}

/**
 * Recursive-descent check that the tokens form an arithmetic expression.
 *
 * Grammar, smallest that covers what a laboratory formula needs:
 *
 * ```text
 * expression := term (("+" | "-") term)*
 * term       := factor (("*" | "/") factor)*
 * factor     := ("-")? (number | reference | "(" expression ")")
 * ```
 *
 * Precedence is PostgreSQL's own, so the tokens are re-emitted in their
 * original order and the database applies it. This walk exists to prove the
 * expression is well formed, not to reorder it.
 */
function assertWellFormed(formula: string, tokens: readonly Token[]): void {
  let index = 0;

  const fail = (reason: string): never => {
    throw new BadRequestException({
      code: ApiErrorCode.VALIDATION_FAILED,
      message: `"${formula.trim()}" is not a valid formula: ${reason}`,
    });
  };

  const peek = (): Token | undefined => tokens[index];

  const expression = (): void => {
    term();
    for (;;) {
      const token = peek();
      if (token?.kind === "operator" && (token.symbol === "+" || token.symbol === "-")) {
        index += 1;
        term();
        continue;
      }
      return;
    }
  };

  const term = (): void => {
    factor();
    for (;;) {
      const token = peek();
      if (token?.kind === "operator" && (token.symbol === "*" || token.symbol === "/")) {
        index += 1;
        factor();
        continue;
      }
      return;
    }
  };

  const factor = (): void => {
    let token = peek();

    // Unary minus, so `-[BASE] + 3` parses. Unary plus is not accepted:
    // it means nothing and is more often a typo than an intention.
    if (token?.kind === "operator" && token.symbol === "-") {
      index += 1;
      token = peek();
    }

    if (token === undefined) return fail("it ends where a value was expected");

    if (token.kind === "number" || token.kind === "ref") {
      index += 1;
      return;
    }

    if (token.kind === "paren" && token.symbol === "(") {
      index += 1;
      expression();
      const closing = peek();
      if (closing?.kind !== "paren" || closing.symbol !== ")") fail("a bracket is not closed");
      index += 1;
      return;
    }

    fail(`"${describe(token)}" is where a value was expected`);
  };

  expression();

  if (index < tokens.length) {
    const token = tokens[index];
    fail(token ? `"${describe(token)}" is unexpected` : "it has trailing input");
  }
}

const isSymbol = (token: Token | undefined, symbol: string): boolean =>
  (token?.kind === "paren" || token?.kind === "operator") && token.symbol === symbol;

const bracketed = (tokens: readonly Token[]): Token[] => [
  { kind: "paren", symbol: "(" },
  ...tokens,
  { kind: "paren", symbol: ")" },
];

/** `* 100`, for a power of two. */
const times = (power: number): Token[] => [
  { kind: "operator", symbol: "*" },
  { kind: "number", literal: powerOfTen(power) },
];

/** The power in `* 100`, when that is what stands at `index`. */
function powerAfter(tokens: readonly Token[], index: number): number | null {
  const number = tokens[index + 1];
  return isSymbol(tokens[index], "*") && number?.kind === "number"
    ? powerWritten(number.literal)
    : null;
}

/** One value, or one pair of brackets round everything. */
function isOneFactor(tokens: readonly Token[]): boolean {
  if (tokens.length === 1) return true;
  if (!isSymbol(tokens[0], "(")) return false;

  let depth = 0;
  return tokens.every((token, index) => {
    if (isSymbol(token, "(")) depth += 1;
    if (isSymbol(token, ")")) depth -= 1;
    return depth > 0 || index === tokens.length - 1;
  });
}

function describe(token: Token): string {
  switch (token.kind) {
    case "ref":
      return `[${token.code}]`;
    case "number":
      return token.literal;
    case "operator":
    case "paren":
      return token.symbol;
  }
}

/**
 * The canonical text for a parsed formula.
 *
 * Stored rather than the raw input so that two people writing the same
 * formula with different spacing produce the same row, and so a stored
 * formula is always one this parser accepts.
 */
function normalise(tokens: readonly Token[]): string {
  let text = "";

  for (const token of tokens) {
    const piece = describe(token);
    // Spaces everywhere except hard against the inside of a bracket, which
    // is how the formulas in docs/PHASES.md Phase 11.1 read.
    const spaced = text !== "" && !text.endsWith("(") && piece !== ")";

    text += (spaced ? " " : "") + piece;
  }

  return text;
}
