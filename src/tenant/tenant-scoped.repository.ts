import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import type {
  DeepPartial,
  EntityManager,
  EntityTarget,
  FindManyOptions,
  FindOneOptions,
  FindOptionsWhere,
  ObjectLiteral,
  Repository,
  SelectQueryBuilder,
} from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import type { TenantContext } from "./types/tenant-context.js";

/** Every tenant-owned entity has a UUID key and carries its tenant. */
interface TenantOwned extends ObjectLiteral {
  id: string;
  tenantId: string;
}

/**
 * A repository that cannot see outside its tenant.
 *
 * Tenant isolation fails the same way in every system that loses it: someone
 * writes one query without the tenant filter. This wrapper removes that
 * possibility for the queries that go through it — the filter is applied
 * last, after any caller-supplied `where`, so it cannot be overridden even by
 * passing a different `tenantId` explicitly.
 *
 * Reads are scoped. Writes are stamped. Updates and deletes are scoped, so a
 * row belonging to another tenant is simply not there to modify.
 *
 * This is the application-level isolation that
 * `docs/MULTI_TENANCY.md` §31 calls mandatory. It sits on top of — not
 * instead of — the composite foreign keys from Phase 2: the database refuses
 * cross-tenant *references*, and this refuses cross-tenant *access*.
 */
export class TenantScopedRepository<T extends TenantOwned> {
  constructor(
    private readonly repository: Repository<T>,
    private readonly context: TenantContext,
  ) {}

  get tenantId(): string {
    return this.context.tenantId;
  }

  /** The unscoped repository, for the rare operation that needs it. */
  get unsafeRepository(): Repository<T> {
    return this.repository;
  }

  async find(options: FindManyOptions<T> = {}): Promise<T[]> {
    return this.repository.find({ ...options, where: this.scopeWhere(options.where) });
  }

  async findOne(options: FindOneOptions<T>): Promise<T | null> {
    return this.repository.findOne({ ...options, where: this.scopeWhere(options.where) });
  }

  /**
   * Fetch by id, or 404.
   *
   * Another tenant's row is reported as "not found", never "forbidden".
   * A 403 would confirm the record exists, turning a permission error into
   * a way to probe another laboratory's data for valid identifiers.
   */
  async findByIdOrFail(id: string, options: Omit<FindOneOptions<T>, "where"> = {}): Promise<T> {
    const found = await this.findOne({
      ...options,
      where: { id } as unknown as FindOptionsWhere<T>,
    });
    if (!found) {
      throw new NotFoundException({
        code: ApiErrorCode.NOT_FOUND,
        message: "Record not found.",
      });
    }
    return found;
  }

  async count(options: FindManyOptions<T> = {}): Promise<number> {
    return this.repository.count({ ...options, where: this.scopeWhere(options.where) });
  }

  async exists(where: FindOptionsWhere<T>): Promise<boolean> {
    return this.repository.exists({ where: this.scopeWhere(where) });
  }

  /** Builds an entity with this tenant stamped on it. */
  create(data: DeepPartial<Omit<T, "tenantId">>): T {
    return this.repository.create({
      ...data,
      tenantId: this.context.tenantId,
    } as DeepPartial<T>);
  }

  /** Saves with the tenant forced, so a caller cannot write into another one. */
  async save(entity: DeepPartial<Omit<T, "tenantId">>): Promise<T> {
    return this.repository.save({
      ...entity,
      tenantId: this.context.tenantId,
    } as DeepPartial<T>);
  }

  /**
   * Insert a new row — never an update, whatever primary key it carries.
   *
   * This exists because `save()` is not an insert. Given an entity with a
   * primary key, TypeORM looks the row up and issues an UPDATE if it finds
   * one, and that lookup is **not tenant-scoped** — it cannot be, because a
   * primary key is global. For an entity whose id the client may mint, that
   * turns a colliding id into a cross-tenant write: the caller's `tenantId`
   * is dutifully stamped onto a row belonging to someone else, moving
   * another laboratory's record into this one.
   *
   * So anything accepting a client-supplied id inserts through here instead.
   * A collision then raises a primary-key violation, which is a refusal —
   * the only correct outcome.
   *
   * Returns only what the caller passed plus the generated key; read the row
   * back if database defaults are needed.
   */
  async insert(entity: DeepPartial<Omit<T, "tenantId">>): Promise<T> {
    const row = this.repository.create({
      ...entity,
      tenantId: this.context.tenantId,
    } as DeepPartial<T>);

    await this.repository.insert(row);

    return row;
  }

