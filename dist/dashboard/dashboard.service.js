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
import { In, IsNull, Not } from "typeorm";
import { Invoice } from "../billing/entities/invoice.entity.js";
import { Payment } from "../billing/entities/payment.entity.js";
import { FeaturesService } from "../common/features/features.service.js";
import { Doctor } from "../doctors/entities/doctor.entity.js";
import { LabBranding } from "../documents/entities/lab-branding.entity.js";
import { ReportSignatory } from "../files/entities/report-signatory.entity.js";
import { Test } from "../master-data/entities/test.entity.js";
import { needsAttention } from "../master-data/specimen-configuration.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import { Order } from "../orders/entities/order.entity.js";
import { Report } from "../reports/entities/report.entity.js";
import { Sample } from "../samples/entities/sample.entity.js";
import { TenantMembership } from "../tenant/entities/tenant-membership.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
const ATTENTION_ROWS = 5;
const NEW_FOR = "30 days";
const AWAITING_RESULTS = `
  "sample"."status" = 'RECEIVED' AND EXISTS (
    SELECT 1
    FROM "sample_items" si
    JOIN "order_items" oi
      ON oi."id" = si."order_item_id" AND oi."tenant_id" = si."tenant_id"
    WHERE si."sample_id" = "sample"."id"
      AND si."tenant_id" = "sample"."tenant_id"
      AND oi."status" <> 'CANCELLED'
      AND oi."test_id" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM "order_item_results" r
        WHERE r."order_item_id" = oi."id"
          AND r."tenant_id" = oi."tenant_id"
          AND r."status" <> 'DRAFT'
      )
  )
`;
const HAS_RESULT = `
  EXISTS (
    SELECT 1 FROM "order_item_results" r
    WHERE r."order_item_id" = "item"."id"
      AND r."tenant_id" = "item"."tenant_id"
      AND r."status" <> 'DRAFT'
  )
`;
const AWAITING_VERIFICATION = `
  "item"."status" <> 'CANCELLED' AND "item"."test_id" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "order_item_results" r
    WHERE r."order_item_id" = "item"."id"
      AND r."tenant_id" = "item"."tenant_id"
      AND r."status" IN ('SUBMITTED', 'UNDER_VERIFICATION')
  )
`;
const SUBMITTED_AT = `(
  SELECT min(v."created_at") FROM (
    SELECT rv."created_at", r."order_item_id", r."tenant_id"
      FROM "result_versions" rv
      JOIN "results" r ON r."id" = rv."result_id" AND r."tenant_id" = rv."tenant_id"
    UNION ALL
    SELECT mv."created_at", m."order_item_id", m."tenant_id"
      FROM "micro_result_versions" mv
      JOIN "micro_results" m ON m."id" = mv."micro_result_id" AND m."tenant_id" = mv."tenant_id"
    UNION ALL
    SELECT nv."created_at", n."order_item_id", n."tenant_id"
      FROM "narrative_result_versions" nv
      JOIN "narrative_results" n
        ON n."id" = nv."narrative_result_id" AND n."tenant_id" = nv."tenant_id"
  ) v
  WHERE v."order_item_id" = "item"."id" AND v."tenant_id" = "item"."tenant_id"
)`;
const AWAITING_RELEASE = `"report"."status" IN ('GENERATED', 'AMENDED')`;
let DashboardService = class DashboardService {
    repositories;
    features;
    constructor(repositories, features) {
        this.repositories = repositories;
        this.features = features;
    }
    async summary(context, query) {
        const date = query.date ?? new Date().toISOString().slice(0, 10);
        const branchIds = this.branchesInScope(context, query.branchId);
        if (branchIds.length === 0) {
            return { date, branchIds, ...this.emptySections(context) };
        }
        const [orders, samples, results, reports, billing, setup] = await Promise.all([
            context.permissions.has("order:read")
                ? this.ordersSection(context, branchIds, date)
                : undefined,
            context.permissions.has("sample:read") ? this.samplesSection(context, branchIds) : undefined,
            context.permissions.has("result:read") ? this.resultsSection(context, branchIds) : undefined,
            context.permissions.has("report:read") ? this.reportsSection(context, branchIds) : undefined,
            context.permissions.has("billing:read") ? this.billingSection(context, branchIds) : undefined,
            this.setupSection(context),
        ]);
        return { date, branchIds, orders, samples, results, reports, billing, setup };
    }
    async setupSection(context) {
        if (!context.isOwner)
            return undefined;
        const isNew = await this.repositories
            .for(TenantMembership, context)
            .createQueryBuilder("membership")
            .andWhere("membership.isOwner")
            .andWhere("membership.createdAt > now() - CAST(:newFor AS interval)", { newFor: NEW_FOR })
            .getExists();
        if (!isNew)
            return undefined;
        return this.firstSteps(context);
    }
    async firstSteps(context) {
        const [details, tests, team, firstCase] = await Promise.all([
            this.repositories
                .for(LabBranding, context)
                .createQueryBuilder("branding")
                .andWhere("(branding.address <> '' OR branding.phone <> '')")
                .getExists(),
            this.repositories.for(Test, context).exists({}),
            this.repositories.for(TenantMembership, context).exists({ isOwner: false }),
            this.repositories.for(Order, context).exists({}),
        ]);
        return { details, tests, team, firstCase };
    }
    async gettingStarted(context) {
        const [first, logo, signatory, prices, doctor, payment, results, report] = await Promise.all([
            this.firstSteps(context),
            this.repositories.for(LabBranding, context).exists({ logoFileId: Not(IsNull()) }),
            this.repositories.for(ReportSignatory, context).exists({ status: "ACTIVE" }),
            this.testsReady(context),
            this.repositories.for(Doctor, context).exists({}),
            this.repositories.for(Payment, context).exists({ status: "COMPLETED" }),
            this.repositories
                .for(OrderItem, context)
                .createQueryBuilder("item")
                .andWhere(HAS_RESULT)
                .getExists(),
            this.features.isEnabled("reports", context)
                ? this.repositories.for(Report, context).exists({ status: In(["RELEASED", "AMENDED"]) })
                : undefined,
        ]);
        return { ...first, logo, signatory, prices, doctor, payment, results, report };
    }
    async testsReady(context) {
        const tests = this.repositories.for(Test, context);
        const [some, waiting] = await Promise.all([
            tests.exists({ status: "ACTIVE" }),
            tests
                .createQueryBuilder("test")
                .andWhere("test.status = 'ACTIVE'")
                .andWhere(needsAttention("test"))
                .getExists(),
        ]);
        return some && !waiting;
    }
    branchesInScope(context, requested) {
        const granted = [...context.authorizedBranchIds];
        if (requested === undefined)
            return granted;
        return granted.filter((id) => id === requested);
    }
    emptySections(context) {
        return {
            orders: context.permissions.has("order:read")
                ? { today: 0, active: 0, urgent: [] }
                : undefined,
            samples: context.permissions.has("sample:read")
                ? {
                    awaitingCollection: 0,
                    awaitingReception: 0,
                    ...(context.permissions.has("result:read") ? { awaitingResults: 0 } : {}),
                    oldestPending: [],
                }
                : undefined,
            results: context.permissions.has("result:read")
                ? { awaitingVerification: 0, oldestAwaiting: [] }
                : undefined,
            reports: context.permissions.has("report:read")
                ? { awaitingRelease: 0, oldestAwaiting: [] }
                : undefined,
            billing: context.permissions.has("billing:read")
                ? {
                    outstanding: "0.00",
                    unpaidCount: 0,
                    unpaid: [],
                    ...(context.permissions.has("payment:read") ? { recentPayments: [] } : {}),
                }
                : undefined,
        };
    }
    async ordersSection(context, branchIds, date) {
        const scope = (builder) => builder
            .andWhere("order.branchId IN (:...branchIds)", { branchIds })
            .andWhere("order.status <> 'CANCELLED'");
        const counts = await scope(this.repositories.for(Order, context).createQueryBuilder("order"))
            .select(`count(*) FILTER (WHERE "order"."created_at" >= CAST(:date AS date)` +
            ` AND "order"."created_at" < CAST(:date AS date) + interval '1 day')`, "today")
            .addSelect(`count(*) FILTER (WHERE "order"."status" IN ('CONFIRMED', 'IN_PROGRESS'))`, "active")
            .setParameter("date", date)
            .getRawOne();
        const urgent = await scope(this.repositories.for(Order, context).createQueryBuilder("order"))
            .leftJoin("order.patient", "patient")
            .select(`"order"."id"`, "id")
            .addSelect(`"order"."order_number"`, "order_number")
            .addSelect(`"order"."priority"`, "priority")
            .addSelect(`"order"."status"`, "status")
            .addSelect(`"order"."created_at"`, "created_at")
            .addSelect(`"patient"."first_name"`, "first_name")
            .addSelect(`"patient"."last_name"`, "last_name")
            .addSelect(`"patient"."patient_code"`, "patient_code")
            .andWhere("order.priority <> 'ROUTINE'")
            .andWhere("order.status IN ('CONFIRMED', 'IN_PROGRESS')")
            .orderBy(`"order"."created_at"`, "ASC")
            .limit(ATTENTION_ROWS)
            .getRawMany();
        return {
            today: Number(counts?.today ?? 0),
            active: Number(counts?.active ?? 0),
            urgent: urgent.map((row) => ({
                id: row.id,
                orderNumber: row.order_number,
                priority: row.priority,
                status: row.status,
                createdAt: row.created_at,
                patientName: fullName(row.first_name, row.last_name),
                patientCode: row.patient_code,
            })),
        };
    }
    async samplesSection(context, branchIds) {
        const scope = (builder) => builder
            .innerJoin("sample.order", "order")
            .andWhere("sample.branchId IN (:...branchIds)", { branchIds })
            .andWhere("order.status <> 'CANCELLED'");
        const seesResults = context.permissions.has("result:read");
        const countsQuery = scope(this.repositories.for(Sample, context).createQueryBuilder("sample"))
            .select(`count(*) FILTER (WHERE "sample"."status" = 'PENDING')`, "awaitingCollection")
            .addSelect(`count(*) FILTER (WHERE "sample"."status" = 'COLLECTED')`, "awaitingReception");
        if (seesResults) {
            countsQuery.addSelect(`count(*) FILTER (WHERE ${AWAITING_RESULTS})`, "awaitingResults");
        }
        const counts = await countsQuery.getRawOne();
        const oldestPending = await scope(this.repositories.for(Sample, context).createQueryBuilder("sample"))
            .leftJoin("sample.sampleType", "sampleType")
            .leftJoin("order.patient", "patient")
            .select(`"sample"."id"`, "id")
            .addSelect(`"sample"."barcode"`, "barcode")
            .addSelect(`"sample"."created_at"`, "created_at")
            .addSelect(`"sampleType"."name"`, "sample_type_name")
            .addSelect(`"order"."order_number"`, "order_number")
            .addSelect(`"order"."priority"`, "priority")
            .addSelect(`"patient"."first_name"`, "first_name")
            .addSelect(`"patient"."last_name"`, "last_name")
            .addSelect(`"patient"."patient_code"`, "patient_code")
            .andWhere("sample.status = 'PENDING'")
            .orderBy(`CASE "order"."priority" WHEN 'STAT' THEN 0 WHEN 'URGENT' THEN 1 ELSE 2 END`, "ASC")
            .addOrderBy(`"sample"."created_at"`, "ASC")
            .addOrderBy(`"sample"."barcode"`, "ASC")
            .limit(ATTENTION_ROWS)
            .getRawMany();
        return {
            awaitingCollection: Number(counts?.awaitingCollection ?? 0),
            awaitingReception: Number(counts?.awaitingReception ?? 0),
            ...(seesResults ? { awaitingResults: Number(counts?.awaitingResults ?? 0) } : {}),
            oldestPending: oldestPending.map((row) => ({
                id: row.id,
                barcode: row.barcode,
                createdAt: row.created_at,
                sampleTypeName: row.sample_type_name,
                orderNumber: row.order_number,
                priority: row.priority,
                patientName: fullName(row.first_name, row.last_name),
                patientCode: row.patient_code,
            })),
        };
    }
    async resultsSection(context, branchIds) {
        const scope = (builder) => builder
            .innerJoin("item.order", "order")
            .andWhere("order.branchId IN (:...branchIds)", { branchIds })
            .andWhere("order.status <> 'CANCELLED'")
            .andWhere(AWAITING_VERIFICATION);
        const awaitingVerification = await scope(this.repositories.for(OrderItem, context).createQueryBuilder("item")).getCount();
        if (awaitingVerification === 0)
            return { awaitingVerification: 0, oldestAwaiting: [] };
        const oldestAwaiting = await scope(this.repositories.for(OrderItem, context).createQueryBuilder("item"))
            .leftJoin("item.test", "test")
            .leftJoin("departments", "department", `"department"."id" = "test"."department_id"` +
            ` AND "department"."tenant_id" = "test"."tenant_id"`)
            .leftJoin("order.patient", "patient")
            .select(`"item"."id"`, "order_item_id")
            .addSelect(`"order"."id"`, "order_id")
            .addSelect(`"order"."order_number"`, "order_number")
            .addSelect(`"order"."priority"`, "priority")
            .addSelect(`"test"."name"`, "test_name")
            .addSelect(`"department"."name"`, "department_name")
            .addSelect(SUBMITTED_AT, "submitted_at")
            .addSelect(`"patient"."first_name"`, "first_name")
            .addSelect(`"patient"."last_name"`, "last_name")
            .addSelect(`"patient"."patient_code"`, "patient_code")
            .orderBy(`CASE "order"."priority" WHEN 'STAT' THEN 0 WHEN 'URGENT' THEN 1 ELSE 2 END`, "ASC")
            .addOrderBy(SUBMITTED_AT, "ASC", "NULLS LAST")
            .addOrderBy(`"item"."id"`, "ASC")
            .limit(ATTENTION_ROWS)
            .getRawMany();
        return {
            awaitingVerification,
            oldestAwaiting: oldestAwaiting.map((row) => ({
                orderItemId: row.order_item_id,
                orderId: row.order_id,
                orderNumber: row.order_number,
                priority: row.priority,
                testName: row.test_name,
                departmentName: row.department_name,
                submittedAt: row.submitted_at,
                patientName: fullName(row.first_name, row.last_name),
                patientCode: row.patient_code,
            })),
        };
    }
    async reportsSection(context, branchIds) {
        const scope = (builder) => builder
            .andWhere("report.branchId IN (:...branchIds)", { branchIds })
            .andWhere(AWAITING_RELEASE);
        const awaitingRelease = await scope(this.repositories.for(Report, context).createQueryBuilder("report")).getCount();
        if (awaitingRelease === 0)
            return { awaitingRelease: 0, oldestAwaiting: [] };
        const oldestAwaiting = await scope(this.repositories.for(Report, context).createQueryBuilder("report"))
            .leftJoin("report.currentVersion", "version")
            .leftJoin("report.patient", "patient")
            .select(`"report"."id"`, "id")
            .addSelect(`"report"."report_number"`, "report_number")
            .addSelect(`"report"."status"`, "status")
            .addSelect(`"version"."generated_at"`, "generated_at")
            .addSelect(`"patient"."first_name"`, "first_name")
            .addSelect(`"patient"."last_name"`, "last_name")
            .addSelect(`"patient"."patient_code"`, "patient_code")
            .orderBy(`CASE "report"."status" WHEN 'AMENDED' THEN 0 ELSE 1 END`, "ASC")
            .addOrderBy(`"version"."generated_at"`, "ASC", "NULLS LAST")
            .addOrderBy(`"report"."report_number"`, "ASC")
            .limit(ATTENTION_ROWS)
            .getRawMany();
        return {
            awaitingRelease,
            oldestAwaiting: oldestAwaiting.map((row) => ({
                id: row.id,
                reportNumber: row.report_number,
                status: row.status,
                generatedAt: row.generated_at,
                patientName: fullName(row.first_name, row.last_name),
                patientCode: row.patient_code,
            })),
        };
    }
    async billingSection(context, branchIds) {
        const scope = (builder) => builder
            .andWhere("invoice.branchId IN (:...branchIds)", { branchIds })
            .andWhere("invoice.status IN ('ISSUED', 'PARTIALLY_PAID')");
        const totals = await scope(this.repositories.for(Invoice, context).createQueryBuilder("invoice"))
            .select(`CAST(COALESCE(SUM("invoice"."balance_amount"), 0) AS numeric(12,2))`, "outstanding")
            .addSelect("count(*)", "unpaidCount")
            .getRawOne();
        const unpaid = await scope(this.repositories.for(Invoice, context).createQueryBuilder("invoice"))
            .leftJoin("invoice.order", "order")
            .leftJoin("order.patient", "patient")
            .select(`"invoice"."id"`, "id")
            .addSelect(`"invoice"."invoice_number"`, "invoice_number")
            .addSelect(`"invoice"."balance_amount"`, "balance_amount")
            .addSelect(`"invoice"."total"`, "total")
            .addSelect(`"invoice"."status"`, "status")
            .addSelect(`"invoice"."created_at"`, "created_at")
            .addSelect(`"patient"."first_name"`, "first_name")
            .addSelect(`"patient"."last_name"`, "last_name")
            .addSelect(`"patient"."patient_code"`, "patient_code")
            .orderBy(`"invoice"."created_at"`, "ASC")
            .limit(ATTENTION_ROWS)
            .getRawMany();
        const recent = context.permissions.has("payment:read")
            ? await this.repositories
                .for(Payment, context)
                .createQueryBuilder("payment")
                .innerJoin("payment.invoice", "invoice")
                .leftJoin("invoice.order", "order")
                .leftJoin("order.patient", "patient")
                .select(`"payment"."id"`, "id")
                .addSelect(`"payment"."payment_number"`, "payment_number")
                .addSelect(`"payment"."amount"`, "amount")
                .addSelect(`"payment"."method"`, "method")
                .addSelect(`"payment"."status"`, "status")
                .addSelect(`"payment"."paid_at"`, "paid_at")
                .addSelect(`"invoice"."id"`, "invoice_id")
                .addSelect(`"invoice"."invoice_number"`, "invoice_number")
                .addSelect(`"patient"."first_name"`, "first_name")
                .addSelect(`"patient"."last_name"`, "last_name")
                .addSelect(`"patient"."patient_code"`, "patient_code")
                .andWhere("payment.branchId IN (:...branchIds)", { branchIds })
                .orderBy(`"payment"."paid_at"`, "DESC")
                .addOrderBy(`"payment"."id"`, "DESC")
                .limit(ATTENTION_ROWS)
                .getRawMany()
            : undefined;
        return {
            outstanding: totals?.outstanding ?? "0.00",
            unpaidCount: Number(totals?.unpaidCount ?? 0),
            unpaid: unpaid.map((row) => ({
                id: row.id,
                invoiceNumber: row.invoice_number,
                balanceAmount: row.balance_amount,
                total: row.total,
                status: row.status,
                createdAt: row.created_at,
                patientName: fullName(row.first_name, row.last_name),
                patientCode: row.patient_code,
            })),
            ...(recent === undefined
                ? {}
                : {
                    recentPayments: recent.map((row) => ({
                        id: row.id,
                        paymentNumber: row.payment_number,
                        amount: row.amount,
                        method: row.method,
                        status: row.status,
                        paidAt: row.paid_at,
                        invoiceId: row.invoice_id,
                        invoiceNumber: row.invoice_number,
                        patientName: fullName(row.first_name, row.last_name),
                        patientCode: row.patient_code,
                    })),
                }),
        };
    }
};
DashboardService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        FeaturesService])
], DashboardService);
export { DashboardService };
function fullName(first, last) {
    const parts = [first, last].filter((part) => Boolean(part));
    return parts.length > 0 ? parts.join(" ") : null;
}
//# sourceMappingURL=dashboard.service.js.map