import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import type { SelectQueryBuilder } from "typeorm";

import { Branch } from "../branch/entities/branch.entity.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { CatalogueService } from "../master-data/catalogue.service.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { ExternalLaboratoryBranch } from "./entities/external-laboratory-branch.entity.js";
import { ExternalLaboratory } from "./entities/external-laboratory.entity.js";
import type {
  CreateExternalLaboratoryDto,
  ExternalLaboratoryQueryDto,
  UpdateExternalLaboratoryDto,
} from "./dto/external-laboratory.dto.js";

/** A laboratory plus the branches it is restricted to, where it is. */
export interface ExternalLaboratoryView {
  laboratory: ExternalLaboratory;
  /** Empty when `allBranches` is true — the restriction does not apply. */
  branchIds: string[];
}

/**
 * External laboratory masters (docs/PHASES.md Phase 19).
 *
 * ## What is reused rather than rewritten
 *
 * Creation, update, retirement, deletion and the uniqueness and
 * delete-blocked messages all go through `CatalogueService`, which every
 * other tenant-owned master uses. Three things are this service's own: the
 * listing, because it filters by branch availability and by which tests a
 * laboratory maps, neither of which is a column on the row; the branch
 * grant, which is replaced wholesale; and the `allBranches` invariant.
 *
 * ## "Available nowhere" is not a storable state
 *
 * `allBranches = false` with no branch rows is refused. It is configuration
 * nobody can use, and it reads as "not configured yet" to the next person —
 * the exact ambiguity `branches.status` and `tests.requires_specimen` were
 * both changed to remove. Retirement is how a laboratory is taken out of
 * use, and it says so.
 */
