var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { DocumentTemplatesService } from "../documents/document-templates.service.js";
import { BadRequestException, ConflictException, Injectable, NotFoundException, } from "@nestjs/common";
import { DataSource } from "typeorm";
import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { phoneDigits } from "../common/http/phone-digits.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import { NumberScope, NumberingService } from "../numbering/numbering.service.js";
import { Order } from "../orders/entities/order.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { Invoice } from "./entities/invoice.entity.js";
import { Payment } from "./entities/payment.entity.js";
import { INVOICE_AGES } from "./dto/billing.dto.js";
const DAYS_OLD = "(current_date - CAST(invoice.createdAt AS date))";
const AGE_PREDICATE = {
    "0_7": `${DAYS_OLD} <= 7`,
    "8_30": `${DAYS_OLD} BETWEEN 8 AND 30`,
    "31_90": `${DAYS_OLD} BETWEEN 31 AND 90`,
    OVER_90: `${DAYS_OLD} > 90`,
};
const OUTSTANDING = ["ISSUED", "PARTIALLY_PAID"];
let BillingService = class BillingService {
    repositories;
    numbering;
    templates;
    dataSource;
    constructor(repositories, numbering, templates, dataSource) {
        this.repositories = repositories;
        this.numbering = numbering;
        this.templates = templates;
        this.dataSource = dataSource;
    }
    async listInvoices(context, query) {
        const { page, pageSize, skip, take } = paginationOf(query);
        if (context.authorizedBranchIds.length === 0) {
            return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
        }
        const builder = this.invoiceQuery(context);
        if (query.sort === "LARGEST_DUE")
            builder.orderBy("invoice.balanceAmount", "DESC");
        builder
            .addOrderBy("invoice.createdAt", query.sort === "OLDEST" ? "ASC" : "DESC")
            .addOrderBy("invoice.id", "DESC")
            .skip(skip)
            .take(take);
        this.applyInvoiceFilters(builder, query);
        const [rows, total] = await builder.getManyAndCount();
        return { rows, meta: paginatedMeta(page, pageSize, total) };
    }
    async summariseInvoices(context, query) {
        const empty = { count: 0, billed: "0.00", received: "0.00", due: "0.00" };
        if (context.authorizedBranchIds.length === 0)
            return empty;
        const builder = this.invoiceQuery(context).andWhere("invoice.status <> 'CANCELLED'");
        this.applyInvoiceFilters(builder, query);
        const row = await builder
            .select("count(*)", "count")
            .addSelect("round(coalesce(sum(invoice.total), 0), 2)", "billed")
            .addSelect("round(coalesce(sum(invoice.paidAmount), 0), 2)", "received")
            .addSelect("round(coalesce(sum(invoice.balanceAmount), 0), 2)", "due")
            .getRawOne();
        if (!row)
            return empty;
        return {
            count: Number(row.count),
            billed: row.billed,
            received: row.received,
            due: row.due,
        };
    }
    async ageing(context, query) {
        const ages = Object.fromEntries(INVOICE_AGES.map((age) => [age, { count: 0, due: "0.00" }]));
        if (context.authorizedBranchIds.length === 0)
            return ages;
        const builder = this.invoiceQuery(context);
        this.applyInvoiceFilters(builder, { ...query, age: undefined, status: "OUTSTANDING" });
        builder.select("1", "one");
        INVOICE_AGES.forEach((age, index) => {
            const only = `FILTER (WHERE ${AGE_PREDICATE[age]})`;
            builder
                .addSelect(`count(*) ${only}`, `count_${String(index)}`)
                .addSelect(`round(coalesce(sum(invoice.balanceAmount) ${only}, 0), 2)`, `due_${String(index)}`);
        });
        const row = await builder.getRawOne();
        INVOICE_AGES.forEach((age, index) => {
            ages[age] = {
                count: Number(row?.[`count_${String(index)}`] ?? 0),
                due: row?.[`due_${String(index)}`] ?? "0.00",
            };
        });
        return ages;
    }
    async findInvoice(context, id) {
        const invoice = await this.invoiceQuery(context).andWhere("invoice.id = :id", { id }).getOne();
        if (!invoice) {
            throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
        }
        this.assertVisibleBranch(context, invoice.branchId);
        return invoice;
    }
    async createInvoice(context, dto) {
        if (dto.id) {
            const existing = await this.repositories
                .for(Invoice, context)
                .findOne({ where: { id: dto.id } });
            if (existing)
                return this.findInvoice(context, existing.id);
        }
        const order = await this.repositories.for(Order, context).findByIdOrFail(dto.orderId);
        this.repositories.assertBranchAuthorized(context, order.branchId);
        if (order.status === "CANCELLED") {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "This order was cancelled and cannot be invoiced.",
            });
        }
        const created = await this.insertInvoice(context, dto, order.branchId);
        return this.findInvoice(context, created);
    }
    async insertInvoice(context, dto, branchId) {
        const templateVersionId = await this.templates.currentVersionId(context, branchId, "INVOICE");
        try {
            return await this.dataSource.transaction(async (manager) => {
                const invoiceNumber = await this.numbering.next(manager, NumberScope.INVOICE, context.tenantId, branchId);
                const rows = await manager.query(`INSERT INTO "invoices" (
             "id", "tenant_id", "branch_id", "order_id", "invoice_number",
             "subtotal", "discount", "tax", "paid_amount", "status", "version",
             "template_version_id"
           )
           SELECT coalesce($1::uuid, gen_random_uuid()),
                  o."tenant_id",
                  o."branch_id",
                  o."id",
                  $2,
                  o."total_amount",
                  o."discount_amount" + $3::numeric,
                  $4::numeric,
                  0,
                  CASE
                    WHEN o."total_amount" - (o."discount_amount" + $3::numeric) + $4::numeric <= 0
                      THEN 'PAID'
                    ELSE 'ISSUED'
                  END,
                  1,
                  $7::uuid
             FROM "orders" o
            WHERE o."id" = $5
              AND o."tenant_id" = $6
              FOR UPDATE
           RETURNING "id"`, [
                    dto.id ?? null,
                    invoiceNumber,
                    dto.additionalDiscount ?? "0",
                    dto.tax ?? "0",
                    dto.orderId,
                    context.tenantId,
                    templateVersionId,
                ]);
                const id = rows[0]?.id;
                if (!id) {
                    throw new NotFoundException({
                        code: ApiErrorCode.NOT_FOUND,
                        message: "Record not found.",
                    });
                }
                return id;
            });
        }
        catch (error) {
            if (sqlStateOf(error) === SqlState.UNIQUE_VIOLATION) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: "This order has already been invoiced.",
                });
            }
            if (sqlStateOf(error) === SqlState.CHECK_VIOLATION) {
                throw new BadRequestException({
                    code: ApiErrorCode.VALIDATION_FAILED,
                    message: "The total discount cannot exceed the amount charged for this order.",
                });
            }
            throw error;
        }
    }
    async cancelInvoice(context, id) {
        const invoice = await this.findInvoice(context, id);
        if (invoice.status === "CANCELLED")
            return invoice;
        const result = await this.repositories
            .for(Invoice, context)
            .update({ id, paidAmount: "0" }, { status: "CANCELLED", version: invoice.version + 1 });
        if (result.affected === 0) {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "This invoice has payments recorded against it. " +
                    "Void those payments before cancelling it.",
            });
        }
        return this.findInvoice(context, id);
    }
    async listPayments(context, query) {
        const { page, pageSize, skip, take } = paginationOf(query);
        if (context.authorizedBranchIds.length === 0) {
            return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
        }
        const builder = this.repositories
            .for(Payment, context)
            .createQueryBuilder("payment")
            .leftJoinAndSelect("payment.invoice", "invoice")
            .leftJoinAndSelect("payment.branch", "branch")
            .leftJoin("payment.createdByUser", "receivedBy")
            .addSelect(["receivedBy.id", "receivedBy.name"])
            .leftJoin("payment.voidedByUser", "voidedBy")
            .addSelect(["voidedBy.id", "voidedBy.name"])
            .andWhere("payment.branchId IN (:...authorizedBranches)", {
            authorizedBranches: context.authorizedBranchIds,
        })
            .orderBy("payment.paidAt", "DESC")
            .skip(skip)
            .take(take);
        if (query.branchId) {
            builder.andWhere("payment.branchId = :branchId", { branchId: query.branchId });
        }
        if (query.invoiceId) {
            builder.andWhere("payment.invoiceId = :invoiceId", { invoiceId: query.invoiceId });
        }
        if (query.method)
            builder.andWhere("payment.method = :method", { method: query.method });
        if (query.status && query.status !== "ALL") {
            builder.andWhere("payment.status = :status", { status: query.status });
        }
        if (query.from)
            builder.andWhere("payment.paidAt >= :from", { from: query.from });
        if (query.to) {
            builder.andWhere("payment.paidAt < (:to::date + interval '1 day')", { to: query.to });
        }
        if (query.search) {
            builder.andWhere("(payment.paymentNumber ILIKE :search" +
                " OR payment.reference ILIKE :search" +
                " OR invoice.invoiceNumber ILIKE :search)", { search: `%${query.search}%` });
        }
        const [rows, total] = await builder.getManyAndCount();
        return { rows, meta: paginatedMeta(page, pageSize, total) };
    }
    async findPayment(context, id) {
        const payment = await this.repositories
            .for(Payment, context)
            .createQueryBuilder("payment")
            .leftJoinAndSelect("payment.invoice", "invoice")
            .leftJoinAndSelect("payment.branch", "branch")
            .leftJoin("payment.createdByUser", "receivedBy")
            .addSelect(["receivedBy.id", "receivedBy.name"])
            .leftJoin("payment.voidedByUser", "voidedBy")
            .addSelect(["voidedBy.id", "voidedBy.name"])
            .andWhere("payment.id = :id", { id })
            .getOne();
        if (!payment) {
            throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
        }
        this.assertVisibleBranch(context, payment.branchId);
        return payment;
    }
    async recordPayment(context, dto) {
        if (dto.id) {
            const existing = await this.repositories
                .for(Payment, context)
                .findOne({ where: { id: dto.id } });
            if (existing)
                return this.findPayment(context, existing.id);
        }
        const invoice = await this.repositories.for(Invoice, context).findByIdOrFail(dto.invoiceId);
        const templateVersionId = await this.templates.currentVersionId(context, invoice.branchId, "RECEIPT");
        const created = await this.settle(context, dto, templateVersionId);
        return this.findPayment(context, created);
    }
    async settle(context, dto, templateVersionId) {
        try {
            return await this.dataSource.transaction(async (manager) => {
                const invoice = await this.lockInvoice(manager, context, dto.invoiceId);
                this.assertVisibleBranch(context, invoice.branch_id);
                if (invoice.status === "CANCELLED") {
                    throw new ConflictException({
                        code: ApiErrorCode.CONFLICT,
                        message: "This invoice was cancelled. Issue a new one before taking payment.",
                    });
                }
                if (invoice.status === "PAID") {
                    throw new ConflictException({
                        code: ApiErrorCode.CONFLICT,
                        message: "This invoice is already settled in full.",
                    });
                }
                const paymentNumber = await this.numbering.next(manager, NumberScope.PAYMENT, context.tenantId, invoice.branch_id);
                const payment = await this.repositories.inTransaction(Payment, context, manager).insert({
                    ...(dto.id ? { id: dto.id } : {}),
                    branchId: invoice.branch_id,
                    invoiceId: invoice.id,
                    paymentNumber,
                    amount: dto.amount,
                    method: dto.method,
                    status: "COMPLETED",
                    reference: dto.reference ?? null,
                    paidAt: dto.paidAt ? new Date(dto.paidAt) : new Date(),
                    createdBy: context.userId,
                    templateVersionId,
                });
                await this.recalculateInvoice(manager, context, invoice.id);
                return payment.id;
            });
        }
        catch (error) {
            if (sqlStateOf(error) === SqlState.UNIQUE_VIOLATION) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: "That payment identifier is already in use. Generate a new one and retry.",
                });
            }
            if (sqlStateOf(error) === SqlState.CHECK_VIOLATION) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: "That payment is more than the outstanding balance on this invoice. " +
                        "Reload it and enter the amount still due.",
                });
            }
            throw error;
        }
    }
    async voidPayment(context, id, reason) {
        const payment = await this.findPayment(context, id);
        if (payment.status === "VOIDED")
            return payment;
        await this.dataSource.transaction(async (manager) => {
            await this.lockInvoice(manager, context, payment.invoiceId);
            await this.repositories
                .inTransaction(Payment, context, manager)
                .update({ id, status: "COMPLETED" }, {
                status: "VOIDED",
                voidReason: reason,
                voidedAt: new Date(),
                voidedBy: context.userId,
            });
            await this.recalculateInvoice(manager, context, payment.invoiceId);
        });
        return this.findPayment(context, id);
    }
    async lockInvoice(manager, context, invoiceId) {
        const rows = await manager.query(`SELECT "id", "branch_id", "status"
         FROM "invoices"
        WHERE "id" = $1
          AND "tenant_id" = $2
        FOR UPDATE`, [invoiceId, context.tenantId]);
        const invoice = rows[0];
        if (!invoice) {
            throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
        }
        return invoice;
    }
    async recalculateInvoice(manager, context, invoiceId) {
        await manager.query(`UPDATE "invoices" AS i
          SET "paid_amount" = p.paid,
              "status"      = CASE
                                WHEN i."status" = 'CANCELLED' THEN 'CANCELLED'
                                WHEN p.paid >= i."subtotal" - i."discount" + i."tax" THEN 'PAID'
                                WHEN p.paid > 0 THEN 'PARTIALLY_PAID'
                                ELSE 'ISSUED'
                              END,
              "version"     = i."version" + 1,
              "updated_at"  = now()
         FROM (
           SELECT coalesce(sum("amount"), 0) AS paid
             FROM "payments"
            WHERE "invoice_id" = $1
              AND "tenant_id"  = $2
              AND "status"     = 'COMPLETED'
         ) AS p
        WHERE i."id" = $1
          AND i."tenant_id" = $2`, [invoiceId, context.tenantId]);
    }
    invoiceQuery(context) {
        return this.repositories
            .for(Invoice, context)
            .createQueryBuilder("invoice")
            .leftJoinAndSelect("invoice.order", "order")
            .leftJoinAndSelect("order.patient", "patient")
            .leftJoinAndSelect("order.visit", "visit")
            .leftJoinAndSelect("visit.doctor", "doctor")
            .leftJoinAndSelect("invoice.branch", "branch")
            .andWhere("invoice.branchId IN (:...authorizedBranches)", {
            authorizedBranches: context.authorizedBranchIds,
        });
    }
    applyInvoiceFilters(builder, query) {
        if (query.branchId) {
            builder.andWhere("invoice.branchId = :branchId", { branchId: query.branchId });
        }
        if (query.orderId)
            builder.andWhere("invoice.orderId = :orderId", { orderId: query.orderId });
        if (query.patientId) {
            builder.andWhere("order.patientId = :patientId", { patientId: query.patientId });
        }
        if (query.status === "OUTSTANDING") {
            builder.andWhere("invoice.status IN (:...outstanding)", { outstanding: OUTSTANDING });
        }
        else if (query.status && query.status !== "ALL") {
            builder.andWhere("invoice.status = :status", { status: query.status });
        }
        if (query.from)
            builder.andWhere("invoice.createdAt >= :from", { from: query.from });
        if (query.to) {
            builder.andWhere("invoice.createdAt < (:to::date + interval '1 day')", { to: query.to });
        }
        if (query.age)
            builder.andWhere(AGE_PREDICATE[query.age]);
        if (query.doctorId) {
            builder.andWhere("visit.doctorId = :doctorId", { doctorId: query.doctorId });
        }
        if (query.search) {
            const phone = phoneDigits(query.search);
            builder.andWhere("(invoice.invoiceNumber ILIKE :search" +
                " OR order.orderNumber ILIKE :search" +
                " OR patient.patientCode ILIKE :search" +
                " OR patient.firstName ILIKE :search" +
                " OR patient.lastName ILIKE :search" +
                " OR (patient.firstName || ' ' || coalesce(patient.lastName, '')) ILIKE :search" +
                (phone ? " OR regexp_replace(patient.phone, '\\D', '', 'g') LIKE :phone" : "") +
                ")", {
                search: `%${query.search.trim().replace(/\s+/g, " ")}%`,
                ...(phone ? { phone: `%${phone}%` } : {}),
            });
        }
    }
    assertVisibleBranch(context, branchId) {
        if (context.authorizedBranchIds.includes(branchId))
            return;
        throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
    }
};
BillingService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        NumberingService,
        DocumentTemplatesService,
        DataSource])
], BillingService);
export { BillingService };
//# sourceMappingURL=billing.service.js.map