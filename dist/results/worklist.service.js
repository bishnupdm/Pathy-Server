var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
const HAS_VALUE = `r."has_value"`;
const UNFINISHED_RESULT = `(
  r."status" IN ('SUBMITTED', 'UNDER_VERIFICATION')
  OR (r."status" = 'DRAFT' AND ${HAS_VALUE})
)`;
const STAGE = `
  CASE
    WHEN EXISTS (
      SELECT 1 FROM "order_item_results" r
      WHERE r."order_item_id" = "item"."id" AND r."tenant_id" = "item"."tenant_id"
        AND r."status" IN ('SUBMITTED', 'UNDER_VERIFICATION')
    ) THEN 'AWAITING_VERIFICATION'
    WHEN EXISTS (
      SELECT 1 FROM "order_item_results" r
      WHERE r."order_item_id" = "item"."id" AND r."tenant_id" = "item"."tenant_id"
        AND r."status" = 'DRAFT' AND ${HAS_VALUE}
    ) THEN 'IN_PROGRESS'
    ELSE 'PENDING'
  END
`;
const NOT_DONE = `NOT (
  EXISTS (
    SELECT 1 FROM "order_item_results" r
    WHERE r."order_item_id" = "item"."id" AND r."tenant_id" = "item"."tenant_id"
      AND r."status" IN ('VERIFIED', 'RELEASED')
  )
  AND NOT EXISTS (
    SELECT 1 FROM "order_item_results" r
    WHERE r."order_item_id" = "item"."id" AND r."tenant_id" = "item"."tenant_id"
      AND ${UNFINISHED_RESULT}
  )
)`;
const HAS_WORK = `(
  "sample"."id" IS NOT NULL
  OR (
    "test"."requires_specimen" = false
    AND NOT EXISTS (
      SELECT 1 FROM "sample_items" si
      WHERE si."order_item_id" = "item"."id" AND si."tenant_id" = "item"."tenant_id"
    )
  )
  OR EXISTS (
    SELECT 1 FROM "order_item_results" r
    WHERE r."order_item_id" = "item"."id" AND r."tenant_id" = "item"."tenant_id"
  )
)`;
const ELAPSED_MINUTES = `
  CASE
    WHEN "sample"."received_at" IS NULL THEN NULL
    ELSE EXTRACT(EPOCH FROM (
      COALESCE(
        (
          SELECT max(r."verified_at") FROM "order_item_results" r
          WHERE r."order_item_id" = "item"."id" AND r."tenant_id" = "item"."tenant_id"
        ),
        now()
      ) - "sample"."received_at"
    )) / 60
  END
`;
const BREACHED = `("test"."turnaround_time" IS NOT NULL
  AND ${ELAPSED_MINUTES} > "test"."turnaround_time")`;
