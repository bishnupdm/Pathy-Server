import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource } from "typeorm";

import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { Doctor } from "../doctors/entities/doctor.entity.js";
import { NumberScope, NumberingService } from "../numbering/numbering.service.js";
import { Patient } from "../patients/entities/patient.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { Visit } from "./entities/visit.entity.js";
import type { CreateVisitDto, UpdateVisitDto, VisitQueryDto } from "./dto/visit.dto.js";
import type { VisitStatus } from "../database/entities/status.js";

/** Relations every visit read carries, so a list is readable without N+1 lookups. */
const VISIT_RELATIONS = { patient: true, doctor: true, branch: true } as const;

/**
 * Which statuses a visit may move to from the one it holds.
 *
 * `CANCELLED` and `COMPLETED` are terminal in different ways: a completed
 * visit can be reopened if work turns out to remain, a cancelled one cannot
 * — reinstating it would resurrect something an operator deliberately
 * withdrew, and creating a fresh visit says what happened more honestly.
 */
const ALLOWED_TRANSITIONS: Record<VisitStatus, readonly VisitStatus[]> = {
  OPEN: ["COMPLETED", "CANCELLED"],
  COMPLETED: ["OPEN", "CANCELLED"],
  CANCELLED: [],
};

@Injectable()
export class VisitsService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly numbering: NumberingService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * A page of visits, never wider than the caller's branch access.
   *
   * Tenant scoping alone is not enough here. Visits are branch-owned
   * (docs/MULTI_TENANCY.md §12), and belonging to a laboratory is not
   * permission to see what happens at every one of its locations (§11), so
   * the list is confined to `authorizedBranchIds` before any filter the
   * caller asked for is applied.
   *
   * An empty `authorizedBranchIds` means no branch access and therefore no
   * visits. It never means "all of them" — a permissive reading of an empty
   * list is how branch isolation quietly stops existing.
   */
  async list(context: TenantContext, query: VisitQueryDto): Promise<Paginated<Visit>> {
    const { page, pageSize, skip, take } = paginationOf(query);

    if (context.authorizedBranchIds.length === 0) {
      return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
    }

    const builder = this.repositories
      .for(Visit, context)
      .createQueryBuilder("visit")
      .leftJoinAndSelect("visit.patient", "patient")
      .leftJoinAndSelect("visit.doctor", "doctor")
      .leftJoinAndSelect("visit.branch", "branch")
      .andWhere("visit.branchId IN (:...authorizedBranches)", {
        authorizedBranches: context.authorizedBranchIds,
      })
      .orderBy("visit.visitDate", "DESC")
      // Settles a tie, so no page repeats or skips a visit.
      .addOrderBy("visit.id", "DESC")
      .skip(skip)
      .take(take);

    if (query.branchId) {
      // Asking for a branch outside the grant narrows the result to nothing
      // rather than widening it: the predicate above still stands.
      builder.andWhere("visit.branchId = :branchId", { branchId: query.branchId });
    }
    if (query.patientId) {
      builder.andWhere("visit.patientId = :patientId", { patientId: query.patientId });
    }
    if (query.status && query.status !== "ALL") {
      builder.andWhere("visit.status = :status", { status: query.status });
    }
    if (query.from) builder.andWhere("visit.visitDate >= :from", { from: query.from });
    if (query.to) {
      // Inclusive of the whole closing day: `to` is a calendar date and the
      // column is an instant, so a plain `<=` would exclude that morning.
      builder.andWhere("visit.visitDate < (:to::date + interval '1 day')", { to: query.to });
    }
    if (query.search) {
      builder.andWhere(
        "(visit.visitNumber ILIKE :search" +
          " OR patient.patientCode ILIKE :search" +
          " OR patient.firstName ILIKE :search" +
          " OR patient.lastName ILIKE :search)",
        { search: `%${query.search}%` },
      );
    }

    const [rows, total] = await builder.getManyAndCount();

    return { rows, meta: paginatedMeta(page, pageSize, total) };
  }

  /**
   * One visit, or 404.
   *
   * A visit in a branch this membership may not act in is reported as not
   * found rather than forbidden, for the same reason another tenant's record
   * is: a 403 confirms the record exists, which turns an authorisation error
   * into a way to probe for valid identifiers.
   */
  async findOne(context: TenantContext, id: string): Promise<Visit> {
    const visit = await this.repositories
      .for(Visit, context)
      .findByIdOrFail(id, { relations: VISIT_RELATIONS });

    this.assertVisibleBranch(context, visit);

    return visit;
  }

  /**
   * Create a visit.
   *
   * The patient and doctor are verified to belong to this laboratory before
   * anything is written (docs/MULTI_TENANCY.md §22). The composite foreign
   * keys would refuse a cross-tenant reference anyway, but checking first
   * turns a constraint error into a clean 404 and keeps the refusal out of
   * the logs as an exception.
   *
   * The visit number is allocated in the insert's own transaction, so a
   * failed creation leaves no gap and no number is issued for a row that
   * does not exist.
   */
  async create(context: TenantContext, dto: CreateVisitDto): Promise<Visit> {
    const branchId = this.resolveBranch(context, dto.branchId);

    if (dto.id) {
      const existing = await this.repositories
        .for(Visit, context)
        .findOne({ where: { id: dto.id }, relations: VISIT_RELATIONS });
      if (existing) return existing;
    }

    await this.repositories.for(Patient, context).assertOwns(dto.patientId);
    if (dto.doctorId) await this.repositories.for(Doctor, context).assertOwns(dto.doctorId);

    const created = await this.createRow(context, dto, branchId);

    return this.findOne(context, created.id);
  }

  /**
   * The insert itself, with a colliding client-supplied id turned into a
   * refusal rather than a 500.
   *
   * A visit id is mintable by an offline client, so two of them can in
   * principle collide — and the row it collides with may belong to another
   * laboratory, which is why the message describes nothing about it.
   */
  private async createRow(
    context: TenantContext,
    dto: CreateVisitDto,
    branchId: string,
  ): Promise<Visit> {
    try {
      return await this.insertVisit(context, dto, branchId);
    } catch (error) {
      if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) throw error;

      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "That visit identifier is already in use. Generate a new one and retry.",
      });
    }
  }

  private async insertVisit(
    context: TenantContext,
    dto: CreateVisitDto,
    branchId: string,
  ): Promise<Visit> {
    return this.dataSource.transaction(async (manager) => {
      const repository = this.repositories.inTransaction(Visit, context, manager);
      const visitNumber = await this.numbering.next(
        manager,
        NumberScope.VISIT,
        context.tenantId,
        // Visit numbers are unique per branch (docs/DATABASE.md §18), so the
        // branch is what partitions the counter.
        branchId,
      );

      // `insert`, never `save`: with a client-supplied primary key `save`
      // would update whatever row already holds it, in any laboratory
      // (see `TenantScopedRepository.insert`).
      return repository.insert({
        ...(dto.id ? { id: dto.id } : {}),
        branchId,
        patientId: dto.patientId,
        doctorId: dto.doctorId ?? null,
        visitNumber,
        visitDate: dto.visitDate ? new Date(dto.visitDate) : new Date(),
        notes: dto.notes ?? null,
        status: "OPEN" as const,
        createdBy: context.userId,
        version: 1,
      });
    });
  }

  /** Change a visit's details, refusing a stale write (docs/DATABASE.md §38). */
  async update(context: TenantContext, id: string, dto: UpdateVisitDto): Promise<Visit> {
    const { expectedVersion, ...changes } = dto;
    const existing = await this.findOne(context, id);

    if (existing.status === "CANCELLED") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "This visit has been cancelled and can no longer be changed.",
      });
    }

    if (changes.doctorId) await this.repositories.for(Doctor, context).assertOwns(changes.doctorId);

    const defined: Record<string, unknown> = Object.fromEntries(
      Object.entries(changes).filter(([, value]) => value !== undefined),
    );
    if (typeof defined.visitDate === "string") defined.visitDate = new Date(defined.visitDate);

    const result = await this.repositories.for(Visit, context).update(
      { id, version: expectedVersion ?? existing.version },
      {
        ...defined,
        version: existing.version + 1,
      },
    );

    if (result.affected === 0) {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          "This visit has been changed by someone else since you loaded it. " +
          "Reload it and reapply your changes.",
      });
    }

    return this.findOne(context, id);
  }

  /**
   * Move a visit to another business status.
   *
   * Business status only — whether the record has reached the server is a
   * separate concept with its own vocabulary, and the two are never merged
   * (docs/PRD.md §16, docs/ARCHITECTURE.md §19).
   */
  async setStatus(context: TenantContext, id: string, status: VisitStatus): Promise<Visit> {
    const repository = this.repositories.for(Visit, context);
    const visit = await this.findOne(context, id);

    if (visit.status === status) return visit;

    if (!ALLOWED_TRANSITIONS[visit.status].includes(status)) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: `A ${visit.status.toLowerCase()} visit cannot be marked ${status.toLowerCase()}.`,
      });
    }

    await repository.update({ id }, { status, version: visit.version + 1 });

    return this.findOne(context, id);
  }

  /**
   * Which branch a new visit belongs to.
   *
   * A membership with one branch has nothing to choose, so the server fills
   * it in. With several, the client must say — guessing would silently file
   * the visit at the wrong location. Whatever is chosen is checked against
   * the grant; a branch id from the request body is a request, never
   * authority (docs/MULTI_TENANCY.md §7, §11).
   */
  private resolveBranch(context: TenantContext, requested: string | undefined): string {
    if (requested) {
      this.repositories.assertBranchAuthorized(context, requested);
      return requested;
    }

    const [only, ...rest] = context.authorizedBranchIds;
    if (only !== undefined && rest.length === 0) return only;

    throw new BadRequestException({
      code: ApiErrorCode.VALIDATION_FAILED,
      message:
        context.authorizedBranchIds.length === 0
          ? "You are not authorised to work in any branch of this laboratory."
          : "Choose the branch this visit takes place at.",
    });
  }

  /** Branch access is a second axis of authorisation, checked on every read. */
  private assertVisibleBranch(context: TenantContext, visit: Visit): void {
    if (context.authorizedBranchIds.includes(visit.branchId)) return;

    throw new NotFoundException({
      code: ApiErrorCode.NOT_FOUND,
      message: "Record not found.",
    });
  }
}
