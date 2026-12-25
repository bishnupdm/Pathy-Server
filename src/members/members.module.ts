import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { AuthModule } from "../auth/auth.module.js";
import { Permission } from "../roles/entities/permission.entity.js";
import { TenantMembership } from "../tenant/entities/tenant-membership.entity.js";
import { User } from "../users/entities/user.entity.js";

import { MembersController } from "./members.controller.js";
import { MembersService } from "./members.service.js";

/**
 * Member administration (docs/PRD.md §4 — Tenant Administrator).
 *
 * Imports `AuthModule` for `PasswordService`: a one-time credential is
 * hashed by exactly the same code that verifies one at sign-in, so the two
 * can never drift into using different parameters.
 *
 * `Permission` is registered because configuring a member turns permission
 * **codes** into `permissions.id` rows, and that catalogue is a global table
 * like `users` — there is no tenant column to scope it by, and no tenant
 * decides what it contains.
 *
 * Memberships, permission grants and branch grants are reached through
 * `TenantScopedRepository`. The repositories registered here are the
 * deliberate exceptions, each documented on the service: `users` and
 * `permissions` are global tables with no tenant column, and the
 * cross-tenant membership check exists precisely to answer a question a
 * scoped read cannot.
 */
@Module({
  imports: [AuthModule, TypeOrmModule.forFeature([User, TenantMembership, Permission])],
  controllers: [MembersController],
  providers: [MembersService],
})
export class MembersModule {}