const WORK_WITHOUT_SPECIMENS = `TRUE`;
let WorklistService = class WorklistService {
    repositories;
    requireSpecimen;
    constructor(repositories, config) {
        this.repositories = repositories;
        this.requireSpecimen =
            config.getOrThrow(APP_CONFIG_KEY).workflow.requireSpecimenForResults;
    }
    async list(context, query) {
        const { page, pageSize, skip, take } = paginationOf(query);
        const branchIds = this.branchesInScope(context, query.branchId);
        if (branchIds.length === 0) {
            return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
        }
        const total = await this.scoped(context, branchIds, query).getCount();
        if (total === 0)
            return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
        const rows = await this.scoped(context, branchIds, query)
            .select(`"item"."id"`, "order_item_id")
            .addSelect(`"order"."id"`, "order_id")
            .addSelect(`"order"."order_number"`, "order_number")
            .addSelect(`"order"."priority"`, "priority")
            .addSelect(`"order"."branch_id"`, "branch_id")
            .addSelect(STAGE, "stage")
            .addSelect(`"test"."id"`, "test_id")
            .addSelect(`"test"."name"`, "test_name")
            .addSelect(`"test"."code"`, "test_code")
            .addSelect(`"test"."result_type"`, "result_type")
            .addSelect(`"test"."turnaround_time"`, "turnaround_target")
            .addSelect(`"department"."id"`, "department_id")
            .addSelect(`"department"."name"`, "department_name")
            .addSelect(`"patient"."id"`, "patient_id")
            .addSelect(`"patient"."first_name"`, "first_name")
            .addSelect(`"patient"."last_name"`, "last_name")
            .addSelect(`"patient"."patient_code"`, "patient_code")
            .addSelect(`"sample"."id"`, "sample_id")
            .addSelect(`"sample"."barcode"`, "barcode")
            .addSelect(`"sample"."received_at"`, "received_at")
            .addSelect(ELAPSED_MINUTES, "elapsed_minutes")
            .addSelect(BREACHED, "breached")
            .orderBy(`"department"."name"`, "ASC", "NULLS LAST")
            .addOrderBy(`CASE "order"."priority" WHEN 'STAT' THEN 0 WHEN 'URGENT' THEN 1 ELSE 2 END`, "ASC")
            .addOrderBy(`"sample"."received_at"`, "ASC", "NULLS LAST")
            .addOrderBy(`"item"."id"`, "ASC")
            .offset(skip)
            .limit(take)
            .getRawMany();
        return { rows: rows.map(toRow), meta: paginatedMeta(page, pageSize, total) };
    }
    scoped(context, branchIds, query) {
        const builder = this.repositories
            .for(OrderItem, context)
            .createQueryBuilder("item")
            .innerJoin("item.order", "order")
            .innerJoin("item.test", "test")
            .leftJoin("samples", "sample", `"sample"."tenant_id" = "item"."tenant_id" AND "sample"."id" = (
            SELECT si."sample_id"
            FROM "sample_items" si
            JOIN "samples" live
              ON live."id" = si."sample_id" AND live."tenant_id" = si."tenant_id"
            WHERE si."order_item_id" = "item"."id" AND si."tenant_id" = "item"."tenant_id"
              AND live."status" = 'RECEIVED'
            ORDER BY live."received_at" DESC
            LIMIT 1
         )`)
            .leftJoin("departments", "department", `"department"."id" = "test"."department_id"` +
            ` AND "department"."tenant_id" = "test"."tenant_id"`)
            .leftJoin("order.patient", "patient")
            .andWhere("order.branchId IN (:...branchIds)", { branchIds })
            .andWhere("order.status <> 'CANCELLED'")
            .andWhere("item.status <> 'CANCELLED'")
            .andWhere(this.requireSpecimen ? HAS_WORK : WORK_WITHOUT_SPECIMENS)
            .andWhere(NOT_DONE);
        if (query.departmentId) {
            builder.andWhere("test.departmentId = :departmentId", { departmentId: query.departmentId });
        }
        if (query.priority) {
            builder.andWhere("order.priority = :priority", { priority: query.priority });
        }
        if (query.stage) {
            builder.andWhere(`${STAGE} = :stage`, { stage: query.stage });
        }
        if (query.breached === "true")
            builder.andWhere(BREACHED);
        else if (query.breached === "false")
            builder.andWhere(`NOT ${BREACHED}`);
        if (query.search) {
            builder.andWhere(`("order"."order_number" ILIKE :search` +
                ` OR "sample"."barcode" ILIKE :search` +
                ` OR "patient"."patient_code" ILIKE :search` +
                ` OR "patient"."first_name" ILIKE :search` +
                ` OR "patient"."last_name" ILIKE :search` +
                ` OR "test"."name" ILIKE :search)`, { search: `%${query.search}%` });
        }
        return builder;
    }
    branchesInScope(context, requested) {
        const granted = [...context.authorizedBranchIds];
        if (requested === undefined)
            return granted;
        return granted.filter((id) => id === requested);
    }
};
WorklistService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        ConfigService])
], WorklistService);
export { WorklistService };
function toRow(raw) {
    const name = [raw.first_name, raw.last_name].filter(Boolean).join(" ").trim();
    return {
        orderItemId: raw.order_item_id,
        orderId: raw.order_id,
        orderNumber: raw.order_number,
        priority: raw.priority,
        branchId: raw.branch_id,
        stage: raw.stage,
        test: raw.test_id === null || raw.test_name === null || raw.test_code === null
            ? null
            : {
                id: raw.test_id,
                name: raw.test_name,
                code: raw.test_code,
                resultType: raw.result_type ?? "QUANTITATIVE",
            },
        department: raw.department_id === null || raw.department_name === null
            ? null
            : { id: raw.department_id, name: raw.department_name },
        patient: raw.patient_id === null
            ? null
            : { id: raw.patient_id, name: name === "" ? "—" : name, code: raw.patient_code },
        sample: raw.sample_id === null || raw.barcode === null
            ? null
            : { id: raw.sample_id, barcode: raw.barcode, receivedAt: raw.received_at },
        elapsedMinutes: raw.elapsed_minutes === null ? null : Math.round(Number(raw.elapsed_minutes)),
        turnaroundTarget: raw.turnaround_target,
        breached: raw.breached,
    };
}
//# sourceMappingURL=worklist.service.js.map