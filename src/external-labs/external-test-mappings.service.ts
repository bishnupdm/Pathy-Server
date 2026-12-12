import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource, Not } from "typeorm";
import type { EntityManager } from "typeorm";

import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { Container } from "../master-data/entities/container.entity.js";
import { SampleType } from "../master-data/entities/sample-type.entity.js";
import { Test } from "../master-data/entities/test.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { ExternalLaboratory } from "./entities/external-laboratory.entity.js";
import { ExternalTestMapping } from "./entities/external-test-mapping.entity.js";
import type {
  CreateExternalTestMappingDto,
  ExternalTestMappingQueryDto,
  UpdateExternalTestMappingDto,
} from "./dto/external-test-mapping.dto.js";

/** What the referral drawer needs to offer one laboratory for one test. */
export interface ExternalTestOption {
  mapping: ExternalTestMapping;
  laboratory: ExternalLaboratory;
}

/** Relations a mapping read carries, so a detail screen needs one request. */
const MAPPING_RELATIONS = {
  test: true,
  sampleType: true,
  container: true,
} as const;

/**
 * Which external laboratory performs which internal test, at what price and
 * on what terms (docs/PHASES.md Phase 19).
 *
 * ## It is a mapping, never a second catalogue
 *
 * The internal `tests` row stays the definition of what was ordered, what
 * the report calls it and what parameters it reports. Nothing here is read
 * when a result is interpreted — reference ranges, parameters and the result
 * type all still come from the internal test, because a value measured
 * elsewhere is still reported against this laboratory's own configuration.
 *
 * ## `is_preferred` is moved, not refused
 *
 * A partial unique index allows one preferred active mapping per internal
 * test. Rather than let that index reject the write — which would be a 409
 * telling an administrator to go and unset a flag somewhere else first —
 * this service clears the previous holder inside the same transaction.
 * Choosing a new preferred laboratory is a single act, and it reads like one.
 *
 * The flag **pre-selects and routes nothing**. The brief is explicit that no
 * test leaves the building without somebody deciding it should, and a
 * default that silently became an action would be the opposite of that.
 */
