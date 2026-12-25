import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";

import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";

import {
  InviteMemberDto,
  MemberQueryDto,
  SetMemberBranchesDto,
  SetMemberPermissionsDto,
  SetMemberStatusDto,
  UpdateMemberDto,
} from "./dto/member.dto.js";
import { MembersService } from "./members.service.js";

/**
 * Who works in this laboratory (docs/PRD.md §4, docs/API.md §11.1).
 *
 * The resource is a membership rather than a user, because `users` is a
 * global table of login identities and a tenant may never list it — see
 * `MembersService`.
 *
 * ## There is no DELETE
 *
 * A member who leaves is retired by setting their membership status, not
 * removed. Their name is attached to results they verified, payments they
 * took and reports they released, and `ON DELETE RESTRICT` would refuse the
 * delete anyway (`AGENTS.md`, non-negotiable rules).
 *
 * ## Role assignment lives on the roles resource
 *
 * `PUT /api/v1/roles/memberships/:membershipId` already does it, under the
 * same `user:manage` permission. A second endpoint here would be a second
 * implementation of one rule.
 */
@Controller({ path: "members", version: "1" })
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @RequirePermissions("user:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: MemberQueryDto) {
    const { rows, meta } = await this.members.list(tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("user:read")
  @Get(":membershipId")
  findOne(
    @CurrentTenant() tenant: TenantContext,
    @Param("membershipId", ParseUUIDPipe) membershipId: string,
  ) {
    return this.members.findOne(tenant, membershipId);
  }

  /**
   * Invite somebody.
   *
   * 201 with a `temporaryPassword` the caller must hand over, or with it null
   * when the address already had a platform account and keeps its existing
   * credential. It is never readable again.
   */
  @RequirePermissions("user:manage")
  @Post()
  @HttpCode(HttpStatus.CREATED)
  invite(@CurrentTenant() tenant: TenantContext, @Body() dto: InviteMemberDto) {
    return this.members.invite(tenant, dto);
  }

  @RequirePermissions("user:manage")
  @Patch(":membershipId")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("membershipId", ParseUUIDPipe) membershipId: string,
    @Body() dto: UpdateMemberDto,
  ) {
    return this.members.update(tenant, membershipId, dto);
  }

  @RequirePermissions("user:manage")
  @Put(":membershipId/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("membershipId", ParseUUIDPipe) membershipId: string,
    @Body() dto: SetMemberStatusDto,
  ) {
    return this.members.setStatus(tenant, membershipId, dto.status);
  }

  /**
   * Configure what one member may do.
   *
   * The whole set, replaced — see `MembersService.setPermissions` for the
   * three refusals (an unknown code, the account owner, and your own
   * access). `GET` is `user:read` because a members list already shows who
   * holds what; changing it is `user:manage`.
   */
  @RequirePermissions("user:manage")
  @Put(":membershipId/permissions")
  setPermissions(
    @CurrentTenant() tenant: TenantContext,
    @Param("membershipId", ParseUUIDPipe) membershipId: string,
    @Body() dto: SetMemberPermissionsDto,
  ) {
    return this.members.setPermissions(tenant, membershipId, dto.permissions);
  }

  @RequirePermissions("user:manage")
  @Put(":membershipId/branches")
  setBranches(
    @CurrentTenant() tenant: TenantContext,
    @Param("membershipId", ParseUUIDPipe) membershipId: string,
    @Body() dto: SetMemberBranchesDto,
  ) {
    return this.members.setBranches(tenant, membershipId, dto.branchIds);
  }

  /** A fresh one-time password, returned once. */
  @RequirePermissions("user:manage")
  @Post(":membershipId/reset-password")
  @HttpCode(HttpStatus.OK)
  resetPassword(
    @CurrentTenant() tenant: TenantContext,
    @Param("membershipId", ParseUUIDPipe) membershipId: string,
  ) {
    return this.members.resetPassword(tenant, membershipId);
  }
}
