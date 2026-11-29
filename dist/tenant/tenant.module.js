var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Global, Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { BranchMembership } from "../branch/entities/branch-membership.entity.js";
import { Branch } from "../branch/entities/branch.entity.js";
import { TenantMembership } from "./entities/tenant-membership.entity.js";
import { Tenant } from "./entities/tenant.entity.js";
import { TenantContextGuard } from "./guards/tenant-context.guard.js";
import { TenantContextService } from "./tenant-context.service.js";
import { TenantRepositoryFactory } from "./tenant-scoped.repository.js";
let TenantModule = class TenantModule {
};
TenantModule = __decorate([
    Global(),
    Module({
        imports: [TypeOrmModule.forFeature([Tenant, TenantMembership, BranchMembership, Branch])],
        providers: [TenantContextService, TenantRepositoryFactory, TenantContextGuard],
        exports: [TenantContextService, TenantRepositoryFactory, TenantContextGuard],
    })
], TenantModule);
export { TenantModule };
//# sourceMappingURL=tenant.module.js.map