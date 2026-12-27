import { ConflictException, Injectable } from "@nestjs/common";
import type { EntityTarget, ObjectLiteral } from "typeorm";

import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import type { CatalogueQueryDto } from "./dto/catalogue.dto.js";

interface CatalogueRow extends ObjectLiteral {
  id: string;
  tenantId: string;
  name: string;
  code: string;
  status: "ACTIVE" | "INACTIVE";
}

/** Both SQLSTATEs a blocked delete can raise — see `SqlState`. */
const DELETE_BLOCKED = new Set<string>([
  SqlState.RESTRICT_VIOLATION,
  SqlState.FOREIGN_KEY_VIOLATION,
]);

/**
 * Tenant-scoped CRUD shared by the master-data resources.
 *
 * Departments, sample types, containers, doctors and packages differ only in
 * their extra columns, so the listing, searching, uniqueness and retirement
 * behaviour lives here once. Every query goes through
 * `TenantScopedRepository`, so isolation is not something each of ten
 * controllers has to remember (docs/MULTI_TENANCY.md §8).
 */
@Injectable()
export class CatalogueService {
  constructor(private readonly repositories: TenantRepositoryFactory) {}

  /**
   * A page of records, newest-relevant ordering, filtered by search and
   * status.
   *
   * Search is a case-insensitive substring of name or code. `ILIKE` with a
   * leading wildcard cannot use a plain btree index, which is acceptable at
   * master-data scale — a laboratory has hundreds of tests, not millions. A
   * trigram index is the fix if that ever stops being true.
   */
  async list<T extends CatalogueRow>(
    entity: EntityTarget<T>,
    context: TenantContext,
    query: CatalogueQueryDto,
    options: {
      searchFields?: readonly string[];
      equals?: Readonly<Record<string, unknown>>;
      /** A condition of the resource's own on `record`. Never from a request. */
      where?: string;
    } = {},
  ): Promise<Paginated<T>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    const fields = options.searchFields ?? ["name", "code"];

    const builder = this.repositories
      .for(entity, context)
      .createQueryBuilder("record")
      .orderBy("record.name", "ASC")
      .skip(skip)
      .take(take);

    // Retired records are hidden unless explicitly requested.
    if (query.status !== "ALL") {
      builder.andWhere("record.status = :status", { status: query.status ?? "ACTIVE" });
    }

    if (query.search) {
      const clause = fields.map((field) => `record.${field} ILIKE :search`).join(" OR ");
      builder.andWhere(`(${clause})`, { search: `%${query.search}%` });
    }

    // Narrowing by a column the resource owns — narrative templates by
    // specimen type. Undefined means "not filtered"; the caller passes the
    // property name, never anything a request body chose.
    for (const [field, value] of Object.entries(options.equals ?? {})) {
      if (value === undefined) continue;
      builder.andWhere(`record.${field} = :${field}`, { [field]: value });
    }

    if (options.where) builder.andWhere(options.where);

    const [rows, total] = await builder.getManyAndCount();

    return { rows, meta: paginatedMeta(page, pageSize, total) };
  }

  async findOne<T extends CatalogueRow>(
    entity: EntityTarget<T>,
    context: TenantContext,
    id: string,
  ): Promise<T> {
    // 404 for another tenant's record — a 403 would confirm it exists.
    return this.repositories.for(entity, context).findByIdOrFail(id);
  }

  async create<T extends CatalogueRow>(
    entity: EntityTarget<T>,
    context: TenantContext,
    data: Record<string, unknown>,
  ): Promise<T> {
    return this.guardConstraints(
      () => this.repositories.for(entity, context).save(data as never),
      data.code,
    );
  }

  async update<T extends CatalogueRow>(
    entity: EntityTarget<T>,
    context: TenantContext,
    id: string,
    changes: Record<string, unknown>,
  ): Promise<T> {
    const repository = this.repositories.for(entity, context);
    const existing = await repository.findByIdOrFail(id);

    // Only fields the caller actually sent: a DTO's absent optional must not
    // overwrite a stored value with undefined.
    const defined = Object.fromEntries(
      Object.entries(changes).filter(([, value]) => value !== undefined),
    );

    return this.guardConstraints(() => repository.save({ ...existing, ...defined }), defined.code);
  }

  /**
   * Retire or reinstate a record.
   *
   * Retirement, not deletion, is the normal way to take configuration out of
   * use: orders and results created against it must keep resolving it
   * (docs/DATABASE.md §43).
   */
  async setStatus<T extends CatalogueRow>(
    entity: EntityTarget<T>,
    context: TenantContext,
    id: string,
    status: "ACTIVE" | "INACTIVE",
  ): Promise<T> {
    const repository = this.repositories.for(entity, context);
    const existing = await repository.findByIdOrFail(id);

    return repository.save({ ...existing, status });
  }

  /**
   * Permanently delete a record.
   *
   * Succeeds only while nothing references it. The foreign keys are
   * `ON DELETE RESTRICT`, so PostgreSQL refuses once a test, order or result
   * depends on it — and that refusal is surfaced as a conflict telling the
   * caller to retire it instead.
   */
  async remove<T extends CatalogueRow>(
    entity: EntityTarget<T>,
    context: TenantContext,
    id: string,
  ): Promise<void> {
    const repository = this.repositories.for(entity, context);
    await repository.findByIdOrFail(id);

    try {
      await repository.delete({ id } as never);
    } catch (error) {
      const sqlState = sqlStateOf(error);
      if (sqlState !== undefined && DELETE_BLOCKED.has(sqlState)) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message:
            "This record is in use and cannot be deleted. Set its status to INACTIVE instead.",
        });
      }
      throw error;
    }
  }

  /**
   * Turn a tenant-scoped uniqueness violation into a readable conflict.
   *
   * The constraint is `(tenant_id, code)`, so the collision is always within
   * the caller's own laboratory — another tenant using the same code is not
   * a conflict and must never be reported as one
   * (docs/MULTI_TENANCY.md §10).
   */
  private async guardConstraints<T>(operation: () => Promise<T>, code: unknown): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (sqlStateOf(error) === SqlState.UNIQUE_VIOLATION) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message:
            typeof code === "string"
              ? `The code "${code}" is already used in this laboratory.`
              : "That code is already used in this laboratory.",
        });
      }
      throw error;
    }
  }
}
