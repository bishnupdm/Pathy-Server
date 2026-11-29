import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { AuthModule } from "../auth/auth.module.js";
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
 * `RolesService` arrives without an import — `RolesModule` is `@Global()` —
 * and is used so that inviting a member assigns roles through the one
 * implementation of that rule rather than a copy of it.
 *
 * Memberships, role assignments and branch grants are reached through
 * `TenantScopedRepository`. The two repositories registered here are the
 * deliberate exceptions, both documented on the service: `users` is a global
 * table with no tenant column, and the cross-tenant membership check exists
 * precisely to answer a question a scoped read cannot.
 */
@Module({
  imports: [AuthModule, TypeOrmModule.forFeature([User, TenantMembership])],
  controllers: [MembersController],
  providers: [MembersService],
})
export class MembersModule {}
