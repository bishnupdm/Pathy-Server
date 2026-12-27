var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, } from "@nestjs/common";
import { DataSource, Not } from "typeorm";
import { Invoice } from "../billing/entities/invoice.entity.js";
import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { PlanLimitsService } from "../common/features/plan-limits.service.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import { phoneDigits } from "../common/http/phone-digits.js";
import { PackageTest } from "../master-data/entities/package-test.entity.js";
import { Package } from "../master-data/entities/package.entity.js";
import { Test } from "../master-data/entities/test.entity.js";
import { assertSpecimenConfigured, needsSpecimenConfiguration, } from "../master-data/specimen-configuration.js";
import { NumberScope, NumberingService } from "../numbering/numbering.service.js";
import { SamplesService } from "../samples/samples.service.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { Visit } from "../visits/entities/visit.entity.js";
import { OrderItem } from "./entities/order-item.entity.js";
import { Order } from "./entities/order.entity.js";
const ALLOWED_TRANSITIONS = {
    CONFIRMED: ["IN_PROGRESS", "COMPLETED", "CANCELLED"],
    IN_PROGRESS: ["COMPLETED", "CANCELLED"],
    COMPLETED: [],
    CANCELLED: [],
};
const liveBill = (extra = "") => `EXISTS (
  SELECT 1 FROM "invoices" i
   WHERE i."order_id" = "order"."id" AND i."tenant_id" = "order"."tenant_id"
     AND i."status" <> 'CANCELLED' ${extra}
)`;
const URGENCY = `
  CASE
    WHEN "order"."status" IN ('COMPLETED', 'CANCELLED') THEN 2
    WHEN "order"."priority" = 'STAT' THEN 0
    WHEN "order"."priority" = 'URGENT' THEN 1
    ELSE 2
  END
`;
let OrdersService = class OrdersService {
    repositories;
    numbering;
    samples;
    dataSource;
    plan;
    constructor(repositories, numbering, samples, dataSource, plan) {
        this.repositories = repositories;
        this.numbering = numbering;
        this.samples = samples;
        this.dataSource = dataSource;
        this.plan = plan;
    }
    async list(context, query) {
        const { page, pageSize, skip, take } = paginationOf(query);
        if (context.authorizedBranchIds.length === 0) {
            return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
        }
        const builder = this.listQuery(context, query);
        const direction = query.sort === "OLDEST" || query.sort === "URGENT" ? "ASC" : "DESC";
        if (query.sort === "URGENT")
            builder.orderBy(URGENCY, "ASC");
        const [orders, total] = await builder
            .addOrderBy("order.createdAt", direction)
            .addOrderBy("order.id", direction)
            .offset(skip)
            .limit(take)
            .getManyAndCount();
        const [tests, bills] = await Promise.all([
            this.testsFor(context, orders),
            this.billsFor(context, orders),
        ]);
        return {
            rows: orders.map((order) => ({
                ...order,
                ...(tests.get(order.id) ?? { tests: [], lines: { total: 0, reported: 0 } }),
                ...(bills === null ? {} : { bill: bills.get(order.id) ?? null }),
            })),
            meta: paginatedMeta(page, pageSize, total),
        };
    }
    async summary(context, query) {
        const counts = {
            CONFIRMED: 0,
            IN_PROGRESS: 0,
            COMPLETED: 0,
            CANCELLED: 0,
        };
        if (context.authorizedBranchIds.length === 0)
            return { total: 0, counts };
        const raw = await this.listQuery(context, { ...query, status: "ALL" })
            .select("order.status", "status")
            .addSelect("count(*)", "count")
            .groupBy("order.status")
            .getRawMany();
        for (const row of raw)
            counts[row.status] = Number(row.count);
        return { total: raw.reduce((sum, row) => sum + Number(row.count), 0), counts };
    }
    async money(context, query) {
        const zero = "0.00";
        const empty = {
            cases: 0,
            price: zero,
            discount: zero,
            value: zero,
            received: zero,
            due: zero,
            notBilled: { cases: 0, value: zero },
        };
        if (context.authorizedBranchIds.length === 0)
            return empty;
        const sum = (expression, only = "") => `round(coalesce(sum(${expression})${only}, 0), 2)`;
        const row = await this.listQuery(context, query)
            .leftJoin(Invoice, "bill", "bill.orderId = order.id AND bill.tenantId = order.tenantId AND bill.status <> 'CANCELLED'")
            .andWhere("order.status <> 'CANCELLED'")
            .select("count(*)", "cases")
            .addSelect(sum("coalesce(bill.subtotal, order.totalAmount)"), "price")
            .addSelect(sum("coalesce(bill.discount, order.discountAmount)"), "discount")
            .addSelect(sum("coalesce(bill.total, order.netAmount)"), "value")
            .addSelect(sum("bill.paidAmount"), "received")
            .addSelect(sum("bill.balanceAmount"), "due")
            .addSelect("count(*) FILTER (WHERE bill.id IS NULL)", "unbilled")
            .addSelect(sum("order.netAmount", " FILTER (WHERE bill.id IS NULL)"), "unbilledValue")
            .getRawOne();
        if (!row)
            return empty;
        const { cases, unbilled, unbilledValue, ...amounts } = row;
        return {
            cases: Number(cases),
            ...amounts,
            notBilled: { cases: Number(unbilled), value: unbilledValue },
        };
    }
    listQuery(context, query) {
        const builder = this.repositories
            .for(Order, context)
            .createQueryBuilder("order")
            .leftJoinAndSelect("order.patient", "patient")
            .leftJoinAndSelect("order.visit", "visit")
            .leftJoinAndSelect("visit.doctor", "doctor")
            .leftJoinAndSelect("order.branch", "branch")
            .andWhere("order.branchId IN (:...authorizedBranches)", {
            authorizedBranches: context.authorizedBranchIds,
        });
        if (query.branchId)
            builder.andWhere("order.branchId = :branchId", { branchId: query.branchId });
        if (query.patientId) {
            builder.andWhere("order.patientId = :patientId", { patientId: query.patientId });
        }
        if (query.visitId)
            builder.andWhere("order.visitId = :visitId", { visitId: query.visitId });
        if (query.status === "LIVE")
            builder.andWhere("order.status <> 'CANCELLED'");
        else if (query.status && query.status !== "ALL") {
            builder.andWhere("order.status = :status", { status: query.status });
        }
        if (query.priority)
            builder.andWhere("order.priority = :priority", { priority: query.priority });
        if (query.doctorId)
            builder.andWhere("visit.doctorId = :doctorId", { doctorId: query.doctorId });
        if (query.from)
            builder.andWhere("order.createdAt >= :from", { from: query.from });
        if (query.to) {
            builder.andWhere("order.createdAt < (CAST(:to AS date) + interval '1 day')", {
                to: query.to,
            });
        }
        if (query.bill) {
            if (!context.permissions.has("billing:read")) {
                throw new ForbiddenException({
                    code: ApiErrorCode.FORBIDDEN,
                    message: "Filtering by bill needs billing:read.",
                });
            }
            builder.andWhere(query.bill !== "NONE"
                ? liveBill(`AND i."balance_amount" ${query.bill === "DUE" ? ">" : "="} 0`)
                : `NOT ${liveBill()} AND "order"."status" <> 'CANCELLED'`);
        }
        if (query.search) {
            const phone = phoneDigits(query.search);
            builder.andWhere(`("order"."order_number" ILIKE :search` +
                ` OR "patient"."patient_code" ILIKE :search` +
                ` OR "patient"."first_name" ILIKE :search` +
                ` OR "patient"."last_name" ILIKE :search` +
                ` OR ("patient"."first_name" || ' ' || coalesce("patient"."last_name", '')) ILIKE :search` +
                (phone ? ` OR regexp_replace("patient"."phone", '\\D', '', 'g') LIKE :phone` : "") +
                `)`, {
                search: `%${query.search.trim().replace(/\s+/g, " ")}%`,
                ...(phone ? { phone: `%${phone}%` } : {}),
            });
        }
        return builder;
    }
    async testsFor(context, orders) {
        const grouped = new Map();
        if (orders.length === 0)
            return grouped;
        const items = await this.repositories
            .for(OrderItem, context)
            .createQueryBuilder("item")
            .innerJoinAndSelect("item.test", "test")
            .andWhere("item.orderId IN (:...orderIds)", { orderIds: orders.map((order) => order.id) })
            .andWhere("item.status <> 'CANCELLED'")
            .orderBy("test.name", "ASC")
            .addOrderBy("item.id", "ASC")
            .getMany();
        for (const item of items) {
            const entry = grouped.get(item.orderId) ?? { tests: [], lines: { total: 0, reported: 0 } };
            entry.tests.push({ name: item.test?.name ?? "" });
            entry.lines.total += 1;
            if (item.status === "COMPLETED")
                entry.lines.reported += 1;
            grouped.set(item.orderId, entry);
        }
        return grouped;
    }
    async billsFor(context, orders) {
        if (!context.permissions.has("billing:read"))
            return null;
        if (orders.length === 0)
            return new Map();
        const invoices = await this.repositories
            .for(Invoice, context)
            .createQueryBuilder("invoice")
            .andWhere("invoice.orderId IN (:...orderIds)", { orderIds: orders.map((order) => order.id) })
            .andWhere("invoice.status <> 'CANCELLED'")
            .getMany();
        return new Map(invoices.map((invoice) => [
            invoice.orderId,
            {
                id: invoice.id,
                invoiceNumber: invoice.invoiceNumber,
                status: invoice.status,
                discount: invoice.discount,
                total: invoice.total,
                paidAmount: invoice.paidAmount,
                balanceAmount: invoice.balanceAmount,
            },
        ]));
    }
    async findOne(context, id) {
        const order = await this.itemsQuery(context).andWhere("order.id = :id", { id }).getOne();
        if (!order) {
            throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
        }
        this.assertVisibleBranch(context, order);
        return order;
    }
    async create(context, dto) {
        if (dto.id) {
            const existing = await this.repositories
                .for(Order, context)
                .findOne({ where: { id: dto.id } });
            if (existing)
                return this.findOne(context, existing.id);
        }
        await this.plan.assertRoomForCase(context);
        const visit = await this.repositories.for(Visit, context).findByIdOrFail(dto.visitId);
        this.repositories.assertBranchAuthorized(context, visit.branchId);
        if (visit.status !== "OPEN") {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: `This visit is ${visit.status.toLowerCase()} and cannot take new orders.`,
            });
        }
        const created = await this.insertOrder(context, dto, visit);
        return this.findOne(context, created);
    }
    async insertOrder(context, dto, visit) {
        try {
            return await this.dataSource.transaction(async (manager) => {
                const orders = this.repositories.inTransaction(Order, context, manager);
                const orderNumber = await this.numbering.next(manager, NumberScope.ORDER, context.tenantId, visit.branchId);
                const order = await orders.insert({
                    ...(dto.id ? { id: dto.id } : {}),
                    branchId: visit.branchId,
                    patientId: visit.patientId,
                    visitId: visit.id,
                    orderNumber,
                    status: "CONFIRMED",
                    priority: dto.priority ?? "ROUTINE",
                    totalAmount: "0",
                    discountAmount: "0",
                    netAmount: "0",
                    createdBy: context.userId,
                    version: 1,
                });
                await this.writeLines(context, manager, order.id, dto.items, new Set());
                await this.recalculateTotals(manager, context, order.id);
                await this.samples.planForOrder(manager, context, order.id);
                return order.id;
            });
        }
        catch (error) {
            if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION)
                throw error;
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "That order identifier is already in use. Generate a new one and retry.",
            });
        }
    }
    async addItems(context, id, dto) {
        const order = await this.findOne(context, id);
        this.assertOpenForChanges(order);
        const alreadyOrdered = new Set(order.items
            .filter((item) => item.testId !== null && item.status !== "CANCELLED")
            .map((item) => item.testId));
        await this.dataSource.transaction(async (manager) => {
            await this.lockUninvoiced(manager, context, order.id);
            await this.writeLines(context, manager, order.id, dto.items, alreadyOrdered);
            await this.recalculateTotals(manager, context, order.id);
            await this.samples.planForOrder(manager, context, order.id);
        });
        return this.findOne(context, id);
    }
    async writeLines(context, manager, orderId, lines, alreadyOrdered) {
        const resolved = await this.resolveLines(context, manager, lines, alreadyOrdered);
        const items = this.repositories.inTransaction(OrderItem, context, manager);
        for (const line of resolved) {
            await items.insert({
                orderId,
                testId: line.testId,
                packageId: line.packageId,
                price: line.price,
                discount: line.discount,
                status: "PENDING",
            });
        }
    }
    async resolveLines(context, manager, lines, alreadyOrdered) {
        const tests = this.repositories.inTransaction(Test, context, manager);
        const packages = this.repositories.inTransaction(Package, context, manager);
        const resolved = [];
        const seen = new Set(alreadyOrdered);
        const unconfigured = [];
        for (const line of lines) {
            const hasTest = line.testId !== undefined;
            const hasPackage = line.packageId !== undefined;
            if (hasTest === hasPackage) {
                throw new BadRequestException({
                    code: ApiErrorCode.VALIDATION_FAILED,
                    message: "Each order line names either a test or a package, not both and not neither.",
                });
            }
            if (line.testId !== undefined) {
                const test = await tests.findByIdOrFail(line.testId);
                this.assertOrderable(test.status, "test", test.name);
                this.claim(seen, test.id, test.name);
                if (needsSpecimenConfiguration(test))
                    unconfigured.push(test);
                resolved.push({
                    testId: test.id,
                    packageId: null,
                    price: test.price,
                    discount: line.discount ?? "0",
                });
                continue;
            }
            const bundle = await packages.findByIdOrFail(line.packageId);
            this.assertOrderable(bundle.status, "package", bundle.name);
            const contents = await this.packageContents(context, manager, bundle.id);
            if (contents.length === 0) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: `The package "${bundle.name}" has no tests in it and cannot be ordered.`,
                });
            }
            resolved.push({
                testId: null,
                packageId: bundle.id,
                price: bundle.price,
                discount: line.discount ?? "0",
            });
            for (const test of contents) {
                this.claim(seen, test.id, test.name, bundle.name);
                if (needsSpecimenConfiguration(test))
                    unconfigured.push(test);
                resolved.push({ testId: test.id, packageId: bundle.id, price: "0", discount: "0" });
            }
        }
        assertSpecimenConfigured(unconfigured);
        return resolved;
    }
    async packageContents(context, manager, packageId) {
        return this.repositories
            .inTransaction(Test, context, manager)
            .createQueryBuilder("test")
            .innerJoin(PackageTest, "link", "link.test_id = test.id AND link.tenant_id = test.tenant_id")
            .andWhere("link.package_id = :packageId", { packageId })
            .orderBy("test.name", "ASC")
            .getMany();
    }
    claim(seen, testId, testName, viaPackage) {
        if (!seen.has(testId)) {
            seen.add(testId);
            return;
        }
        throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: viaPackage
                ? `"${testName}" is already on this order, and the package "${viaPackage}" contains it too.`
                : `"${testName}" is already on this order.`,
        });
    }
    assertOrderable(status, kind, name) {
        if (status === "ACTIVE")
            return;
        throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: `The ${kind} "${name}" has been retired and can no longer be ordered.`,
        });
    }
    async recalculateTotals(manager, context, orderId) {
        await manager.query(`UPDATE "orders" AS o
          SET "total_amount"    = t.total,
              "discount_amount" = t.discount,
              "net_amount"      = t.net,
              "updated_at"      = now()
         FROM (
           SELECT coalesce(sum("price"), 0)      AS total,
                  coalesce(sum("discount"), 0)   AS discount,
                  coalesce(sum("net_amount"), 0) AS net
             FROM "order_items"
            WHERE "order_id" = $1
              AND "tenant_id" = $2
              AND "status" <> 'CANCELLED'
         ) AS t
        WHERE o."id" = $1
          AND o."tenant_id" = $2`, [orderId, context.tenantId]);
    }
    async update(context, id, dto) {
        const { expectedVersion, ...changes } = dto;
        const order = await this.findOne(context, id);
        this.assertOpenForChanges(order);
        const defined = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
        const result = await this.repositories.for(Order, context).update({ id, version: expectedVersion ?? order.version }, {
            ...defined,
            version: order.version + 1,
        });
        if (result.affected === 0) {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "This order has been changed by someone else since you loaded it. " +
                    "Reload it and reapply your changes.",
            });
        }
        return this.findOne(context, id);
    }
    async setStatus(context, id, status) {
        return this.transition(context, id, status);
    }
    async cancel(context, id) {
        const order = await this.findOne(context, id);
        if (order.status === "CANCELLED")
            return order;
        this.assertTransitionAllowed(order.status, "CANCELLED");
        await this.dataSource.transaction(async (manager) => {
            await this.lockUninvoiced(manager, context, id);
            await this.repositories
                .inTransaction(Order, context, manager)
                .update({ id }, { status: "CANCELLED", version: order.version + 1 });
        });
        return this.findOne(context, id);
    }
    async transition(context, id, status) {
        const order = await this.findOne(context, id);
        if (order.status === status)
            return order;
        this.assertTransitionAllowed(order.status, status);
        await this.repositories
            .for(Order, context)
            .update({ id }, { status, version: order.version + 1 });
        return this.findOne(context, id);
    }
    async setItemStatus(context, orderId, itemId, status) {
        const order = await this.findOne(context, orderId);
        this.assertOpenForChanges(order);
        const item = order.items.find((candidate) => candidate.id === itemId);
        if (!item) {
            throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
        }
        const affected = item.packageId !== null && item.testId === null
            ? order.items
                .filter((candidate) => candidate.packageId === item.packageId)
                .map((candidate) => candidate.id)
            : [itemId];
        await this.dataSource.transaction(async (manager) => {
            await this.lockUninvoiced(manager, context, orderId);
            if (status === "CANCELLED") {
                await this.samples.assertItemsNotDrawn(manager, context, affected);
            }
            await this.repositories
                .inTransaction(OrderItem, context, manager)
                .update({ id: itemId }, { status });
            if (item.packageId !== null && item.testId === null) {
                await manager
                    .createQueryBuilder()
                    .update(OrderItem)
                    .set({ status })
                    .where("order_id = :orderId", { orderId })
                    .andWhere("tenant_id = :tenantId", { tenantId: context.tenantId })
                    .andWhere("package_id = :packageId", { packageId: item.packageId })
                    .execute();
            }
            await this.recalculateTotals(manager, context, orderId);
            await this.samples.planForOrder(manager, context, orderId);
        });
        return this.findOne(context, orderId);
    }
    async setItemDiscount(context, orderId, itemId, discount) {
        const order = await this.findOne(context, orderId);
        this.assertOpenForChanges(order);
        const item = order.items.find((candidate) => candidate.id === itemId);
        if (!item) {
            throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
        }
        try {
            await this.dataSource.transaction(async (manager) => {
                await this.lockUninvoiced(manager, context, orderId);
                await this.repositories
                    .inTransaction(OrderItem, context, manager)
                    .update({ id: itemId }, { discount });
                await this.recalculateTotals(manager, context, orderId);
            });
        }
        catch (error) {
            if (sqlStateOf(error) !== SqlState.CHECK_VIOLATION)
                throw error;
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: "A discount cannot exceed the price of the line it applies to.",
            });
        }
        return this.findOne(context, orderId);
    }
    async lockUninvoiced(manager, context, orderId) {
        await manager.query(`SELECT "id" FROM "orders" WHERE "id" = $1 AND "tenant_id" = $2 FOR UPDATE`, [orderId, context.tenantId]);
        const invoiced = await this.repositories
            .inTransaction(Invoice, context, manager)
            .exists({ orderId, status: Not("CANCELLED") });
        if (!invoiced)
            return;
        throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: "This order has been invoiced and can no longer be changed. " +
                "Cancel the invoice first if it needs amending.",
        });
    }
    assertTransitionAllowed(from, to) {
        if (ALLOWED_TRANSITIONS[from].includes(to))
            return;
        throw new BadRequestException({
            code: ApiErrorCode.VALIDATION_FAILED,
            message: `A ${from.toLowerCase().replace("_", " ")} order cannot be marked ${to
                .toLowerCase()
                .replace("_", " ")}.`,
        });
    }
    assertOpenForChanges(order) {
        if (order.status === "CONFIRMED" || order.status === "IN_PROGRESS")
            return;
        throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: `This order is ${order.status.toLowerCase()} and can no longer be changed.`,
        });
    }
    itemsQuery(context) {
        return (this.repositories
            .for(Order, context)
            .createQueryBuilder("order")
            .leftJoinAndSelect("order.patient", "patient")
            .leftJoinAndSelect("order.visit", "visit")
            .leftJoinAndSelect("visit.doctor", "doctor")
            .leftJoinAndSelect("order.branch", "branch")
            .leftJoinAndSelect("order.items", "item")
            .leftJoinAndSelect("item.test", "test")
            .leftJoinAndSelect("item.package", "package")
            .orderBy("item.packageId", "ASC", "NULLS FIRST")
            .addOrderBy("test.name", "ASC", "NULLS FIRST"));
    }
    assertVisibleBranch(context, order) {
        if (context.authorizedBranchIds.includes(order.branchId))
            return;
        throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
    }
};
OrdersService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        NumberingService,
        SamplesService,
        DataSource,
        PlanLimitsService])
], OrdersService);
export { OrdersService };
//# sourceMappingURL=orders.service.js.map