var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { CRITICAL_FLAGS } from "../database/entities/status.js";
import { TestParameterOption } from "../master-data/entities/test-parameter-option.entity.js";
import { TestParameter } from "../master-data/entities/test-parameter.entity.js";
import { FormulaService } from "../master-data/formula.service.js";
import { ReferenceRangesService } from "../master-data/reference-ranges.service.js";
import { Order } from "../orders/entities/order.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { AMENDABLE, ResultLifecycleService } from "./result-lifecycle.service.js";
import { CriticalValueAcknowledgement } from "./entities/critical-value-acknowledgement.entity.js";
import { ResultVersion } from "./entities/result-version.entity.js";
import { Result } from "./entities/result.entity.js";
import { resultVersionView, resultView } from "./result.view.js";
import { sameValue, staleSheet } from "./stale-sheet.js";
const NUMERIC_VALUE = /^-?\d{1,10}(\.\d{1,4})?$/;
const FLAG_FROM_RANGE = `
  CASE
    WHEN r."value_numeric" IS NULL THEN NULL
    ELSE (
      SELECT CASE
        WHEN rr."critical_low"  IS NOT NULL AND r."value_numeric" <= rr."critical_low"  THEN 'CRITICAL_LOW'
        WHEN rr."critical_high" IS NOT NULL AND r."value_numeric" >= rr."critical_high" THEN 'CRITICAL_HIGH'
        WHEN rr."low_value"     IS NOT NULL AND r."value_numeric" <  rr."low_value"     THEN 'LOW'
        WHEN rr."high_value"    IS NOT NULL AND r."value_numeric" >  rr."high_value"    THEN 'HIGH'
        ELSE 'NORMAL'
      END
      FROM "reference_ranges" rr
      WHERE rr."id" = r."reference_range_id" AND rr."tenant_id" = r."tenant_id"
    )
  END
`;
let ResultsService = class ResultsService {
    repositories;
    formulas;
    ranges;
    lifecycle;
    dataSource;
    constructor(repositories, formulas, ranges, lifecycle, dataSource) {
        this.repositories = repositories;
        this.formulas = formulas;
        this.ranges = ranges;
        this.lifecycle = lifecycle;
        this.dataSource = dataSource;
    }
    async entrySheet(context, orderItemId) {
        const entry = await this.loadContext(context, orderItemId);
        const parameterIds = entry.parameters.map((parameter) => parameter.id);
        const [results, options, ranges, previous, acknowledged, returned] = await Promise.all([
            this.repositories.for(Result, context).find({
                where: { orderItemId },
                relations: { referenceRange: true, previousResult: true },
            }),
            parameterIds.length === 0
                ? Promise.resolve([])
                : this.repositories.for(TestParameterOption, context).find({
                    where: { testParameterId: In(parameterIds) },
                    order: { displayOrder: "ASC", value: "ASC" },
                }),
            this.ranges.resolveForParameters(context, parameterIds, entry.order.patient, entry.drawnAt),
            this.previousValues(context, orderItemId, entry.order.patientId, parameterIds),
            this.acknowledgedResultIds(context, orderItemId),
            this.returnedReasons(context, orderItemId),
        ]);
        const byParameter = new Map(results.map((result) => [result.testParameterId, result]));
        const blocked = this.lifecycle.blockedReason(entry);
        return {
            orderItem: entry.orderItem,
            sample: entry.sample,
            drawnAt: entry.drawnAt,
            enterable: blocked === null,
            blockedReason: blocked,
            requiresVerification: this.lifecycle.verificationRequired,
            rows: entry.parameters.map((parameter) => {
                const result = byParameter.get(parameter.id) ?? null;
                return {
                    parameter,
                    options: options.filter((option) => option.testParameterId === parameter.id),
                    result: result === null ? null : resultView(result),
                    referenceRange: ranges.get(parameter.id) ?? null,
                    previous: previous.get(parameter.id) ?? null,
                    criticalAcknowledged: result !== null && acknowledged.has(result.id),
                    returnedReason: result === null ? null : (returned.get(result.id) ?? null),
                };
            }),
        };
    }
    async saveDraft(context, orderItemId, dto) {
        await this.dataSource.transaction(async (manager) => {
            await this.lifecycle.lockSheet(manager, orderItemId);
            const entry = await this.loadContext(context, orderItemId, manager);
            this.lifecycle.assertEnterable(entry);
            await this.applyValues(manager, context, entry, dto.values);
        });
        return this.entrySheet(context, orderItemId);
    }
    async submit(context, orderItemId, dto) {
        await this.dataSource.transaction(async (manager) => {
            await this.lifecycle.lockSheet(manager, orderItemId);
            const entry = await this.loadContext(context, orderItemId, manager);
            this.lifecycle.assertEnterable(entry);
            if (dto.values && dto.values.length > 0) {
                await this.applyValues(manager, context, entry, dto.values, true);
            }
            await this.evaluateCalculated(manager, context, entry);
            const results = this.repositories.inTransaction(Result, context, manager);
            const rows = await results.find({ where: { orderItemId } });
            const stated = rows.filter((row) => row.status === "DRAFT" && (row.valueNumeric !== null || row.valueText !== null));
            if (stated.length === 0) {
                throw new BadRequestException({
                    code: ApiErrorCode.VALIDATION_FAILED,
                    message: "Nothing has been entered against this test. Enter at least one value before submitting.",
                });
            }
            const applicable = await this.ranges.resolveForParameters(context, stated.map((row) => row.testParameterId), entry.order.patient, entry.drawnAt, manager);
            const byId = new Map(entry.parameters.map((parameter) => [parameter.id, parameter]));
            for (const row of stated) {
                const updated = await results.update({ id: row.id, status: "DRAFT" }, {
                    status: "SUBMITTED",
                    unit: byId.get(row.testParameterId)?.unit ?? null,
                    referenceRangeId: applicable.get(row.testParameterId)?.id ?? null,
                    enteredBy: context.userId,
                });
                if (updated.affected === 0) {
                    throw new ConflictException({
                        code: ApiErrorCode.CONFLICT,
                        message: "These results have been changed by someone else since you loaded them. " +
                            "Reload and try again.",
                    });
                }
            }
            const submittedIds = stated.map((row) => row.id);
            await this.assignFlags(manager, context, submittedIds);
            await this.checkDelta(manager, context, submittedIds);
            await this.lifecycle.recordStatement(manager, context, entry, submittedIds);
        });
        return this.entrySheet(context, orderItemId);
    }
    async review(context, orderItemId) {
        await this.lifecycle.review(context, orderItemId);
        return this.entrySheet(context, orderItemId);
    }
    async verify(context, orderItemId) {
        await this.lifecycle.verify(context, orderItemId);
        return this.entrySheet(context, orderItemId);
    }
    async reject(context, orderItemId, dto) {
        await this.lifecycle.reject(context, orderItemId, dto.reason);
        return this.entrySheet(context, orderItemId);
    }
    async amend(context, orderItemId, dto) {
        await this.dataSource.transaction(async (manager) => {
            const entry = await this.loadContext(context, orderItemId, manager);
            this.lifecycle.assertAmendable(entry);
            const results = this.repositories.inTransaction(Result, context, manager);
            const byParameter = new Map(entry.parameters.map((parameter) => [parameter.id, parameter]));
            const stored = new Map((await results.find({ where: { orderItemId } })).map((row) => [row.testParameterId, row]));
            const options = await this.repositories
                .inTransaction(TestParameterOption, context, manager)
                .find({ where: { testParameterId: In([...byParameter.keys()]) } });
            const amended = [];
            for (const entered of dto.values) {
                const parameter = byParameter.get(entered.testParameterId);
                if (!parameter) {
                    throw new BadRequestException({
                        code: ApiErrorCode.VALIDATION_FAILED,
                        message: "A value was given for a parameter that does not belong to this test.",
                    });
                }
                if (parameter.isCalculated) {
                    throw new BadRequestException({
                        code: ApiErrorCode.VALIDATION_FAILED,
                        message: `${parameter.name} is calculated from the other parameters of this test. ` +
                            "Amend the values it is derived from and it will follow.",
                    });
                }
                const row = stored.get(parameter.id);
                if (row === undefined || !AMENDABLE.includes(row.status)) {
                    throw new ConflictException({
                        code: ApiErrorCode.CONFLICT,
                        message: `${parameter.name} has not been verified, so there is nothing to amend. ` +
                            "Save it as a draft and submit it in the usual way.",
                    });
                }
                if (entered.value === null || entered.value === undefined) {
                    throw new BadRequestException({
                        code: ApiErrorCode.VALIDATION_FAILED,
                        message: `An amendment states a corrected value for ${parameter.name}; it cannot blank one. ` +
                            "Ask a verifier to send the test back if the result should not have been reported.",
                    });
                }
                await results.update({ id: row.id, status: row.status }, {
                    ...this.valueColumns(parameter, entered.value, options.filter((option) => option.testParameterId === parameter.id)),
                    unit: parameter.unit,
                    status: "SUBMITTED",
                    enteredBy: context.userId,
                    verifiedBy: null,
                    verifiedAt: null,
                });
                amended.push(row.id);
            }
            const derived = await this.evaluateCalculated(manager, context, entry, true);
            const affected = [...amended, ...derived];
            await this.pinRanges(manager, context, entry, affected);
            await this.assignFlags(manager, context, affected);
            await this.checkDelta(manager, context, affected);
            await this.lifecycle.recordStatement(manager, context, entry, affected, dto.reason);
        });
        return this.entrySheet(context, orderItemId);
    }
    async findOne(context, id) {
        const result = await this.repositories.for(Result, context).findByIdOrFail(id, {
            relations: { referenceRange: true, testParameter: true, previousResult: true, sample: true },
        });
        this.repositories.assertBranchAuthorized(context, result.branchId);
        const [versions, acknowledgements] = await Promise.all([
            this.repositories
                .for(ResultVersion, context)
                .find({ where: { resultId: id }, order: { versionNumber: "DESC" } }),
            this.repositories
                .for(CriticalValueAcknowledgement, context)
                .find({ where: { resultId: id }, order: { notifiedAt: "DESC" } }),
        ]);
        return {
            result: resultView(result),
            versions: versions.map(resultVersionView),
            acknowledgements,
        };
    }
    async listForOrder(context, orderId) {
        const order = await this.repositories.for(Order, context).findByIdOrFail(orderId);
        this.repositories.assertBranchAuthorized(context, order.branchId);
        const rows = await this.repositories
            .for(Result, context)
            .createQueryBuilder("result")
            .innerJoin("result.orderItem", "orderItem")
            .leftJoinAndSelect("result.testParameter", "parameter")
            .leftJoinAndSelect("result.referenceRange", "range")
            .andWhere("orderItem.orderId = :orderId", { orderId })
            .orderBy("parameter.displayOrder", "ASC")
            .addOrderBy("parameter.name", "ASC")
            .getMany();
        return rows.map(resultView);
    }
    async acknowledgeCritical(context, resultId, dto) {
        const result = await this.repositories.for(Result, context).findByIdOrFail(resultId);
        this.repositories.assertBranchAuthorized(context, result.branchId);
        if (result.flag === null || !CRITICAL_FLAGS.includes(result.flag)) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: "This result is not a critical value, so there is nothing to acknowledge.",
            });
        }
        if (result.status === "DRAFT") {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "This result is still a draft. Submit it before recording who was told about it.",
            });
        }
        await this.repositories.for(CriticalValueAcknowledgement, context).save({
            resultId: result.id,
            resultVersion: result.version,
            notifiedPerson: dto.notifiedPerson,
            notifiedAt: dto.notifiedAt ? new Date(dto.notifiedAt) : new Date(),
            readBack: dto.readBack,
            notifiedBy: context.userId,
        });
        return this.repositories
            .for(CriticalValueAcknowledgement, context)
            .find({ where: { resultId }, order: { notifiedAt: "DESC" } });
    }
    async loadContext(context, orderItemId, manager) {
        const sheet = await this.lifecycle.loadSheet(context, orderItemId, "QUANTITATIVE", manager);
        const parameters = await (manager
            ? this.repositories.inTransaction(TestParameter, context, manager)
            : this.repositories.for(TestParameter, context)).find({
            where: { testId: sheet.orderItem.test?.id },
            order: { displayOrder: "ASC", name: "ASC" },
        });
        return { ...sheet, parameters };
    }
    async pinRanges(manager, context, entry, resultIds) {
        if (resultIds.length === 0)
            return;
        const results = this.repositories.inTransaction(Result, context, manager);
        const rows = await results.find({ where: { id: In([...resultIds]) } });
        const applicable = await this.ranges.resolveForParameters(context, rows.map((row) => row.testParameterId), entry.order.patient, entry.drawnAt, manager);
        for (const row of rows) {
            await results.update({ id: row.id }, { referenceRangeId: applicable.get(row.testParameterId)?.id ?? null });
        }
    }
    async applyValues(manager, context, entry, values, stating = false) {
        const byId = new Map(entry.parameters.map((parameter) => [parameter.id, parameter]));
        const results = this.repositories.inTransaction(Result, context, manager);
        const existing = await results.find({ where: { orderItemId: entry.orderItem.id } });
        const rows = new Map(existing.map((row) => [row.testParameterId, row]));
        const options = await this.repositories
            .inTransaction(TestParameterOption, context, manager)
            .find({ where: { testParameterId: In([...byId.keys()]) } });
        for (const entered of values) {
            const parameter = byId.get(entered.testParameterId);
            if (!parameter) {
                throw new BadRequestException({
                    code: ApiErrorCode.VALIDATION_FAILED,
                    message: "A value was given for a parameter that does not belong to this test.",
                });
            }
            if (parameter.isCalculated) {
                throw new BadRequestException({
                    code: ApiErrorCode.VALIDATION_FAILED,
                    message: `${parameter.name} is calculated from the other parameters of this test and cannot be keyed in.`,
                });
            }
            const columns = this.valueColumns(parameter, entered.value ?? null, options.filter((option) => option.testParameterId === parameter.id));
            const row = rows.get(parameter.id);
            if (entered.was !== undefined) {
                const stored = row?.valueNumeric ?? row?.valueText ?? null;
                const sent = columns.valueNumeric ?? columns.valueText;
                const same = (left, right) => sameValue(left, right, parameter.dataType);
                if (!stating && same(sent, entered.was))
                    continue;
                if (!same(stored, entered.was) && !same(stored, sent)) {
                    throw staleSheet(`Somebody else has ${stored === null ? "cleared" : "changed"} ${parameter.name}` +
                        `${stored === null ? "" : ` to ${stored}`} since you opened this sheet. ` +
                        "Nothing was saved.");
                }
            }
            await this.writeValue(results, entry, row, parameter, columns);
        }
    }
    async evaluateCalculated(manager, context, entry, restate = false) {
        const calculated = entry.parameters.filter((parameter) => parameter.isCalculated && parameter.formula !== null);
        if (calculated.length === 0)
            return [];
        const results = this.repositories.inTransaction(Result, context, manager);
        const rows = new Map((await results.find({ where: { orderItemId: entry.orderItem.id } })).map((row) => [
            row.testParameterId,
            row,
        ]));
        const measured = {};
        for (const parameter of entry.parameters) {
            measured[parameter.code] = rows.get(parameter.id)?.valueNumeric ?? null;
        }
        for (let pass = 0; pass < calculated.length; pass += 1) {
            let changed = false;
            for (const parameter of calculated) {
                const computed = await this.formulas.evaluate(parameter.formula, measured, manager);
                if (computed !== measured[parameter.code]) {
                    measured[parameter.code] = computed;
                    changed = true;
                }
            }
            if (!changed)
                break;
        }
        const restated = [];
        for (const parameter of calculated) {
            const computed = measured[parameter.code] ?? null;
            const existing = rows.get(parameter.id);
            if (!restate) {
                await this.writeValue(results, entry, existing, parameter, {
                    valueNumeric: computed,
                    valueText: null,
                });
                continue;
            }
            if (existing === undefined || computed === null)
                continue;
            if (await this.restateCalculated(manager, context, existing.id, computed)) {
                restated.push(existing.id);
            }
        }
        return restated;
    }
    async restateCalculated(manager, context, resultId, value) {
        const rows = await manager.query(`
        UPDATE "results"
           SET "value_numeric" = CAST($1 AS numeric(14,4)),
               "status"        = 'SUBMITTED',
               "entered_by"    = $2,
               "verified_by"   = NULL,
               "verified_at"   = NULL,
               "updated_at"    = now()
         WHERE "id" = $3
           AND "tenant_id" = $4
           AND "value_numeric" IS DISTINCT FROM CAST($1 AS numeric(14,4))
        RETURNING "id"
      `, [value, context.userId, resultId, context.tenantId]);
        return rows.length > 0;
    }
    async writeValue(results, entry, existing, parameter, columns) {
        if (existing && existing.status !== "DRAFT") {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: `${parameter.name} has already been submitted and can no longer be edited.`,
            });
        }
        if (existing) {
            await results.update({ id: existing.id, status: "DRAFT" }, { ...columns });
            existing.valueNumeric = columns.valueNumeric;
            existing.valueText = columns.valueText;
            return;
        }
        await results.save({
            branchId: entry.order.branchId,
            orderItemId: entry.orderItem.id,
            testParameterId: parameter.id,
            sampleId: entry.sample?.id ?? null,
            ...columns,
            unit: parameter.unit,
            status: "DRAFT",
        });
    }
    valueColumns(parameter, raw, options) {
        if (raw === null)
            return { valueNumeric: null, valueText: null };
        switch (parameter.dataType) {
            case "NUMERIC": {
                if (!NUMERIC_VALUE.test(raw)) {
                    throw new BadRequestException({
                        code: ApiErrorCode.VALIDATION_FAILED,
                        message: `"${raw}" is not a value ${parameter.name} can take. Enter a number with at most four decimal places.`,
                    });
                }
                return { valueNumeric: raw, valueText: null };
            }
            case "BOOLEAN": {
                const normalised = raw.toLowerCase();
                if (normalised !== "true" && normalised !== "false") {
                    throw new BadRequestException({
                        code: ApiErrorCode.VALIDATION_FAILED,
                        message: `${parameter.name} is recorded as true or false.`,
                    });
                }
                return { valueNumeric: null, valueText: normalised };
            }
            case "OPTION": {
                if (!options.some((option) => option.value === raw)) {
                    const allowed = options.map((option) => option.value).join(", ");
                    throw new BadRequestException({
                        code: ApiErrorCode.VALIDATION_FAILED,
                        message: allowed === ""
                            ? `${parameter.name} has no options configured, so there is nothing to choose from.`
                            : `"${raw}" is not one of ${parameter.name}'s options: ${allowed}.`,
                    });
                }
                return { valueNumeric: null, valueText: raw };
            }
            case "TEXT":
            default:
                return { valueNumeric: null, valueText: raw };
        }
    }
    async assignFlags(manager, context, resultIds) {
        if (resultIds.length === 0)
            return;
        await manager.query(`
        UPDATE "results" r
        SET "flag" = ${FLAG_FROM_RANGE}
        WHERE r."tenant_id" = $1 AND r."id" = ANY(CAST($2 AS uuid[]))
      `, [context.tenantId, [...resultIds]]);
    }
    async checkDelta(manager, context, resultIds) {
        if (resultIds.length === 0)
            return;
        await manager.query(`
        WITH target AS (
          SELECT t."id",
                 t."test_parameter_id",
                 t."value_numeric",
                 o."patient_id",
                 COALESCE(ts."collected_at", t."created_at") AS drawn_at
          FROM "results" t
          JOIN "order_items" oi
            ON oi."id" = t."order_item_id" AND oi."tenant_id" = t."tenant_id"
          JOIN "orders" o
            ON o."id" = oi."order_id" AND o."tenant_id" = oi."tenant_id"
          LEFT JOIN "samples" ts
            ON ts."id" = t."sample_id" AND ts."tenant_id" = t."tenant_id"
          WHERE t."tenant_id" = $1
            AND t."id" = ANY(CAST($2 AS uuid[]))
            AND t."value_numeric" IS NOT NULL
        ),
        matched AS (
          SELECT tg."id"            AS target_id,
                 tg."value_numeric" AS current_value,
                 p."id"             AS previous_id,
                 p."value_numeric"  AS previous_value
          FROM target tg
          LEFT JOIN LATERAL (
            SELECT pr."id", pr."value_numeric"
            FROM "results" pr
            JOIN "order_items" poi
              ON poi."id" = pr."order_item_id" AND poi."tenant_id" = pr."tenant_id"
            JOIN "orders" po
              ON po."id" = poi."order_id" AND po."tenant_id" = poi."tenant_id"
            LEFT JOIN "samples" ps
              ON ps."id" = pr."sample_id" AND ps."tenant_id" = pr."tenant_id"
            WHERE pr."tenant_id" = $1
              AND pr."test_parameter_id" = tg."test_parameter_id"
              AND pr."id" <> tg."id"
              AND po."patient_id" = tg."patient_id"
              AND pr."value_numeric" IS NOT NULL
              AND pr."status" <> 'DRAFT'
              AND COALESCE(ps."collected_at", pr."created_at") < tg."drawn_at"
            ORDER BY COALESCE(ps."collected_at", pr."created_at") DESC
            LIMIT 1
          ) p ON TRUE
        )
        UPDATE "results" r
        SET "previous_result_id" = m."previous_id",
            "delta_percent" = CASE
              WHEN m."previous_value" IS NULL OR m."previous_value" = 0 THEN NULL
              ELSE ROUND(
                ((m."current_value" - m."previous_value") / abs(m."previous_value")) * 100, 2
              )
            END
        FROM matched m
        WHERE r."id" = m."target_id" AND r."tenant_id" = $1
      `, [context.tenantId, [...resultIds]]);
    }
    async previousValues(context, orderItemId, patientId, parameterIds) {
        if (parameterIds.length === 0)
            return new Map();
        const rows = await this.dataSource.manager.query(`
        SELECT DISTINCT ON (r."test_parameter_id")
               r."test_parameter_id"                        AS parameter_id,
               r."value_numeric"                            AS value_numeric,
               r."value_text"                               AS value_text,
               r."unit"                                     AS unit,
               COALESCE(s."collected_at", r."created_at")    AS drawn_at
        FROM "results" r
        JOIN "order_items" oi
          ON oi."id" = r."order_item_id" AND oi."tenant_id" = r."tenant_id"
        JOIN "orders" o
          ON o."id" = oi."order_id" AND o."tenant_id" = oi."tenant_id"
        LEFT JOIN "samples" s
          ON s."id" = r."sample_id" AND s."tenant_id" = r."tenant_id"
        WHERE r."tenant_id" = $1
          AND r."test_parameter_id" = ANY(CAST($2 AS uuid[]))
          AND o."patient_id" = $3
          AND r."order_item_id" <> $4
          AND r."status" <> 'DRAFT'
        ORDER BY r."test_parameter_id", COALESCE(s."collected_at", r."created_at") DESC
      `, [context.tenantId, [...parameterIds], patientId, orderItemId]);
        const previous = new Map();
        for (const row of rows) {
            const value = row.value_numeric ?? row.value_text;
            if (value === null)
                continue;
            previous.set(row.parameter_id, { value, unit: row.unit, at: row.drawn_at });
        }
        return previous;
    }
    async returnedReasons(context, orderItemId) {
        const rows = await this.dataSource.manager.query(`
        SELECT rv."result_id" AS result_id, rv."reason" AS reason
        FROM "result_versions" rv
        JOIN "results" r ON r."id" = rv."result_id" AND r."tenant_id" = rv."tenant_id"
        WHERE r."tenant_id" = $1
          AND r."order_item_id" = $2
          AND rv."version_number" = r."version"
          AND rv."status" = 'DRAFT'
          AND rv."reason" IS NOT NULL
      `, [context.tenantId, orderItemId]);
        return new Map(rows.map((row) => [row.result_id, row.reason]));
    }
    async acknowledgedResultIds(context, orderItemId) {
        const rows = await this.repositories
            .for(CriticalValueAcknowledgement, context)
            .createQueryBuilder("ack")
            .innerJoin("ack.result", "result")
            .andWhere("result.orderItemId = :orderItemId", { orderItemId })
            .andWhere("ack.resultVersion = result.version")
            .select("ack.resultId", "result_id")
            .getRawMany();
        return new Set(rows.map((row) => row.result_id));
    }
};
ResultsService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        FormulaService,
        ReferenceRangesService,
        ResultLifecycleService,
        DataSource])
], ResultsService);
export { ResultsService };
//# sourceMappingURL=results.service.js.map