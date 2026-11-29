var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { ApiErrorCode } from "../common/http/api-error-code.js";
export class TenantScopedRepository {
    repository;
    context;
    constructor(repository, context) {
        this.repository = repository;
        this.context = context;
    }
    get tenantId() {
        return this.context.tenantId;
    }
    get unsafeRepository() {
        return this.repository;
    }
    async find(options = {}) {
        return this.repository.find({ ...options, where: this.scopeWhere(options.where) });
    }
    async findOne(options) {
        return this.repository.findOne({ ...options, where: this.scopeWhere(options.where) });
    }
    async findByIdOrFail(id, options = {}) {
        const found = await this.findOne({
            ...options,
            where: { id },
        });
        if (!found) {
            throw new NotFoundException({
                code: ApiErrorCode.NOT_FOUND,
                message: "Record not found.",
            });
        }
        return found;
    }
    async count(options = {}) {
        return this.repository.count({ ...options, where: this.scopeWhere(options.where) });
    }
    async exists(where) {
        return this.repository.exists({ where: this.scopeWhere(where) });
    }
    create(data) {
        return this.repository.create({
            ...data,
            tenantId: this.context.tenantId,
        });
    }
    async save(entity) {
        return this.repository.save({
            ...entity,
            tenantId: this.context.tenantId,
        });
    }
    async insert(entity) {
        const row = this.repository.create({
            ...entity,
            tenantId: this.context.tenantId,
        });
        await this.repository.insert(row);
        return row;
    }
    async update(where, changes) {
        return this.repository.update(this.scopeWhere(where), { ...changes, tenantId: undefined });
    }
    async delete(where) {
        return this.repository.delete(this.scopeWhere(where));
    }
    createQueryBuilder(alias) {
        return this.repository
            .createQueryBuilder(alias)
            .where(`${alias}.tenantId = :__tenantId`, { __tenantId: this.context.tenantId });
    }
    async assertOwns(id) {
        await this.findByIdOrFail(id);
    }
    scopeWhere(where) {
        const tenantScope = { tenantId: this.context.tenantId };
        if (Array.isArray(where)) {
            return where.map((clause) => ({ ...clause, ...tenantScope }));
        }
        return { ...(where ?? {}), ...tenantScope };
    }
}
let TenantRepositoryFactory = class TenantRepositoryFactory {
    dataSource;
    constructor(dataSource) {
        this.dataSource = dataSource;
    }
    for(entity, context) {
        return new TenantScopedRepository(this.dataSource.getRepository(entity), context);
    }
    inTransaction(entity, context, manager) {
        return new TenantScopedRepository(manager.getRepository(entity), context);
    }
    assertBranchAuthorized(context, branchId) {
        if (!context.authorizedBranchIds.includes(branchId)) {
            throw new ForbiddenException({
                code: ApiErrorCode.FORBIDDEN,
                message: "You are not authorised to act in that branch.",
            });
        }
    }
};
TenantRepositoryFactory = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [DataSource])
], TenantRepositoryFactory);
export { TenantRepositoryFactory };
//# sourceMappingURL=tenant-scoped.repository.js.map