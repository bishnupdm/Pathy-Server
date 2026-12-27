import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { ILike } from "typeorm";

import { PlanLimitsService } from "../common/features/plan-limits.service.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import type { RecordStatus } from "../database/entities/status.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";

import type { BranchQueryDto } from "./dto/branch.dto.js";
import { Branch } from "./entities/branch.entity.js";

/** What a branch list or detail answers with. */
export interface BranchView {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly address: string | null;
  readonly phone: string | null;
  readonly email: string | null;
  readonly status: RecordStatus;
}

/**
 * Branch administration (docs/DATABASE.md §5, docs/MULTI_TENANCY.md §11).
 *
 * ## Why not the master-data catalogue service
 *
 * Every other `(name, code, status)` configuration table is served by
 * `CatalogueService`, and a branch deliberately is not. Its row carries four
 * report-identity columns and a file reference that have their own endpoint,
 * their own permission and their own validation; a generic create that
 * accepts whatever the DTO holds would become a second, unvalidated way to
 * change what a report prints. Writing the fields out by hand here is the
 * price of that staying impossible.
 *
 * ## This list is not the branch picker
 *
 * `GET /branches` returns every branch the **laboratory** has, for an
 * administrator holding `branch:read`. It is not the same thing as the
 * branches a session may act in, which come from the membership's own grant
 * on `/auth/me` and are a smaller and different set. Confusing the two is
 * how branch isolation turns into a dropdown (docs/MULTI_TENANCY.md §11).
 *
 * ## Retired, never deleted
 *
 * Visits, orders, invoices, payments, samples and reports all reference a
 * branch, so there is no delete. Retiring one also withdraws it from every
 * member's authorised set, because `TenantContextService` resolves branch
 * access through branch status — a retired branch stops accepting work
 * rather than merely disappearing from a list.
 */
@Injectable()
export class BranchesService {
  constructor(
    private readonly factory: TenantRepositoryFactory,
    private readonly plan: PlanLimitsService,
  ) {}

  async list(context: TenantContext, query: BranchQueryDto): Promise<Paginated<BranchView>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    const branches = this.factory.for(Branch, context);

    const status = query.status ?? "ACTIVE";
    const search = query.search ?? "";

    // A name or a code — an administrator has one or the other to hand.
    const base = {
      ...(status === "ALL" ? {} : { status }),
    };
    const where =
      search === ""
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

  async findOne(context: TenantContext, id: string): Promise<BranchView> {
    return toView(await this.factory.for(Branch, context).findByIdOrFail(id));
  }

  async create(
    context: TenantContext,
    input: {
      name: string;
      code: string;
      address?: string;
      phone?: string;
      email?: string;
      status?: RecordStatus;
    },
  ): Promise<BranchView> {
    const branches = this.factory.for(Branch, context);

    // Checked rather than left to the unique index, so a duplicate code is a
    // 409 the screen can show against the field instead of a generic 500.
    if (await branches.exists({ code: input.code })) {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: `A branch with code ${input.code} already exists.`,
      });
    }

    if (input.status !== "INACTIVE") await this.plan.assertRoomForBranch(context);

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

  async update(
    context: TenantContext,
    id: string,
    changes: {
      name?: string;
      code?: string;
      address?: string;
      phone?: string;
      email?: string;
      status?: RecordStatus;
    },
  ): Promise<BranchView> {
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

    if (changes.name !== undefined) branch.name = changes.name;
    if (changes.address !== undefined) branch.address = blankToNull(changes.address);
    if (changes.phone !== undefined) branch.phone = blankToNull(changes.phone);
    if (changes.email !== undefined) branch.email = blankToNull(changes.email);
    if (changes.status !== undefined) {
      await this.assertMayMove(context, branch, changes.status);
      branch.status = changes.status;
    }

    return toView(await branches.save(branch));
  }

  async setStatus(context: TenantContext, id: string, status: RecordStatus): Promise<BranchView> {
    const branches = this.factory.for(Branch, context);
    const branch = await branches.findByIdOrFail(id);

    await this.assertMayMove(context, branch, status);
    await branches.update({ id: branch.id }, { status });

    return toView(await branches.findByIdOrFail(id));
  }

  private async assertMayMove(
    context: TenantContext,
    branch: Branch,
    status: RecordStatus,
  ): Promise<void> {
    if (status === "ACTIVE" && branch.status !== "ACTIVE") {
      await this.plan.assertRoomForBranch(context);
    }
    await this.assertNotLastActive(context, branch.id, status);
  }

  /**
   * Refuse to retire the last active branch.
   *
   * Visits, orders and samples are all branch-scoped, so a laboratory with no
   * active branch cannot register anybody — and restoring one would need the
   * very screen whose pickers are now empty. The same shape of guard as the
   * last `role:manage` holder and the last member who can administer users.
   */
  private async assertNotLastActive(
    context: TenantContext,
    branchId: string,
    nextStatus: RecordStatus,
  ): Promise<void> {
    if (nextStatus === "ACTIVE") return;

    const branches = this.factory.for(Branch, context);
    const otherActive = await branches
      .createQueryBuilder("branch")
      .andWhere("branch.status = :active", { active: "ACTIVE" })
      .andWhere("branch.id != :branchId", { branchId })
      .getCount();

    if (otherActive > 0) return;

    throw new BadRequestException({
      code: ApiErrorCode.CONFLICT,
      message:
        "This is the laboratory's only active branch. Visits, orders and samples " +
        "all belong to a branch, so retiring it would stop all work. Add another first.",
    });
  }
}

function blankToNull(value: string): string | null {
  return value === "" ? null : value;
}

function toView(branch: Branch): BranchView {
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
