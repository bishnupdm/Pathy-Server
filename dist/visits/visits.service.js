var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { BadRequestException, ConflictException, Injectable, NotFoundException, } from "@nestjs/common";
import { DataSource } from "typeorm";
import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import { Doctor } from "../doctors/entities/doctor.entity.js";
import { NumberScope, NumberingService } from "../numbering/numbering.service.js";
import { Patient } from "../patients/entities/patient.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { Visit } from "./entities/visit.entity.js";
const VISIT_RELATIONS = { patient: true, doctor: true, branch: true };
const ALLOWED_TRANSITIONS = {
    OPEN: ["COMPLETED", "CANCELLED"],
    COMPLETED: ["OPEN", "CANCELLED"],
    CANCELLED: [],
};
let VisitsService = class VisitsService {
    repositories;
    numbering;
    dataSource;
    constructor(repositories, numbering, dataSource) {
        this.repositories = repositories;
        this.numbering = numbering;
        this.dataSource = dataSource;
    }
    async list(context, query) {
        const { page, pageSize, skip, take } = paginationOf(query);
        if (context.authorizedBranchIds.length === 0) {
            return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
        }
        const builder = this.repositories
            .for(Visit, context)
            .createQueryBuilder("visit")
            .leftJoinAndSelect("visit.patient", "patient")
            .leftJoinAndSelect("visit.doctor", "doctor")
            .leftJoinAndSelect("visit.branch", "branch")
            .andWhere("visit.branchId IN (:...authorizedBranches)", {
            authorizedBranches: context.authorizedBranchIds,
        })
            .orderBy("visit.visitDate", "DESC")
            .addOrderBy("visit.id", "DESC")
            .skip(skip)
            .take(take);
        if (query.branchId) {
            builder.andWhere("visit.branchId = :branchId", { branchId: query.branchId });
        }
        if (query.patientId) {
            builder.andWhere("visit.patientId = :patientId", { patientId: query.patientId });
        }
        if (query.status && query.status !== "ALL") {
            builder.andWhere("visit.status = :status", { status: query.status });
        }
        if (query.from)
            builder.andWhere("visit.visitDate >= :from", { from: query.from });
        if (query.to) {
            builder.andWhere("visit.visitDate < (:to::date + interval '1 day')", { to: query.to });
        }
        if (query.search) {
            builder.andWhere("(visit.visitNumber ILIKE :search" +
                " OR patient.patientCode ILIKE :search" +
                " OR patient.firstName ILIKE :search" +
                " OR patient.lastName ILIKE :search)", { search: `%${query.search}%` });
        }
        const [rows, total] = await builder.getManyAndCount();
        return { rows, meta: paginatedMeta(page, pageSize, total) };
    }
    async findOne(context, id) {
        const visit = await this.repositories
            .for(Visit, context)
            .findByIdOrFail(id, { relations: VISIT_RELATIONS });
        this.assertVisibleBranch(context, visit);
        return visit;
    }
    async create(context, dto) {
        const branchId = this.resolveBranch(context, dto.branchId);
        if (dto.id) {
            const existing = await this.repositories
                .for(Visit, context)
                .findOne({ where: { id: dto.id }, relations: VISIT_RELATIONS });
            if (existing)
                return existing;
        }
        await this.repositories.for(Patient, context).assertOwns(dto.patientId);
        if (dto.doctorId)
            await this.repositories.for(Doctor, context).assertOwns(dto.doctorId);
        const created = await this.createRow(context, dto, branchId);
        return this.findOne(context, created.id);
    }
    async createRow(context, dto, branchId) {
        try {
            return await this.insertVisit(context, dto, branchId);
        }
        catch (error) {
            if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION)
                throw error;
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "That visit identifier is already in use. Generate a new one and retry.",
            });
        }
    }
    async insertVisit(context, dto, branchId) {
        return this.dataSource.transaction(async (manager) => {
            const repository = this.repositories.inTransaction(Visit, context, manager);
            const visitNumber = await this.numbering.next(manager, NumberScope.VISIT, context.tenantId, branchId);
            return repository.insert({
                ...(dto.id ? { id: dto.id } : {}),
                branchId,
                patientId: dto.patientId,
                doctorId: dto.doctorId ?? null,
                visitNumber,
                visitDate: dto.visitDate ? new Date(dto.visitDate) : new Date(),
                notes: dto.notes ?? null,
                status: "OPEN",
                createdBy: context.userId,
                version: 1,
            });
        });
    }
    async update(context, id, dto) {
        const { expectedVersion, ...changes } = dto;
        const existing = await this.findOne(context, id);
        if (existing.status === "CANCELLED") {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "This visit has been cancelled and can no longer be changed.",
            });
        }
        if (changes.doctorId)
            await this.repositories.for(Doctor, context).assertOwns(changes.doctorId);
        const defined = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
        if (typeof defined.visitDate === "string")
            defined.visitDate = new Date(defined.visitDate);
        const result = await this.repositories.for(Visit, context).update({ id, version: expectedVersion ?? existing.version }, {
            ...defined,
            version: existing.version + 1,
        });
        if (result.affected === 0) {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "This visit has been changed by someone else since you loaded it. " +
                    "Reload it and reapply your changes.",
            });
        }
        return this.findOne(context, id);
    }
    async setStatus(context, id, status) {
        const repository = this.repositories.for(Visit, context);
        const visit = await this.findOne(context, id);
        if (visit.status === status)
            return visit;
        if (!ALLOWED_TRANSITIONS[visit.status].includes(status)) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: `A ${visit.status.toLowerCase()} visit cannot be marked ${status.toLowerCase()}.`,
            });
        }
        await repository.update({ id }, { status, version: visit.version + 1 });
        return this.findOne(context, id);
    }
    resolveBranch(context, requested) {
        if (requested) {
            this.repositories.assertBranchAuthorized(context, requested);
            return requested;
        }
        const [only, ...rest] = context.authorizedBranchIds;
        if (only !== undefined && rest.length === 0)
            return only;
        throw new BadRequestException({
            code: ApiErrorCode.VALIDATION_FAILED,
            message: context.authorizedBranchIds.length === 0
                ? "You are not authorised to work in any branch of this laboratory."
                : "Choose the branch this visit takes place at.",
        });
    }
    assertVisibleBranch(context, visit) {
        if (context.authorizedBranchIds.includes(visit.branchId))
            return;
        throw new NotFoundException({
            code: ApiErrorCode.NOT_FOUND,
            message: "Record not found.",
        });
    }
};
VisitsService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        NumberingService,
        DataSource])
], VisitsService);
export { VisitsService };
//# sourceMappingURL=visits.service.js.map