  /** Updates only within this tenant; another tenant's row does not match. */
  async update(where: FindOptionsWhere<T>, changes: Partial<Omit<T, "tenantId" | "id">>) {
    return this.repository.update(
      this.scopeWhere(where),
      // Never let an update move a row between tenants.
      { ...changes, tenantId: undefined },
    );
  }

  async delete(where: FindOptionsWhere<T>) {
    return this.repository.delete(this.scopeWhere(where));
  }

  /**
   * A query builder with the tenant predicate already applied.
   *
   * Callers add `andWhere`; there is no supported way to remove the tenant
   * predicate short of reaching for `unsafeRepository`.
   */
  createQueryBuilder(alias: string): SelectQueryBuilder<T> {
    return this.repository
      .createQueryBuilder(alias)
      .where(`${alias}.tenantId = :__tenantId`, { __tenantId: this.context.tenantId });
  }

  /**
   * Assert that a referenced record belongs to this tenant before a
   * relationship is created (docs/MULTI_TENANCY.md §22).
   *
   * The database already refuses the write through composite foreign keys,
   * but it does so with a constraint error. Checking first turns that into a
   * clear 404 and keeps the failure out of the server logs as an exception.
   */
  async assertOwns(id: string): Promise<void> {
    await this.findByIdOrFail(id);
  }

  /**
   * Force the tenant predicate on top of whatever the caller asked for.
   *
   * Applied last and unconditionally — a caller passing
   * `{ tenantId: someOtherTenant }` has it overwritten, not honoured.
   */
  private scopeWhere(
    where: FindManyOptions<T>["where"],
  ): FindOptionsWhere<T> | FindOptionsWhere<T>[] {
    const tenantScope = { tenantId: this.context.tenantId } as FindOptionsWhere<T>;

    if (Array.isArray(where)) {
      // An OR of conditions: each branch is scoped, or the unscoped branch
      // would leak the whole table.
      return where.map((clause) => ({ ...clause, ...tenantScope }));
    }
    return { ...(where ?? {}), ...tenantScope };
  }
}

/**
 * Produces tenant-scoped repositories for a request's context.
 *
 * Injected as a normal singleton; the context is passed per call rather than
 * held, so nothing tenant-specific is ever cached on a shared provider.
 */
@Injectable()
export class TenantRepositoryFactory {
  constructor(private readonly dataSource: DataSource) {}

  for<T extends TenantOwned>(
    entity: EntityTarget<T>,
    context: TenantContext,
  ): TenantScopedRepository<T> {
    return new TenantScopedRepository(this.dataSource.getRepository(entity), context);
  }

  /**
   * The same scoped repository, bound to a transaction already in progress.
   *
   * Work that must commit or roll back as a unit — allocating a business
   * identifier and inserting the record it belongs to, say — has to run on
   * the transaction's own `EntityManager`, or it silently executes on a
   * different connection and commits independently. Without this, that work
   * would have to reach for a raw repository and lose tenant scoping exactly
   * where the writes happen.
   */
  inTransaction<T extends TenantOwned>(
    entity: EntityTarget<T>,
    context: TenantContext,
    manager: EntityManager,
  ): TenantScopedRepository<T> {
    return new TenantScopedRepository(manager.getRepository(entity), context);
  }

  /**
   * Check a branch is one this membership may act in
   * (docs/MULTI_TENANCY.md §11).
   *
   * Tenant access and branch access are separate grants, so belonging to the
   * laboratory is not permission to work at every one of its locations.
   */
  assertBranchAuthorized(context: TenantContext, branchId: string): void {
    if (!context.authorizedBranchIds.includes(branchId)) {
      throw new ForbiddenException({
        code: ApiErrorCode.FORBIDDEN,
        message: "You are not authorised to act in that branch.",
      });
    }
  }
}
