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
import { ILike } from "typeorm";
import { PlanLimitsService } from "../common/features/plan-limits.service.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { Branch } from "./entities/branch.entity.js";
let BranchesService = class BranchesService {
    factory;
    plan;
    constructor(factory, plan) {
        this.factory = factory;
        this.plan = plan;
    }
    async list(context, query) {
        const { page, pageSize, skip, take } = paginationOf(query);
        const branches = this.factory.for(Branch, context);
        const status = query.status ?? "ACTIVE";
        const search = query.search ?? "";
        const base = {
            ...(status === "ALL" ? {} : { status }),
        };
        const where = search === ""
            ? base
            : [
                { ...base, name: ILike(`%${search}%`) },
                { ...base, code: ILike(`%${search}%`) },
            ];
        const [rows, total] = await Promise.all([
            branches.find({ where, order: { name: "ASC" }, skip, take }),
            branches.count({ where }),
        ]);
        return { rows: rows.map(toView), meta: paginatedMeta(page, pageSize, total) };
    }
    async findOne(context, id) {
        return toView(await this.factory.for(Branch, context).findByIdOrFail(id));
    }
    async create(context, input) {
        const branches = this.factory.for(Branch, context);
        if (await branches.exists({ code: input.code })) {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: `A branch with code ${input.code} already exists.`,
            });
        }
        if (input.status !== "INACTIVE")
            await this.plan.assertRoomForBranch(context);
        const saved = await branches.save({
            name: input.name,
            code: input.code,
            address: input.address ?? null,
            phone: input.phone ?? null,
            email: input.email ?? null,
            status: input.status ?? "ACTIVE",
        });
        return toView(saved);
    }
    async update(context, id, changes) {
        const branches = this.factory.for(Branch, context);
        const branch = await branches.findByIdOrFail(id);
        if (changes.code !== undefined && changes.code !== branch.code) {
            if (await branches.exists({ code: changes.code })) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: `A branch with code ${changes.code} already exists.`,
                });
            }
            branch.code = changes.code;
        }
        if (changes.name !== undefined)
            branch.name = changes.name;
        if (changes.address !== undefined)
            branch.address = blankToNull(changes.address);
        if (changes.phone !== undefined)
            branch.phone = blankToNull(changes.phone);
        if (changes.email !== undefined)
            branch.email = blankToNull(changes.email);
        if (changes.status !== undefined) {
            await this.assertMayMove(context, branch, changes.status);
            branch.status = changes.status;
        }
        return toView(await branches.save(branch));
    }
    async setStatus(context, id, status) {
        const branches = this.factory.for(Branch, context);
        const branch = await branches.findByIdOrFail(id);
        await this.assertMayMove(context, branch, status);
        await branches.update({ id: branch.id }, { status });
        return toView(await branches.findByIdOrFail(id));
    }
    async assertMayMove(context, branch, status) {
        if (status === "ACTIVE" && branch.status !== "ACTIVE") {
            await this.plan.assertRoomForBranch(context);
        }
        await this.assertNotLastActive(context, branch.id, status);
    }
    async assertNotLastActive(context, branchId, nextStatus) {
        if (nextStatus === "ACTIVE")
            return;
        const branches = this.factory.for(Branch, context);
        const otherActive = await branches
            .createQueryBuilder("branch")
            .andWhere("branch.status = :active", { active: "ACTIVE" })
            .andWhere("branch.id != :branchId", { branchId })
            .getCount();
        if (otherActive > 0)
            return;
        throw new BadRequestException({
            code: ApiErrorCode.CONFLICT,
            message: "This is the laboratory's only active branch. Visits, orders and samples " +
                "all belong to a branch, so retiring it would stop all work. Add another first.",
        });
    }
};
BranchesService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        PlanLimitsService])
], BranchesService);
export { BranchesService };
function blankToNull(value) {
    return value === "" ? null : value;
}
function toView(branch) {
    return {
        id: branch.id,
        name: branch.name,
        code: branch.code,
        address: branch.address,
        phone: branch.phone,
        email: branch.email,
        status: branch.status,
    };
}
//# sourceMappingURL=branches.service.js.map