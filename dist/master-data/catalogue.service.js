var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { ConflictException, Injectable } from "@nestjs/common";
import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
const DELETE_BLOCKED = new Set([
    SqlState.RESTRICT_VIOLATION,
    SqlState.FOREIGN_KEY_VIOLATION,
]);
let CatalogueService = class CatalogueService {
    repositories;
    constructor(repositories) {
        this.repositories = repositories;
    }
    async list(entity, context, query, options = {}) {
        const { page, pageSize, skip, take } = paginationOf(query);
        const fields = options.searchFields ?? ["name", "code"];
        const builder = this.repositories
            .for(entity, context)
            .createQueryBuilder("record")
            .orderBy("record.name", "ASC")
            .skip(skip)
            .take(take);
        if (query.status !== "ALL") {
            builder.andWhere("record.status = :status", { status: query.status ?? "ACTIVE" });
        }
        if (query.search) {
            const clause = fields.map((field) => `record.${field} ILIKE :search`).join(" OR ");
            builder.andWhere(`(${clause})`, { search: `%${query.search}%` });
        }
        for (const [field, value] of Object.entries(options.equals ?? {})) {
            if (value === undefined)
                continue;
            builder.andWhere(`record.${field} = :${field}`, { [field]: value });
        }
        if (options.where)
            builder.andWhere(options.where);
        const [rows, total] = await builder.getManyAndCount();
        return { rows, meta: paginatedMeta(page, pageSize, total) };
    }
    async findOne(entity, context, id) {
        return this.repositories.for(entity, context).findByIdOrFail(id);
    }
    async create(entity, context, data) {
        return this.guardConstraints(() => this.repositories.for(entity, context).save(data), data.code);
    }
    async update(entity, context, id, changes) {
        const repository = this.repositories.for(entity, context);
        const existing = await repository.findByIdOrFail(id);
        const defined = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
        return this.guardConstraints(() => repository.save({ ...existing, ...defined }), defined.code);
    }
    async setStatus(entity, context, id, status) {
        const repository = this.repositories.for(entity, context);
        const existing = await repository.findByIdOrFail(id);
        return repository.save({ ...existing, status });
    }
    async remove(entity, context, id) {
        const repository = this.repositories.for(entity, context);
        await repository.findByIdOrFail(id);
        try {
            await repository.delete({ id });
        }
        catch (error) {
            const sqlState = sqlStateOf(error);
            if (sqlState !== undefined && DELETE_BLOCKED.has(sqlState)) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: "This record is in use and cannot be deleted. Set its status to INACTIVE instead.",
                });
            }
            throw error;
        }
    }
    async guardConstraints(operation, code) {
        try {
            return await operation();
        }
        catch (error) {
            if (sqlStateOf(error) === SqlState.UNIQUE_VIOLATION) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: typeof code === "string"
                        ? `The code "${code}" is already used in this laboratory.`
                        : "That code is already used in this laboratory.",
                });
            }
            throw error;
        }
    }
};
CatalogueService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory])
], CatalogueService);
export { CatalogueService };
//# sourceMappingURL=catalogue.service.js.map