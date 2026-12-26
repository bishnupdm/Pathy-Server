var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { BadRequestException, ConflictException, ForbiddenException, Injectable, } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource, In } from "typeorm";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import { Order } from "../orders/entities/order.entity.js";
import { SampleItem } from "../samples/entities/sample-item.entity.js";
import { Sample } from "../samples/entities/sample.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
const AWAITING_VERIFICATION = ["SUBMITTED", "UNDER_VERIFICATION"];
export const AMENDABLE = ["VERIFIED", "RELEASED"];
const DISCIPLINES = {
    QUANTITATIVE: {
        table: "results",
        versionTable: "result_versions",
        versionKey: "result_id",
        noun: "these results",
    },
    MICROBIOLOGY: {
        table: "micro_results",
        versionTable: "micro_result_versions",
        versionKey: "micro_result_id",
        noun: "this culture",
    },
    NARRATIVE: {
        table: "narrative_results",
        versionTable: "narrative_result_versions",
        versionKey: "narrative_result_id",
        noun: "this report",
    },
};
const ISOLATE_SNAPSHOT = `
  COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'organismId',   i."organism_id",
        'organismName', o."name",
        'organismCode', o."code",
        'colonyCount',  i."colony_count",
        'note',         i."note",
        'susceptibilities', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'antibioticId',   s."antibiotic_id",
              'antibioticName', a."name",
              'antibioticCode', a."code",
              'interpretation', s."interpretation",
              'mic',            s."mic"
            ) ORDER BY a."display_order", a."name"
          )
          FROM "micro_susceptibilities" s
          JOIN "antibiotics" a ON a."id" = s."antibiotic_id" AND a."tenant_id" = s."tenant_id"
          WHERE s."micro_isolate_id" = i."id" AND s."tenant_id" = i."tenant_id"
        ), '[]'::jsonb)
      ) ORDER BY i."display_order", o."name"
    )
    FROM "micro_isolates" i
    JOIN "organisms" o ON o."id" = i."organism_id" AND o."tenant_id" = i."tenant_id"
    WHERE i."micro_result_id" = r."id" AND i."tenant_id" = r."tenant_id"
  ), '[]'::jsonb)
`;
const VERSION_INSERT = {
    QUANTITATIVE: `
    INSERT INTO "result_versions"
      ("tenant_id", "result_id", "version_number", "value_numeric", "value_text",
       "unit", "flag", "status", "reason", "created_by")
    SELECT r."tenant_id", r."id", r."version", r."value_numeric", r."value_text",
           r."unit", r."flag", r."status", $3, $4
      FROM "results" r
     WHERE r."tenant_id" = $1 AND r."id" = ANY(CAST($2 AS uuid[]))
  `,
    MICROBIOLOGY: `
    INSERT INTO "micro_result_versions"
      ("tenant_id", "micro_result_id", "version_number", "culture_result", "colony_count",
       "note", "isolates", "status", "reason", "created_by")
    SELECT r."tenant_id", r."id", r."version", r."culture_result", r."colony_count",
           r."note", ${ISOLATE_SNAPSHOT}, r."status", $3, $4
      FROM "micro_results" r
     WHERE r."tenant_id" = $1 AND r."id" = ANY(CAST($2 AS uuid[]))
  `,
    NARRATIVE: `
    INSERT INTO "narrative_result_versions"
      ("tenant_id", "narrative_result_id", "version_number", "gross_description",
       "microscopy", "impression", "note", "status", "reason", "created_by")
    SELECT r."tenant_id", r."id", r."version", r."gross_description",
           r."microscopy", r."impression", r."note", r."status", $3, $4
      FROM "narrative_results" r
     WHERE r."tenant_id" = $1 AND r."id" = ANY(CAST($2 AS uuid[]))
  `,
};
export const UNFINISHED = `(
  "status" IN ('SUBMITTED', 'UNDER_VERIFICATION')
  OR ("status" = 'DRAFT' AND "has_value")
)`;
let ResultLifecycleService = class ResultLifecycleService {
    repositories;
    dataSource;
    requireSpecimen;
    requireVerification;
    constructor(repositories, dataSource, config) {
        this.repositories = repositories;
        this.dataSource = dataSource;
        const { workflow } = config.getOrThrow(APP_CONFIG_KEY);
        this.requireSpecimen = workflow.requireSpecimenForResults;
        this.requireVerification = workflow.requireResultVerification;
    }
    get verificationRequired() {
        return this.requireVerification;
    }
    async lockSheet(manager, orderItemId) {
        await manager.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [orderItemId]);
    }
    async loadSheet(context, orderItemId, expected, manager) {
        const items = manager
            ? this.repositories.inTransaction(OrderItem, context, manager)
            : this.repositories.for(OrderItem, context);
        const orderItem = await items.findByIdOrFail(orderItemId, {
            relations: { test: true, order: { patient: true, visit: { doctor: true } } },
        });
        this.repositories.assertBranchAuthorized(context, orderItem.order.branchId);
        if (orderItem.test === null) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: "That order line is a package charge rather than a test, so it has no results of its own.",
            });
        }
        const resultType = orderItem.test.resultType;
        if (expected !== null && resultType !== expected) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: `${orderItem.test.name} reports a ${resultType.toLowerCase()} result, which is not entered on this screen.`,
            });
        }
        const samples = await this.linkedSamples(context, orderItemId, manager);
        const sample = pickSample(samples);
        return {
            orderItem,
            order: orderItem.order,
            resultType,
            sample,
            linkedSampleCount: samples.length,
            anySampleReceived: samples.some((candidate) => candidate.receivedAt !== null),
            drawnAt: sample?.collectedAt ?? orderItem.order.createdAt,
        };
    }
    blockedReason(sheet) {
        if (sheet.order.status === "CANCELLED") {
            return "This order has been cancelled, so its tests are no longer to be reported.";
        }
        if (sheet.orderItem.status === "CANCELLED") {
            return "This test has been withdrawn from the order.";
        }
        if (!this.requireSpecimen)
            return null;
        if (sheet.linkedSampleCount === 0) {
            if (sheet.orderItem.test?.requiresSpecimen === false) {
                return null;
            }
            return ("No specimen has been planned for this test, because the test does not say which " +
                "specimen type it needs. Set one under Master data → Tests, or mark the test as " +
                "needing no specimen. Results cannot be entered until a specimen has been drawn " +
                "and received.");
        }
        if (sheet.sample === null || sheet.sample.status === "REJECTED") {
            return "The specimen for this test was rejected. A replacement has to be drawn and received before results can be entered.";
        }
        if (sheet.sample.status !== "RECEIVED") {
            return "The specimen has not reached the laboratory yet. Results can be entered once it has been received.";
        }
        return null;
    }
    assertEnterable(sheet) {
        const reason = this.blockedReason(sheet);
        if (reason === null)
            return;
        throw new ConflictException({ code: ApiErrorCode.CONFLICT, message: reason });
    }
    assertVerifiable(sheet) {
        if (!this.requireSpecimen)
            return;
        if (sheet.orderItem.test?.requiresSpecimen === false)
            return;
        if (sheet.anySampleReceived)
            return;
        throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: sheet.linkedSampleCount === 0
                ? "No specimen was ever planned for this test, so there is nothing these results " +
                    "can have been measured from. They cannot be verified. Set a specimen type on " +
                    "the test under Master data → Tests, then have the specimen planned, drawn and " +
                    "received, and report the result against it."
                : "No specimen for this test has ever reached the laboratory, so there is nothing " +
                    "these results can have been measured from. They cannot be verified until the " +
                    "specimen has been collected and received.",
        });
    }
    assertAmendable(sheet) {
        if (sheet.order.status === "CANCELLED") {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "This order has been cancelled, so its results are no longer to be reported.",
            });
        }
        if (sheet.orderItem.status === "CANCELLED") {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "This test has been withdrawn from the order.",
            });
        }
    }
    async review(context, orderItemId) {
        await this.dataSource.transaction(async (manager) => {
            const sheet = await this.loadSheet(context, orderItemId, null, manager);
            const spec = DISCIPLINES[sheet.resultType];
            const moved = await manager.query(`
          WITH moved AS (
            UPDATE "${spec.table}"
               SET "status" = 'UNDER_VERIFICATION', "updated_at" = now()
             WHERE "tenant_id" = $1 AND "order_item_id" = $2 AND "status" = 'SUBMITTED'
            RETURNING "id"
          )
          SELECT "id" FROM moved
        `, [context.tenantId, orderItemId]);
            if (moved.length === 0) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: "Nothing on this test is waiting to be reviewed.",
                });
            }
        });
    }
    async verify(context, orderItemId) {
        await this.dataSource.transaction(async (manager) => {
            const sheet = await this.loadSheet(context, orderItemId, null, manager);
            this.assertVerifiable(sheet);
            const spec = DISCIPLINES[sheet.resultType];
            const awaiting = await manager.query(`
          SELECT "id", "entered_by" FROM "${spec.table}"
           WHERE "tenant_id" = $1 AND "order_item_id" = $2
             AND "status" = ANY(CAST($3 AS varchar[]))
        `, [context.tenantId, orderItemId, [...AWAITING_VERIFICATION]]);
            if (awaiting.length === 0) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: `Nothing on this test is waiting to be verified. ` +
                        `Results have to be submitted before they can be signed off.`,
                });
            }
            if (this.requireVerification && awaiting.some((row) => row.entered_by === context.userId)) {
                throw new ForbiddenException({
                    code: ApiErrorCode.FORBIDDEN,
                    message: "You entered these results, so somebody else has to verify them. " +
                        "A result is never verified by the person who reported it.",
                });
            }
            const signed = await manager.query(`
          WITH signed AS (
            UPDATE "${spec.table}"
               SET "status" = 'VERIFIED', "verified_by" = $4, "verified_at" = now(),
                   "updated_at" = now()
             WHERE "tenant_id" = $1 AND "order_item_id" = $2
               AND "status" = ANY(CAST($3 AS varchar[]))
            RETURNING "id"
          )
          SELECT "id" FROM signed
        `, [context.tenantId, orderItemId, [...AWAITING_VERIFICATION], context.userId]);
            if (signed.length !== awaiting.length) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: `${spec.noun[0]?.toUpperCase() ?? ""}${spec.noun.slice(1)} has been changed by ` +
                        "someone else since you loaded it. Reload and try again.",
                });
            }
            await this.settleWork(manager, context, sheet);
        });
    }
    async reject(context, orderItemId, reason) {
        await this.dataSource.transaction(async (manager) => {
            const sheet = await this.loadSheet(context, orderItemId, null, manager);
            const spec = DISCIPLINES[sheet.resultType];
            const returned = await manager.query(`
          WITH returned AS (
            UPDATE "${spec.table}"
               SET "status" = 'DRAFT', "verified_by" = NULL, "verified_at" = NULL,
                   "updated_at" = now()
             WHERE "tenant_id" = $1 AND "order_item_id" = $2
               AND "status" = ANY(CAST($3 AS varchar[]))
            RETURNING "id"
          )
          SELECT "id" FROM returned
        `, [context.tenantId, orderItemId, [...AWAITING_VERIFICATION]]);
            if (returned.length === 0) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: "Nothing on this test is waiting to be verified, so there is nothing to return.",
                });
            }
            await this.recordVersions(manager, context, sheet.resultType, returned.map((row) => row.id), reason);
        });
    }
    async recordVersions(manager, context, resultType, ids, reason = null) {
        if (ids.length === 0)
            return;
        const spec = DISCIPLINES[resultType];
        await manager.query(`
        UPDATE "${spec.table}" AS r
           SET "version" = COALESCE(
                 (SELECT max(v."version_number") + 1
                    FROM "${spec.versionTable}" v
                   WHERE v."${spec.versionKey}" = r."id" AND v."tenant_id" = r."tenant_id"),
                 r."version")
         WHERE r."tenant_id" = $1 AND r."id" = ANY(CAST($2 AS uuid[]))
      `, [context.tenantId, [...ids]]);
        await manager.query(VERSION_INSERT[resultType], [
            context.tenantId,
            [...ids],
            reason,
            context.userId,
        ]);
    }
    async recordStatement(manager, context, sheet, ids, reason = null) {
        await this.recordVersions(manager, context, sheet.resultType, ids, reason);
        await this.signOnStatement(manager, context, sheet, ids);
    }
    async signOnStatement(manager, context, sheet, ids) {
        if (this.requireVerification)
            return;
        if (ids.length === 0)
            return;
        this.assertVerifiable(sheet);
        const spec = DISCIPLINES[sheet.resultType];
        await manager.query(`
        UPDATE "${spec.table}"
           SET "status" = 'VERIFIED', "verified_by" = $3, "verified_at" = now(),
               "updated_at" = now()
         WHERE "tenant_id" = $1 AND "id" = ANY(CAST($2 AS uuid[]))
           AND "status" = 'SUBMITTED'
      `, [context.tenantId, [...ids], context.userId]);
        await this.settleWork(manager, context, sheet);
    }
    async settleWork(manager, context, sheet) {
        const [outstanding] = await manager.query(`
        SELECT count(*) AS count FROM "order_item_results"
         WHERE "tenant_id" = $1 AND "order_item_id" = $2 AND ${UNFINISHED}
      `, [context.tenantId, sheet.orderItem.id]);
        if (Number(outstanding?.count ?? 0) > 0)
            return;
        const items = this.repositories.inTransaction(OrderItem, context, manager);
        await items.update({ id: sheet.orderItem.id, status: In(["PENDING", "IN_PROGRESS"]) }, { status: "COMPLETED" });
        const siblings = await items.find({ where: { orderId: sheet.order.id } });
        const live = siblings.filter((item) => item.testId !== null && item.status !== "CANCELLED");
        if (live.some((item) => item.status !== "COMPLETED"))
            return;
        await this.repositories
            .inTransaction(Order, context, manager)
            .update({ id: sheet.order.id, status: In(["CONFIRMED", "IN_PROGRESS"]) }, { status: "COMPLETED", version: sheet.order.version + 1 });
    }
    async linkedSamples(context, orderItemId, manager) {
        const links = await (manager
            ? this.repositories.inTransaction(SampleItem, context, manager)
            : this.repositories.for(SampleItem, context)).find({ where: { orderItemId } });
        if (links.length === 0)
            return [];
        return (manager
            ? this.repositories.inTransaction(Sample, context, manager)
            : this.repositories.for(Sample, context)).find({
            where: { id: In(links.map((link) => link.sampleId)) },
            order: { createdAt: "DESC" },
        });
    }
};
ResultLifecycleService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        DataSource,
        ConfigService])
], ResultLifecycleService);
export { ResultLifecycleService };
export function pickSample(samples) {
    return (samples.find((sample) => sample.status === "RECEIVED") ??
        samples.find((sample) => sample.status !== "REJECTED") ??
        samples[0] ??
        null);
}
//# sourceMappingURL=result-lifecycle.service.js.map