@Injectable()
export class ExternalLaboratoriesService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly catalogue: CatalogueService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * A page of laboratories.
   *
   * Unlike an order or a sample this is **tenant-level configuration**, so
   * the list is not confined to the caller's branch grant — a laboratory
   * administrator with access to one branch still configures the laboratory.
   * What `branchId` does instead is narrow to the arrangements available at
   * one location, and it is intersected with the grant: asking for a branch
   * outside it returns nothing rather than widening the result
   * (docs/MULTI_TENANCY.md §11).
   */
  async list(
    context: TenantContext,
    query: ExternalLaboratoryQueryDto,
  ): Promise<Paginated<ExternalLaboratory>> {
    const { page, pageSize, skip, take } = paginationOf(query);

    const builder = this.scoped(context, query).orderBy("lab.name", "ASC").skip(skip).take(take);

    const [rows, total] = await builder.getManyAndCount();

    return { rows, meta: paginatedMeta(page, pageSize, total) };
  }

  /** One laboratory with its branch restriction, or 404. */
  async findOne(context: TenantContext, id: string): Promise<ExternalLaboratoryView> {
    const laboratory = await this.repositories.for(ExternalLaboratory, context).findByIdOrFail(id);

    return { laboratory, branchIds: await this.branchIdsFor(context, laboratory.id) };
  }

  /**
   * Register a laboratory, available at every branch.
   *
   * `all_branches` is not a field a caller sends — it is derived from the
   * branch list, which has its own endpoint. So a new laboratory is
   * available everywhere, and restricting it is a second, deliberate act.
   */
  async create(
    context: TenantContext,
    dto: CreateExternalLaboratoryDto,
  ): Promise<ExternalLaboratoryView> {
    const created = await this.catalogue.create(ExternalLaboratory, context, {
      ...dto,
      allBranches: true,
    });

    return this.findOne(context, created.id);
  }

  /**
   * Change a laboratory's details.
   *
   * Not its branch availability, which `setBranches` owns, and not its
   * status, which has its own route. An absent optional leaves what is
   * stored alone; an explicit null clears it — the distinction
   * `CatalogueService.update` draws for every master.
   */
  async update(
    context: TenantContext,
    id: string,
    dto: UpdateExternalLaboratoryDto,
  ): Promise<ExternalLaboratoryView> {
    await this.catalogue.update(ExternalLaboratory, context, id, { ...dto });

    return this.findOne(context, id);
  }

  async setStatus(
    context: TenantContext,
    id: string,
    status: "ACTIVE" | "INACTIVE",
  ): Promise<ExternalLaboratoryView> {
    await this.catalogue.setStatus(ExternalLaboratory, context, id, status);

    return this.findOne(context, id);
  }

  /**
   * Delete, which succeeds only while nothing references it.
   *
   * `ON DELETE RESTRICT` on every referral and mapping means the first use
   * makes this permanently impossible, and the refusal names retirement as
   * the alternative — the rule every master in this system follows
   * (docs/DATABASE.md §43). The brief asks for exactly this: "prevent
   * deletion when historical referrals reference the laboratory".
   */
  async remove(context: TenantContext, id: string): Promise<void> {
    await this.catalogue.remove(ExternalLaboratory, context, id);
  }

  /**
   * Replace which branches may refer to this laboratory.
   *
   * Wholesale, for the reason Phase 5.1 gave for member branch grants:
   * "which branches" is one answer, and patching it is how a branch is
   * silently left in.
   *
   * This is also the **only** thing that writes `all_branches`: a non-empty
   * list sets it false in the same transaction, an empty list sets it true
   * and removes the rows. Neither create nor update accepts the flag, so the
   * stored restriction and the flag deciding whether anything reads it can
   * never disagree.
   *
   * Every id must belong to this laboratory — another tenant's branch is a
   * 404, never a 403. It is **not** narrowed to the caller's own branch
   * grant: this is configuration under `externallab:manage`, and an
   * administrator who works at one branch still says where an arrangement
   * applies, exactly as `MembersService.setBranches` lets them grant a
   * branch they do not themselves work at.
   */
  async setBranches(
    context: TenantContext,
    id: string,
    branchIds: readonly string[],
  ): Promise<ExternalLaboratoryView> {
    const laboratory = await this.repositories.for(ExternalLaboratory, context).findByIdOrFail(id);

    const unique = [...new Set(branchIds)];
    await this.assertBranchesOwned(context, unique);

    await this.dataSource.transaction(async (manager) => {
      const grants = this.repositories.inTransaction(ExternalLaboratoryBranch, context, manager);

      await grants.delete({ externalLaboratoryId: laboratory.id });

      for (const branchId of unique) {
        await grants.insert({ externalLaboratoryId: laboratory.id, branchId });
      }

      await this.repositories
        .inTransaction(ExternalLaboratory, context, manager)
        .update(
          { id: laboratory.id },
          { allBranches: unique.length === 0, version: laboratory.version + 1 },
        );
    });

    return this.findOne(context, id);
  }

  // ------------------------------------------------------------- for referrals

  /**
   * The laboratory a referral is being raised to, checked for usability.
   *
   * Called by `ReferralsService` rather than duplicated there, so "may this
   * laboratory be used, here, now" has one answer. Three refusals, in the
   * order somebody would hit them:
   *
   * - another laboratory's id, or none — 404 from the scoped repository;
   * - retired — a conflict, because retirement exists precisely so that
   *   retired configuration stops being usable (`OrdersService.assertOrderable`
   *   refuses a retired test in the same words);
   * - not available at this branch — a conflict naming the restriction,
   *   because the fix is a configuration change somebody else makes.
   */
  async assertUsable(
    context: TenantContext,
    id: string,
    branchId: string,
  ): Promise<ExternalLaboratory> {
    const laboratory = await this.repositories.for(ExternalLaboratory, context).findByIdOrFail(id);

    if (laboratory.status !== "ACTIVE") {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          `The external laboratory "${laboratory.name}" has been retired and can no longer ` +
          "be referred to.",
      });
    }

    if (laboratory.allBranches) return laboratory;

    const available = await this.repositories
      .for(ExternalLaboratoryBranch, context)
      .exists({ externalLaboratoryId: laboratory.id, branchId });

    if (!available) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          `The external laboratory "${laboratory.name}" is not available at this branch. ` +
          "Add the branch to the laboratory's availability, or choose another laboratory.",
      });
    }

    return laboratory;
  }

  // ---------------------------------------------------------------- internals

  /**
   * The set of laboratories a listing is about, before paging.
   *
   * `testId` is answered with an `EXISTS` over active mappings rather than a
   * join, so a laboratory mapping the test twice — which the unique index
   * forbids, but a query should not depend on that — could not double its
   * row.
   */
  private scoped(
    context: TenantContext,
    query: ExternalLaboratoryQueryDto,
  ): SelectQueryBuilder<ExternalLaboratory> {
    const builder = this.repositories.for(ExternalLaboratory, context).createQueryBuilder("lab");

    // Retired laboratories are hidden unless explicitly requested, as every
    // other master's listing does.
    if (query.status !== "ALL") {
      builder.andWhere("lab.status = :status", { status: query.status ?? "ACTIVE" });
    }

    if (query.search) {
      builder.andWhere(
        "(lab.name ILIKE :search OR lab.code ILIKE :search OR lab.city ILIKE :search)",
        { search: `%${query.search}%` },
      );
    }

    if (query.branchId !== undefined) {
      // Intersected with the grant, never substituted for it. A branch
      // outside the caller's access matches nothing rather than widening.
      if (!context.authorizedBranchIds.includes(query.branchId)) {
        builder.andWhere("1 = 0");
      } else {
        builder.andWhere(
          `("lab"."all_branches" = true OR EXISTS (
              SELECT 1 FROM "external_laboratory_branches" elb
               WHERE elb."external_laboratory_id" = "lab"."id"
                 AND elb."tenant_id" = "lab"."tenant_id"
                 AND elb."branch_id" = :availableAt
           ))`,
          { availableAt: query.branchId },
        );
      }
    }

    if (query.testId !== undefined) {
      builder.andWhere(
        `EXISTS (
            SELECT 1 FROM "external_test_mappings" etm
             WHERE etm."external_laboratory_id" = "lab"."id"
               AND etm."tenant_id" = "lab"."tenant_id"
               AND etm."test_id" = :mappedTestId
               AND etm."status" = 'ACTIVE'
         )`,
        { mappedTestId: query.testId },
      );
    }

    return builder;
  }

  /**
   * The branch restriction, or an empty list where none applies.
   *
   * Empty is also what a laboratory available everywhere returns, because
   * such a laboratory has no rows here — the restriction is read only when
   * `all_branches` is false, and the two are never consulted apart.
   */
  private async branchIdsFor(context: TenantContext, laboratoryId: string): Promise<string[]> {
    const grants = await this.repositories
      .for(ExternalLaboratoryBranch, context)
      .find({ where: { externalLaboratoryId: laboratoryId } });

    return grants.map((grant) => grant.branchId);
  }

  /** Every branch id must belong to this laboratory, or the grant is refused. */
  private async assertBranchesOwned(
    context: TenantContext,
    branchIds: readonly string[],
  ): Promise<void> {
    if (branchIds.length === 0) return;

    const found = await this.repositories
      .for(Branch, context)
      .count({ where: { id: In([...branchIds]) } });

    // Another tenant's branch is reported as not found, never as forbidden —
    // a 403 would confirm it exists (`AGENTS.md`, non-negotiable rules).
    if (found !== branchIds.length) {
      throw new NotFoundException({
        code: ApiErrorCode.NOT_FOUND,
        message: "One of those branches does not exist in this laboratory.",
      });
    }
  }
}
