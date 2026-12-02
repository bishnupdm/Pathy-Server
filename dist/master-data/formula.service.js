var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { BadRequestException, Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { sqlStateOf } from "../common/db/sql-state.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { TestParameter } from "./entities/test-parameter.entity.js";
const DIVISION_BY_ZERO = "22012";
const TOKEN = /\s*(?:(\[[^\]]*\])|(\d+(?:\.\d+)?)|([+\-*/])|([()]))/y;
const REFERENCE_CODE = /^[A-Z0-9][A-Z0-9_-]*$/;
let FormulaService = class FormulaService {
    dataSource;
    repositories;
    constructor(dataSource, repositories) {
        this.dataSource = dataSource;
        this.repositories = repositories;
    }
    parse(formula) {
        const tokens = tokenise(formula);
        assertWellFormed(formula, tokens);
        const references = [];
        for (const token of tokens) {
            if (token.kind === "ref" && !references.includes(token.code))
                references.push(token.code);
        }
        return { tokens, references };
    }
    async validateForTest(context, testId, formula, options = {}) {
        const siblings = await this.repositories
            .for(TestParameter, context)
            .find({ where: { testId } });
        return this.validateAgainst(siblings, formula, options);
    }
    validateAgainst(siblings, formula, options = {}) {
        const { tokens, references } = this.parse(formula);
        const byCode = new Map(siblings.map((parameter) => [parameter.code, parameter]));
        if (options.code !== undefined && references.includes(options.code)) {
            throw this.invalid(`"${options.code}" cannot be calculated from itself.`);
        }
        for (const code of references) {
            const referenced = byCode.get(code);
            if (!referenced) {
                throw this.invalid(`"${code}" is not a parameter of this test. A formula may only reference the test's own parameters, by code.`);
            }
            if (referenced.dataType !== "NUMERIC") {
                throw this.invalid(`"${code}" has data type ${referenced.dataType}. A formula can only be computed from NUMERIC parameters.`);
            }
            if (options.parameterId !== undefined && referenced.id === options.parameterId) {
                throw this.invalid(`"${code}" cannot be calculated from itself.`);
            }
        }
        this.assertNoCycle(siblings, references, options);
        return normalise(tokens);
    }
    async resolveParameterFormula(context, testId, patch, current, siblings) {
        const isCalculated = patch.isCalculated ?? current?.isCalculated ?? false;
        const formula = patch.formula ?? current?.formula ?? undefined;
        if (!isCalculated) {
            if (patch.formula !== undefined && patch.formula !== "") {
                throw this.invalid("A formula was given for a parameter that is not marked as calculated. Set isCalculated, or remove the formula.");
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
    async assertNotDependedOn(context, parameter, change) {
        const siblings = await this.repositories
            .for(TestParameter, context)
            .find({ where: { testId: parameter.testId } });
        const dependents = siblings.filter((sibling) => sibling.id !== parameter.id &&
            sibling.isCalculated &&
            sibling.formula !== null &&
            this.parse(sibling.formula).references.includes(parameter.code));
        if (dependents.length === 0)
            return;
        const names = dependents.map((dependent) => `"${dependent.name}"`).join(", ");
        throw this.invalid(`${parameter.name} cannot be ${change}: ${names} ${dependents.length === 1 ? "is" : "are"} calculated from it.`);
    }
    async evaluate(formula, values, manager) {
        const { tokens } = this.parse(formula);
        const bindings = [];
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
                case "operator":
                case "paren":
                    return token.symbol;
            }
        })
            .join(" ");
        const runner = manager ?? this.dataSource.manager;
        try {
            const rows = await runner.query(`SELECT (${expression})::numeric AS value`, bindings);
            return rows[0]?.value ?? null;
        }
        catch (error) {
            if (sqlStateOf(error) === DIVISION_BY_ZERO)
                return null;
            throw error;
        }
    }
    assertNoCycle(siblings, references, options) {
        const byCode = new Map(siblings.map((parameter) => [parameter.code, parameter]));
        const seen = new Set();
        const queue = [...references];
        while (queue.length > 0) {
            const code = queue.shift();
            if (code === undefined || seen.has(code))
                continue;
            seen.add(code);
            const parameter = byCode.get(code);
            if (!parameter)
                continue;
            if ((options.parameterId !== undefined && parameter.id === options.parameterId) ||
                (options.code !== undefined && parameter.code === options.code)) {
                throw this.invalid(`This formula depends on itself through "${code}". A calculated parameter cannot be part of a cycle.`);
            }
            if (parameter.isCalculated && parameter.formula) {
                queue.push(...this.parse(parameter.formula).references);
            }
        }
    }
    invalid(message) {
        return new BadRequestException({ code: ApiErrorCode.VALIDATION_FAILED, message });
    }
};
FormulaService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [DataSource,
        TenantRepositoryFactory])
], FormulaService);
export { FormulaService };
function tokenise(formula) {
    const tokens = [];
    TOKEN.lastIndex = 0;
    let position = 0;
    while (position < formula.length) {
        TOKEN.lastIndex = position;
        const match = TOKEN.exec(formula);
        if (!match) {
            if (formula.slice(position).trim() === "")
                break;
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
        }
        else if (number !== undefined) {
            tokens.push({ kind: "number", literal: number });
        }
        else if (operator !== undefined) {
            tokens.push({ kind: "operator", symbol: operator });
        }
        else if (paren !== undefined) {
            tokens.push({ kind: "paren", symbol: paren });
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
function assertWellFormed(formula, tokens) {
    let index = 0;
    const fail = (reason) => {
        throw new BadRequestException({
            code: ApiErrorCode.VALIDATION_FAILED,
            message: `"${formula.trim()}" is not a valid formula: ${reason}`,
        });
    };
    const peek = () => tokens[index];
    const expression = () => {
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
    const term = () => {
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
    const factor = () => {
        let token = peek();
        if (token?.kind === "operator" && token.symbol === "-") {
            index += 1;
            token = peek();
        }
        if (token === undefined)
            return fail("it ends where a value was expected");
        if (token.kind === "number" || token.kind === "ref") {
            index += 1;
            return;
        }
        if (token.kind === "paren" && token.symbol === "(") {
            index += 1;
            expression();
            const closing = peek();
            if (closing?.kind !== "paren" || closing.symbol !== ")")
                fail("a bracket is not closed");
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
function describe(token) {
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
function normalise(tokens) {
    let text = "";
    for (const token of tokens) {
        const piece = describe(token);
        const spaced = text !== "" && !text.endsWith("(") && piece !== ")";
        text += (spaced ? " " : "") + piece;
    }
    return text;
}
//# sourceMappingURL=formula.service.js.map