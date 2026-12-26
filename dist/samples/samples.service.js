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
import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import { NumberScope, NumberingService } from "../numbering/numbering.service.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import { Order } from "../orders/entities/order.entity.js";
import { assertSpecimenConfigured, groupForCollection, needsSpecimenConfiguration, } from "../master-data/specimen-configuration.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { SampleEvent } from "./entities/sample-event.entity.js";
import { SampleItem } from "./entities/sample-item.entity.js";
import { Sample } from "./entities/sample.entity.js";
const ALLOWED_TRANSITIONS = {
    PENDING: ["COLLECTED"],
    COLLECTED: ["RECEIVED", "REJECTED"],
    RECEIVED: ["REJECTED"],
    REJECTED: [],
};
const OUTSTANDING = ["PENDING", "COLLECTED"];
const SAMPLE_RELATIONS = {
    sampleType: true,
    container: true,
    branch: true,
    order: { patient: true },
    items: { orderItem: { test: true } },
};
const ORDER_SAMPLE_RELATIONS = {
    sampleType: true,
    container: true,
    order: { patient: true },
    items: { orderItem: { test: true } },
};
let SamplesService = class SamplesService {
    repositories;
    numbering;
    dataSource;
    constructor(repositories, numbering, dataSource) {
        this.repositories = repositories;
        this.numbering = numbering;
        this.dataSource = dataSource;
    }
    async planForOrder(manager, context, orderId) {
        const order = await this.repositories
            .inTransaction(Order, context, manager)
            .findByIdOrFail(orderId);
        if (order.status === "CANCELLED" || order.status === "COMPLETED")
            return;
        const unplanned = await this.unplannedLines(manager, context, orderId);
        if (unplanned.length === 0)
            return;
        assertSpecimenConfigured(unplanned
            .map((line) => line.test)
            .filter((test) => Boolean(test))
            .filter((test) => needsSpecimenConfiguration(test)));
        const groups = groupForCollection(unplanned.map((line) => ({
            itemId: line.id,
            sampleTypeId: line.test?.sampleTypeId ?? null,
            containerId: line.test?.containerId ?? null,
        })));
        const pending = await this.repositories
            .inTransaction(Sample, context, manager)
            .find({ where: { orderId, status: "PENDING" } });
        for (const group of groups) {
            const itemIds = group.members.map((member) => member.itemId);
            const existing = pending.find((sample) => sample.sampleTypeId === group.sampleTypeId && sample.containerId === group.containerId);
            if (existing) {
                await this.linkItems(manager, context, existing.id, itemIds);
                continue;
            }
            await this.createSample(manager, context, {
                order,
                sampleTypeId: group.sampleTypeId,
                containerId: group.containerId,
                orderItemIds: itemIds,
                replacesSampleId: null,
            });
        }
    }
    async linkItems(manager, context, sampleId, orderItemIds) {
        const links = this.repositories.inTransaction(SampleItem, context, manager);
        for (const orderItemId of orderItemIds) {
            await links.insert({ sampleId, orderItemId });
        }
    }
    async unplannedLines(manager, context, orderId) {
        return (this.repositories
            .inTransaction(OrderItem, context, manager)
            .createQueryBuilder("item")
            .innerJoinAndSelect("item.test", "test")
            .andWhere("item.orderId = :orderId", { orderId })
            .andWhere("item.status <> 'CANCELLED'")
            .andWhere("test.requiresSpecimen = true")
            .andWhere(`NOT EXISTS (
           SELECT 1
             FROM "sample_items" link
             JOIN "samples" s
               ON s."id" = link."sample_id" AND s."tenant_id" = link."tenant_id"
            WHERE link."order_item_id" = item."id"
              AND link."tenant_id" = item."tenant_id"
              AND s."status" <> 'REJECTED'
         )`)
            .orderBy("item.createdAt", "ASC")
            .getMany());
    }
    async createSample(manager, context, spec) {
        const barcode = await this.numbering.next(manager, NumberScope.SAMPLE, context.tenantId);
        const sample = await this.repositories.inTransaction(Sample, context, manager).insert({
            branchId: spec.order.branchId,
            orderId: spec.order.id,
            sampleTypeId: spec.sampleTypeId,
            containerId: spec.containerId,
            barcode,
            status: "PENDING",
            replacesSampleId: spec.replacesSampleId,
            createdBy: context.userId,
            version: 1,
        });
        await this.linkItems(manager, context, sample.id, spec.orderItemIds);
        await this.appendEvent(manager, context, sample.id, "CREATED", {
            notes: spec.replacesSampleId ? "Replacement for a rejected sample." : null,
        });
        return sample;
    }
    async appendEvent(manager, context, sampleId, eventType, fields) {
        await this.repositories.inTransaction(SampleEvent, context, manager).insert({
            ...(fields.id ? { id: fields.id } : {}),
            sampleId,
            eventType,
            eventTime: fields.eventTime ?? new Date(),
            performedBy: context.userId,
            notes: fields.notes ?? null,
        });
    }
    async list(context, query) {
        const { page, pageSize, skip, take } = paginationOf(query);
        if (context.authorizedBranchIds.length === 0) {
            return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
        }
        const builder = this.repositories
            .for(Sample, context)
            .createQueryBuilder("sample")
            .leftJoinAndSelect("sample.sampleType", "sampleType")
            .leftJoinAndSelect("sample.container", "container")
            .leftJoinAndSelect("sample.branch", "branch")
            .leftJoinAndSelect("sample.order", "order")
            .leftJoinAndSelect("order.patient", "patient")
            .andWhere("sample.branchId IN (:...authorizedBranches)", {
            authorizedBranches: context.authorizedBranchIds,
        })
            .orderBy("sample.createdAt", "DESC")
            .addOrderBy("sample.barcode", "DESC")
            .skip(skip)
            .take(take);
        if (query.branchId) {
            builder.andWhere("sample.branchId = :branchId", { branchId: query.branchId });
        }
        if (query.orderId)
            builder.andWhere("sample.orderId = :orderId", { orderId: query.orderId });
        if (query.patientId) {
            builder.andWhere("order.patientId = :patientId", { patientId: query.patientId });
        }
        if (query.sampleTypeId) {
            builder.andWhere("sample.sampleTypeId = :sampleTypeId", {
                sampleTypeId: query.sampleTypeId,
            });
        }
        if (query.status === "OUTSTANDING") {
            builder.andWhere("sample.status IN (:...outstanding)", { outstanding: OUTSTANDING });
            builder.andWhere("order.status <> 'CANCELLED'");
        }
        else if (query.status && query.status !== "ALL") {
            builder.andWhere("sample.status = :status", { status: query.status });
        }
        if (query.from)
            builder.andWhere("sample.createdAt >= :from", { from: query.from });
        if (query.to) {
            builder.andWhere("sample.createdAt < (:to::date + interval '1 day')", { to: query.to });
        }
        if (query.search) {
            builder.andWhere("(sample.barcode ILIKE :search" +
                " OR order.orderNumber ILIKE :search" +
                " OR patient.patientCode ILIKE :search" +
                " OR patient.firstName ILIKE :search" +
                " OR patient.lastName ILIKE :search)", { search: `%${query.search}%` });
        }
        const [rows, total] = await builder.getManyAndCount();
        return { rows, meta: paginatedMeta(page, pageSize, total) };
    }
    async findOne(context, id) {
        const sample = await this.repositories
            .for(Sample, context)
            .findByIdOrFail(id, { relations: SAMPLE_RELATIONS });
        this.repositories.assertBranchAuthorized(context, sample.branchId);
        return sample;
    }
    async listForOrder(context, orderId) {
        await this.repositories.for(Order, context).assertOwns(orderId);
        return this.repositories.for(Sample, context).find({
            where: { orderId },
            relations: ORDER_SAMPLE_RELATIONS,
            order: { createdAt: "ASC", barcode: "ASC" },
        });
    }
    async listEvents(context, id) {
        await this.findOne(context, id);
        return this.repositories
            .for(SampleEvent, context)
            .createQueryBuilder("event")
            .leftJoin("event.performer", "performer")
            .addSelect(["performer.id", "performer.name", "performer.email"])
            .andWhere("event.sampleId = :sampleId", { sampleId: id })
            .orderBy("event.eventTime", "ASC")
            .addOrderBy("event.createdAt", "ASC")
            .getMany();
    }
    async collect(context, id, dto) {
        return this.transition(context, id, "COLLECTED", dto, (at) => ({ collectedAt: at }));
    }
    async receive(context, id, dto) {
        return this.transition(context, id, "RECEIVED", dto, (at) => ({ receivedAt: at }));
    }
    async reject(context, id, dto) {
        return this.transition(context, id, "REJECTED", dto, (at) => ({ rejectedAt: at, rejectionReason: dto.reason }), async (manager, sample) => {
            if (dto.recollect !== true)
                return;
            const order = await this.repositories
                .inTransaction(Order, context, manager)
                .findByIdOrFail(sample.orderId);
            const itemIds = await this.linkedOrderItemIds(manager, context, sample.id);
            if (itemIds.length === 0)
                return;
            await this.createSample(manager, context, {
                order,
                sampleTypeId: sample.sampleTypeId,
                containerId: sample.containerId,
                orderItemIds: itemIds,
                replacesSampleId: sample.id,
            });
        });
    }
    async transition(context, id, to, dto, stamps, after) {
        const sample = await this.findOne(context, id);
        if (await this.isRecorded(context, id, to, dto.id))
            return sample;
        this.assertTransitionAllowed(sample.status, to);
        if (to !== "REJECTED" && sample.order?.status === "CANCELLED") {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "This order has been cancelled, so its samples are no longer to be collected. " +
                    "Place a new order if the tests are still needed.",
            });
        }
        const at = dto.eventTime ? new Date(dto.eventTime) : new Date();
        try {
            await this.dataSource.transaction(async (manager) => {
                const result = await this.repositories
                    .inTransaction(Sample, context, manager)
                    .update({ id, status: sample.status }, { ...stamps(at), status: to, version: sample.version + 1 });
                if (result.affected === 0) {
                    throw new ConflictException({
                        code: ApiErrorCode.CONFLICT,
                        message: "This sample has been changed by someone else since you loaded it. " +
                            "Reload it and try again.",
                    });
                }
                await this.appendEvent(manager, context, id, to, {
                    id: dto.id,
                    eventTime: at,
                    notes: dto.notes ?? null,
                });
                if (after)
                    await after(manager, sample);
                if (to === "RECEIVED")
                    await this.startWork(manager, context, sample);
            });
        }
        catch (error) {
            if (await this.isRecorded(context, id, to, dto.id))
                return this.findOne(context, id);
            if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION)
                throw error;
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "That event identifier is already in use. Generate a new one and retry.",
            });
        }
        return this.findOne(context, id);
    }
    async isRecorded(context, sampleId, eventType, id) {
        if (id === undefined)
            return false;
        return ((await this.repositories
            .for(SampleEvent, context)
            .count({ where: { id, sampleId, eventType } })) > 0);
    }
    async startWork(manager, context, sample) {
        const orders = this.repositories.inTransaction(Order, context, manager);
        const order = await orders.findByIdOrFail(sample.orderId);
        if (order.status === "CONFIRMED") {
            await orders.update({ id: sample.orderId, status: "CONFIRMED" }, { status: "IN_PROGRESS", version: order.version + 1 });
        }
        const itemIds = await this.linkedOrderItemIds(manager, context, sample.id);
        if (itemIds.length === 0)
            return;
        await this.repositories
            .inTransaction(OrderItem, context, manager)
            .update({ id: In(itemIds), status: "PENDING" }, { status: "IN_PROGRESS" });
    }
    async linkedOrderItemIds(manager, context, sampleId) {
        const links = await this.repositories
            .inTransaction(SampleItem, context, manager)
            .find({ where: { sampleId } });
        return links.map((link) => link.orderItemId);
    }
    async assertItemsNotDrawn(manager, context, orderItemIds) {
        if (orderItemIds.length === 0)
            return;
        const drawn = await this.repositories
            .inTransaction(SampleItem, context, manager)
            .createQueryBuilder("link")
            .innerJoinAndSelect("link.sample", "sample")
            .andWhere("link.orderItemId IN (:...orderItemIds)", { orderItemIds: [...orderItemIds] })
            .andWhere("sample.status IN (:...drawnStatuses)", {
            drawnStatuses: ["COLLECTED", "RECEIVED"],
        })
            .getOne();
        if (!drawn)
            return;
        throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: `Sample ${drawn.sample.barcode} has already been collected for this test, ` +
                "so it can no longer be withdrawn from the order. Reject the sample instead.",
        });
    }
    assertTransitionAllowed(from, to) {
        if (ALLOWED_TRANSITIONS[from].includes(to))
            return;
        throw new BadRequestException({
            code: ApiErrorCode.VALIDATION_FAILED,
            message: `A ${from.toLowerCase()} sample cannot be marked ${to.toLowerCase()}.`,
        });
    }
};
SamplesService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        NumberingService,
        DataSource])
], SamplesService);
export { SamplesService };
//# sourceMappingURL=samples.service.js.map