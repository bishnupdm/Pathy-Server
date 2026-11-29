import { Global, Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { BranchMembership } from "../branch/entities/branch-membership.entity.js";
import { Branch } from "../branch/entities/branch.entity.js";
import { TenantMembership } from "./entities/tenant-membership.entity.js";
import { Tenant } from "./entities/tenant.entity.js";
import { TenantContextGuard } from "./guards/tenant-context.guard.js";
import { TenantContextService } from "./tenant-context.service.js";
import { TenantRepositoryFactory } from "./tenant-scoped.repository.js";

/**
 * Tenant isolation (docs/PHASES.md §10).
 *
 * Global so that every module can obtain a tenant-scoped repository without
 * importing this one — the scoped repository is meant to be the path of least
 * resistance, because isolation that is inconvenient gets bypassed.
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Tenant, TenantMembership, BranchMembership, Branch])],
  providers: [TenantContextService, TenantRepositoryFactory, TenantContextGuard],
  // TenantContextGuard is exported, not registered globally here: it runs as
  // part of AuthModule's composed RequestContextGuard, so that authentication
  // is guaranteed to have run first.
  exports: [TenantContextService, TenantRepositoryFactory, TenantContextGuard],
})
export class TenantModule {}