@Injectable()
export class ExternalTestMappingsService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly dataSource: DataSource,
  ) {}

  /** A page of one laboratory's mappings. */
  async list(
    context: TenantContext,
    externalLaboratoryId: string,
    query: ExternalTestMappingQueryDto,
  ): Promise<Paginated<ExternalTestMapping>> {
    // Reading the laboratory first turns another tenant's id into a 404
    // here rather than an empty list, which would read as "no mappings yet".
    await this.repositories.for(ExternalLaboratory, context).assertOwns(externalLaboratoryId);

    const { page, pageSize, skip, take } = paginationOf(query);

    const builder = this.repositories
      .for(ExternalTestMapping, context)
      .createQueryBuilder("mapping")
      .innerJoinAndSelect("mapping.test", "test")
      .leftJoinAndSelect("mapping.sampleType", "sampleType")
      .leftJoinAndSelect("mapping.container", "container")
      .andWhere("mapping.externalLaboratoryId = :externalLaboratoryId", { externalLaboratoryId })
      .orderBy("test.name", "ASC")
      .skip(skip)
      .take(take);

    if (query.status !== "ALL") {
      builder.andWhere("mapping.status = :status", { status: query.status ?? "ACTIVE" });
    }
    if (query.testId) builder.andWhere("mapping.testId = :testId", { testId: query.testId });
    if (query.search) {
      builder.andWhere(
        "(mapping.externalTestName ILIKE :search" +
          " OR mapping.externalTestCode ILIKE :search" +
          " OR test.name ILIKE :search" +
          " OR test.code ILIKE :search)",
        { search: `%${query.search}%` },
      );
    }

    const [rows, total] = await builder.getManyAndCount();

    return { rows, meta: paginatedMeta(page, pageSize, total) };
  }

  async findOne(context: TenantContext, id: string): Promise<ExternalTestMapping> {
    return this.repositories
      .for(ExternalTestMapping, context)
      .findByIdOrFail(id, { relations: MAPPING_RELATIONS });
  }

  /**
   * Every laboratory that can perform one internal test.
   *
   * What the referral drawer opens on. Active mappings at active
   * laboratories only, available at the branch the order was placed in, with
   * the preferred one first — a retired arrangement is not an option, and
   * offering one would end in a refusal at the point of referral.
   */
  async optionsForTest(
    context: TenantContext,
    testId: string,
    branchId: string,
  ): Promise<ExternalTestOption[]> {
    await this.repositories.for(Test, context).assertOwns(testId);

    // Branch availability is only meaningful for a branch the caller may
    // act in. Checked rather than silently narrowed, because the caller
    // named this branch explicitly and an empty list would read as "no
    // laboratory does this test here" (docs/MULTI_TENANCY.md §11).
    this.repositories.assertBranchAuthorized(context, branchId);

    const rows = await this.repositories
      .for(ExternalTestMapping, context)
      .createQueryBuilder("mapping")
      .innerJoinAndSelect("mapping.externalLaboratory", "lab")
      .leftJoinAndSelect("mapping.sampleType", "sampleType")
      .leftJoinAndSelect("mapping.container", "container")
      .andWhere("mapping.testId = :testId", { testId })
      .andWhere("mapping.status = 'ACTIVE'")
      .andWhere("lab.status = 'ACTIVE'")
      .andWhere(
        `("lab"."all_branches" = true OR EXISTS (
            SELECT 1 FROM "external_laboratory_branches" elb
             WHERE elb."external_laboratory_id" = "lab"."id"
               AND elb."tenant_id" = "lab"."tenant_id"
               AND elb."branch_id" = :branchId
         ))`,
        { branchId },
      )
      // Preferred first, then by name, so the list is stable between
      // requests — two laboratories can share a name only by accident, and
      // the id breaks even that tie.
      .orderBy("mapping.isPreferred", "DESC")
      .addOrderBy("lab.name", "ASC")
      .addOrderBy("lab.id", "ASC")
      .getMany();

    return rows.map((mapping) => ({ mapping, laboratory: mapping.externalLaboratory }));
  }

  async create(
    context: TenantContext,
    externalLaboratoryId: string,
    dto: CreateExternalTestMappingDto,
  ): Promise<ExternalTestMapping> {
    const laboratory = await this.repositories
      .for(ExternalLaboratory, context)
      .findByIdOrFail(externalLaboratoryId);

    await this.assertReferencesOwned(context, dto);

    const id = await this.write(async (manager) => {
      const mappings = this.repositories.inTransaction(ExternalTestMapping, context, manager);

      if (dto.isPreferred === true) {
        await this.standDownPreferred(manager, context, dto.testId, null);
      }

      const created = await mappings.save({
        externalLaboratoryId: laboratory.id,
        testId: dto.testId,
        externalTestName: dto.externalTestName,
        externalTestCode: dto.externalTestCode ?? null,
        externalDescription: dto.externalDescription ?? null,
        cost: dto.cost ?? "0",
        turnaroundMinutes: dto.turnaroundMinutes ?? null,
        sampleTypeId: dto.sampleTypeId ?? null,
        containerId: dto.containerId ?? null,
        minimumVolumeMl: dto.minimumVolumeMl ?? null,
        handlingInstructions: dto.handlingInstructions ?? null,
        isPreferred: dto.isPreferred ?? false,
        status: "ACTIVE" as const,
        version: 1,
      });

      return created.id;
    }, laboratory.name);

    return this.findOne(context, id);
  }

  async update(
    context: TenantContext,
    id: string,
    dto: UpdateExternalTestMappingDto,
  ): Promise<ExternalTestMapping> {
    const existing = await this.repositories.for(ExternalTestMapping, context).findByIdOrFail(id);

    await this.assertReferencesOwned(context, dto);

    await this.write(async (manager) => {
      const mappings = this.repositories.inTransaction(ExternalTestMapping, context, manager);

      if (dto.isPreferred === true) {
        await this.standDownPreferred(manager, context, existing.testId, existing.id);
      }

      // Only fields the caller actually sent: an absent optional must not
      // overwrite a stored value with undefined.
      const defined = Object.fromEntries(
        Object.entries({ ...dto }).filter(([, value]) => value !== undefined),
      );

      await mappings.update({ id: existing.id }, { ...defined, version: existing.version + 1 });

      return existing.id;
    });

    return this.findOne(context, id);
  }

  /**
   * Retire or reinstate a mapping.
   *
   * Retiring the preferred mapping clears the flag in the same transaction.
   * The partial unique index would otherwise keep a retired row holding the
   * preference, so no other mapping could take it — and the index's own
   * predicate already excludes retired rows, which would make the stored
   * flag a value nothing reads and nobody can clear.
   */
  async setStatus(
    context: TenantContext,
    id: string,
    status: "ACTIVE" | "INACTIVE",
  ): Promise<ExternalTestMapping> {
    const existing = await this.repositories.for(ExternalTestMapping, context).findByIdOrFail(id);

    await this.write(async (manager) => {
      await this.repositories.inTransaction(ExternalTestMapping, context, manager).update(
        { id: existing.id },
        {
          status,
          isPreferred: status === "INACTIVE" ? false : existing.isPreferred,
          version: existing.version + 1,
        },
      );

      return existing.id;
    });

    return this.findOne(context, id);
  }

  // ---------------------------------------------------------------- internals

  /**
   * Clear whichever mapping currently holds the preference for one test.
   *
   * Inside the caller's transaction, so the index can never see two.
   * `Not(exclude)` keeps a mapping that is merely re-asserting its own
   * preference from clearing itself and then setting it again.
   */
  private async standDownPreferred(
    manager: EntityManager,
    context: TenantContext,
    testId: string,
    exclude: string | null,
  ): Promise<void> {
    await this.repositories.inTransaction(ExternalTestMapping, context, manager).update(
      {
        testId,
        isPreferred: true,
        ...(exclude === null ? {} : { id: Not(exclude) }),
      },
      { isPreferred: false },
    );
  }

  /**
   * Run a write, turning the two uniqueness violations into readable
   * refusals.
   *
   * Both are tenant-scoped constraints, so a collision is always within the
   * caller's own laboratory — another tenant using the same pairing is not a
   * conflict and must never be reported as one (docs/MULTI_TENANCY.md §10).
   */
  private async write(
    operation: (manager: EntityManager) => Promise<string>,
    laboratoryName?: string,
  ): Promise<string> {
    try {
      return await this.dataSource.transaction(operation);
    } catch (error) {
      if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) throw error;

      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: laboratoryName
          ? `"${laboratoryName}" already has a mapping for that test. Edit the existing one.`
          : "That laboratory already has a mapping for that test.",
      });
    }
  }

  /**
   * Every id the caller sent must belong to this laboratory.
   *
   * The composite foreign keys would refuse a cross-tenant reference anyway;
   * checking first turns a constraint error into a clear 404 and keeps the
   * failure out of the logs as an exception
   * (`TenantScopedRepository.assertOwns`).
   */
  private async assertReferencesOwned(
    context: TenantContext,
    dto: { testId?: string; sampleTypeId?: string | null; containerId?: string | null },
  ): Promise<void> {
    if (dto.testId !== undefined) {
      const test = await this.repositories.for(Test, context).findByIdOrFail(dto.testId);

      // Retirement exists precisely so that retired configuration stops
      // being usable — the same refusal `OrdersService.assertOrderable`
      // raises for a retired test on an order.
      if (test.status !== "ACTIVE") {
        throw new BadRequestException({
          code: ApiErrorCode.VALIDATION_FAILED,
          message:
            `The test "${test.name}" has been retired, so there is nothing to map. ` +
            "Reinstate the test first if it is to be sent out.",
        });
      }
    }

    if (dto.sampleTypeId) {
      await this.repositories.for(SampleType, context).assertOwns(dto.sampleTypeId);
    }
    if (dto.containerId) {
      await this.repositories.for(Container, context).assertOwns(dto.containerId);
    }
  }
}
