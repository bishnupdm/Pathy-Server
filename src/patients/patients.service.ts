import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { DataSource } from "typeorm";
import type { SelectQueryBuilder } from "typeorm";

import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { phoneDigits } from "../common/http/phone-digits.js";
import { NumberScope, NumberingService } from "../numbering/numbering.service.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { Patient } from "./entities/patient.entity.js";
import { MAX_AGE } from "./dto/patient.dto.js";
import type {
  CreatePatientDto,
  PatientAgeDto,
  PatientListQueryDto,
  UpdatePatientDto,
} from "./dto/patient.dto.js";

/** What a request said about how old the patient is, resolved to one shape. */
interface ResolvedBirthDate {
  dateOfBirth?: string | null;
  dobIsEstimated?: boolean;
}

/**
 * A patient as the list shows them.
 *
 * The two extra facts are about branches, not about the person, so they cover
 * only the branches the caller works in — and are left out altogether, never
 * zeroed, for a caller who may not read visits or bills.
 */
export type PatientListRow = Patient & {
  /** Null when the caller can see no visit. A cancelled one is not a visit. */
  lastVisitAt?: Date | null;
  /** Owed across live bills, as a decimal string. */
  dueAmount?: string;
};

const LAST_VISIT = `(
  SELECT max(v."visit_date") FROM "visits" v
   WHERE v."patient_id" = "patient"."id" AND v."tenant_id" = "patient"."tenant_id"
     AND v."status" <> 'CANCELLED' AND v."branch_id" IN (:...authorizedBranches)
)`;

const LIVE_BILLS = `"invoices" i
    JOIN "orders" o ON o."id" = i."order_id" AND o."tenant_id" = i."tenant_id"
   WHERE i."tenant_id" = "patient"."tenant_id" AND o."patient_id" = "patient"."id"
     AND i."status" <> 'CANCELLED' AND i."branch_id" IN (:...authorizedBranches)`;

const DUE = `(SELECT round(coalesce(sum(i."balance_amount"), 0), 2) FROM ${LIVE_BILLS})`;

const HAS_DUE = `EXISTS (SELECT 1 FROM ${LIVE_BILLS} AND i."balance_amount" > 0)`;

/** How many likely duplicates a refusal names before it stops listing them. */
const DUPLICATE_SAMPLE = 5;

/**
 * How many trailing digits of a phone number identify it.
 *
 * Ten, because that is the national significant number in India: the same
 * subscriber is written "+91 98765 43210", "098765 43210" and "9876543210",
 * and comparing whole strings — or even all their digits — would treat those
 * as three different people. Comparing the tail recognises one.
 */
const PHONE_TAIL = 10;

@Injectable()
export class PatientsService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly numbering: NumberingService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Search, as docs/DESIGN.md §28 describes it.
   *
   * One free-text box matched against patient code, both names, phone and
   * email, because a receptionist has whatever the patient just said — not a
   * field name. A number typed into it is also matched against the phone
   * number with its punctuation removed, so "9876 543 210" finds a patient
   * stored as "+91-98765-43210".
   *
   * `dateOfBirth` is an exact filter rather than part of the text search:
   * it is what separates two people who genuinely share a common name.
   *
   * `ILIKE` with a leading wildcard cannot use a btree index. At the scale
   * of one laboratory's patient list that is the right trade for finding
   * "kumar" inside a surname; a trigram index is the answer if a tenant ever
   * grows past it.
   */
  async list(
    context: TenantContext,
    query: PatientListQueryDto,
  ): Promise<Paginated<PatientListRow>> {
    const { page, pageSize, skip, take } = paginationOf(query);

    // A filter or an order over something the caller may not read would tell
    // them what it says.
    const seesVisits = context.permissions.has("visit:read");
    const seesBills = context.permissions.has("billing:read");
    if (query.sort === "LAST_VISIT" && !seesVisits) this.refuse("visit:read");
    if (query.balance && !seesBills) this.refuse("billing:read");

    // With no branch there is no visit or bill to see, and `IN ()` is not SQL.
    const branches = context.authorizedBranchIds;
    const showVisits = seesVisits && branches.length > 0;
    const showBills = seesBills && branches.length > 0;

    const builder = this.repositories
      .for(Patient, context)
      .createQueryBuilder("patient")
      .skip(skip)
      .take(take);

    if (query.search) this.applySearch(builder, query.search);
    if (query.gender) builder.andWhere("patient.gender = :gender", { gender: query.gender });
    if (query.registeredFrom) {
      builder.andWhere("patient.createdAt >= :registeredFrom", {
        registeredFrom: query.registeredFrom,
      });
    }
    if (query.registeredTo) {
      // The whole closing day: `registeredTo` is a date, the column an instant.
      builder.andWhere("patient.createdAt < (CAST(:registeredTo AS date) + interval '1 day')", {
        registeredTo: query.registeredTo,
      });
    }
    if (query.balance) {
      builder.andWhere(showBills ? HAS_DUE : "1 = 0");
    }
    if (query.dateOfBirth) {
      builder.andWhere("patient.dateOfBirth = :dateOfBirth", { dateOfBirth: query.dateOfBirth });
    }

    if (showVisits || showBills) builder.setParameter("authorizedBranches", branches);
    const total = await builder.getCount();

    // Added after the count, which has no use for them.
    if (showVisits) builder.addSelect(LAST_VISIT, "last_visit_at");
    if (showBills) builder.addSelect(DUE, "due_amount");

    if (query.sort === "NAME") {
      builder
        .addSelect("lower(patient.firstName || ' ' || coalesce(patient.lastName, ''))", "name_key")
        .orderBy("name_key", "ASC");
    } else if (query.sort === "LAST_VISIT" && showVisits) {
      builder.orderBy("last_visit_at", "DESC", "NULLS LAST");
    }
    // Most recently registered first: the patient being looked for was very
    // often registered moments ago. The id settles a tie, so no page repeats
    // or skips anybody.
    builder.addOrderBy("patient.createdAt", "DESC").addOrderBy("patient.id", "ASC");

    const { entities, raw } = await builder.getRawAndEntities<{
      patient_id: string;
      last_visit_at?: Date | null;
      due_amount?: string;
    }>();
    const figures = new Map(raw.map((row) => [row.patient_id, row]));

    const rows = entities.map((patient): PatientListRow => {
      const row = figures.get(patient.id);
      return Object.assign(patient, {
        ...(seesVisits ? { lastVisitAt: row?.last_visit_at ?? null } : {}),
        ...(seesBills ? { dueAmount: row?.due_amount ?? "0.00" } : {}),
      });
    });

    return { rows, meta: paginatedMeta(page, pageSize, total) };
  }

  private refuse(permission: string): never {
    throw new ForbiddenException({
      code: ApiErrorCode.FORBIDDEN,
      message: `This list needs the ${permission} permission to be read that way.`,
    });
  }

  /** What this patient owes on live bills, in the branches the caller works in. */
  async owedBy(context: TenantContext, id: string): Promise<string> {
    const branches = context.authorizedBranchIds;
    if (branches.length === 0) return "0.00";

    const row = await this.repositories
      .for(Patient, context)
      .createQueryBuilder("patient")
      .select(DUE, "due_amount")
      .andWhere("patient.id = :id", { id })
      .setParameter("authorizedBranches", branches)
      .getRawOne<{ due_amount: string }>();
    return row?.due_amount ?? "0.00";
  }

  /** Another laboratory's patient is 404, never 403 (docs/MULTI_TENANCY.md §21). */
  async findOne(context: TenantContext, id: string): Promise<Patient> {
    return this.repositories.for(Patient, context).findByIdOrFail(id);
  }

  /**
   * Register a patient.
   *
   * Three things happen here that do not happen in master-data CRUD.
   *
   * **The client may bring its own id.** Re-sending one that already exists
   * in this laboratory returns that patient instead of failing, which makes
   * registration idempotent: a request retried after a timeout, or replayed
   * when an offline device synchronises, cannot create a second person
   * (docs/DATABASE.md §3, §37).
   *
   * **Obvious duplicates are refused** rather than merged or silently
   * accepted (docs/PHASES.md §13). The caller is told what matched and can
   * re-submit with `allowDuplicate` once they have decided it really is a
   * different person.
   *
   * **The patient code is allocated inside the insert's own transaction**,
   * so a failed registration leaves no gap in the numbering and no code is
   * ever issued for a row that does not exist.
   */
  async create(context: TenantContext, dto: CreatePatientDto): Promise<Patient> {
    const { id, allowDuplicate, age, ...fields } = dto;

    if (id) {
      const existing = await this.repositories.for(Patient, context).findOne({ where: { id } });
      if (existing) return existing;
    }

    // Resolved before duplicate detection, not after: a stated age becomes a
    // birth date, and that date is what the name+date rule compares against.
    const birth = this.resolveBirthDate(dto.dateOfBirth, age);

    if (allowDuplicate !== true) {
      await this.refuseObviousDuplicates(context, dto, birth.dateOfBirth ?? null);
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        const repository = this.repositories.inTransaction(Patient, context, manager);
        const patientCode = await this.numbering.next(
          manager,
          NumberScope.PATIENT,
          context.tenantId,
        );

        // `insert`, never `save`: given a client-supplied primary key `save`
        // finds and updates whatever row already holds it — including one in
        // another laboratory. See `TenantScopedRepository.insert`.
        const row = await repository.insert({
          // Present only when the client minted it; otherwise the database
          // default supplies one.
          ...(id ? { id } : {}),
          ...fields,
          // After `fields`, which may carry the raw `dateOfBirth`: when an
          // age was stated instead, this is the date derived from it.
          ...birth,
          patientCode,
          version: 1,
        });

        // Read back for the columns the database filled in: the timestamps,
        // and the generated id when the client did not supply one.
        return repository.findByIdOrFail(row.id);
      });
    } catch (error) {
      throw this.describeInsertFailure(error);
    }
  }

  /**
   * Turn a primary-key collision into a refusal the caller can act on.
   *
   * Only reachable when the client minted the id, and only when that id is
   * already held by a patient somewhere on the platform — possibly in
   * another laboratory, which is why the message says nothing about the row
   * it collided with. Confirming whose it is would leak across the tenant
   * boundary, and for a UUID the caller generated itself, "pick another" is
   * the whole of the useful advice.
   */
  private describeInsertFailure(error: unknown): unknown {
    if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) return error;

    return new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message: "That patient identifier is already in use. Generate a new one and retry.",
    });
  }

  /**
   * Update a patient, refusing a stale write.
   *
   * `expectedVersion` is docs/DATABASE.md §38: a client holding version 4
   * while the server holds 5 has not seen someone else's edit, and the
   * server must say so rather than overwrite it. The check is optional
   * because a form that just loaded the record is not racing anyone; a
   * synchronising client always sends it.
   *
   * The conflict is detected in the same statement that performs the write —
   * `WHERE id = … AND version = …` — rather than by reading the row first.
   * A read-then-write leaves a window in which another request commits
   * between the two, which is the exact failure this is meant to prevent.
   */
  async update(context: TenantContext, id: string, dto: UpdatePatientDto): Promise<Patient> {
    const { expectedVersion, age, ...changes } = dto;
    const repository = this.repositories.for(Patient, context);
    const existing = await repository.findByIdOrFail(id);

    const birth = this.resolveBirthDate(dto.dateOfBirth, age);

    // Only fields the caller actually sent: an absent optional must not
    // overwrite a stored value with undefined. An explicit null does clear
    // the field — that is how a phone number is removed.
    const defined = Object.fromEntries(
      Object.entries({ ...changes, ...birth }).filter(([, value]) => value !== undefined),
    );

    const result = await repository.update(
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
          "This patient has been changed by someone else since you loaded it. " +
          "Reload the record and reapply your changes.",
      });
    }

    return repository.findByIdOrFail(id);
  }

  /**
   * Turn whatever the request said about the patient's age into the one pair
   * of columns that stores it.
   *
   * A stated age becomes a date of birth here and is never stored as given
   * (see `Patient.dobIsEstimated` for why). Supplying both a birth date and
   * an age is refused rather than reconciled: the two would disagree as soon
   * as they came from different sources, and there is no honest rule for
   * picking a winner.
   *
   * Returning `{}` when the request mentioned neither is what lets `update`
   * leave a stored birth date alone — an absent field is not an instruction
   * to clear one.
   */
  private resolveBirthDate(
    dateOfBirth: string | null | undefined,
    age: PatientAgeDto | undefined,
  ): ResolvedBirthDate {
    if (age === undefined) {
      // An explicit date — or an explicit null clearing one — always lands
      // as a fact rather than an estimate. Clearing it must also clear the
      // flag, or `ck_patients_estimate_needs_dob` refuses the row.
      return dateOfBirth === undefined ? {} : { dateOfBirth, dobIsEstimated: false };
    }

    if (dateOfBirth !== undefined && dateOfBirth !== null) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: "Give either a date of birth or an age, not both.",
      });
    }

    if (age.value > MAX_AGE[age.unit]) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: `An age of ${String(age.value)} ${age.unit.toLowerCase()}s is not a lifespan.`,
      });
    }

    return { dateOfBirth: birthDateFrom(age), dobIsEstimated: true };
  }

  /**
   * Refuse a registration that is almost certainly a second record for
   * someone already registered.
   *
   * Two signals, both chosen because they are cheap to check and rarely
   * coincidental within one laboratory:
   *
   * - the same phone number, compared as its last ten digits so that
   *   "+91 98765 43210" and "9876543210" are recognised as one number;
   * - the same full name *and* the same date of birth.
   *
   * Neither is conclusive — families share a phone, twins share a birthday —
   * which is why this refuses rather than merges, and why `allowDuplicate`
   * exists. A merge tool belongs with the synchronisation work of Phase 14
   * (docs/PRD.md §18); at registration the cheapest correct action is to
   * make the receptionist look at what already exists.
   */
  private async refuseObviousDuplicates(
    context: TenantContext,
    dto: CreatePatientDto,
    dateOfBirth: string | null,
  ): Promise<void> {
    const phoneTail = tailOf(dto.phone);
    const hasNameMatch = dateOfBirth !== null;

    if (!phoneTail && !hasNameMatch) return;

    const builder = this.repositories.for(Patient, context).createQueryBuilder("patient");
    const clauses: string[] = [];
    const parameters: Record<string, unknown> = {};

    if (phoneTail) {
      clauses.push(
        `right(regexp_replace(patient.phone, '\\D', '', 'g'), ${String(PHONE_TAIL)}) = :phoneTail`,
      );
      parameters.phoneTail = phoneTail;
    }

    if (hasNameMatch) {
      clauses.push(
        "(lower(patient.firstName) = :firstName" +
          " AND lower(coalesce(patient.lastName, '')) = :lastName" +
          " AND patient.dateOfBirth = :dateOfBirth)",
      );
      parameters.firstName = dto.firstName.toLowerCase();
      parameters.lastName = (dto.lastName ?? "").toLowerCase();
      parameters.dateOfBirth = dateOfBirth;
    }

    const matches = await builder
      .andWhere(`(${clauses.join(" OR ")})`, parameters)
      .orderBy("patient.createdAt", "DESC")
      .take(DUPLICATE_SAMPLE)
      .getMany();

    if (matches.length === 0) return;

    const named = matches
      .map((patient) => `${fullName(patient)} (${patient.patientCode})`)
      .join(", ");

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message:
        `This looks like someone already registered here: ${named}. ` +
        "Open that record to add a visit, or confirm this is a different person to register anyway.",
    });
  }

  /**
   * The free-text clause.
   *
   * Written as one `andWhere` containing an OR rather than several chained
   * `orWhere` calls: an `orWhere` appended after the tenant predicate would
   * sit at the same level as it and widen the query past this laboratory.
   */
  private applySearch(builder: SelectQueryBuilder<Patient>, search: string): void {
    // Only text written like a number: the digits of `P10001` are not one.
    const digits = phoneDigits(search);

    const clauses = [
      "patient.patientCode ILIKE :search",
      "patient.firstName ILIKE :search",
      "patient.lastName ILIKE :search",
      "patient.email ILIKE :search",
      "(patient.firstName || ' ' || coalesce(patient.lastName, '')) ILIKE :search",
      ...(digits ? ["regexp_replace(patient.phone, '\\D', '', 'g') LIKE :digits"] : []),
    ];

    builder.andWhere(`(${clauses.join(" OR ")})`, {
      search: `%${search.trim().replace(/\s+/g, " ")}%`,
      ...(digits ? { digits: `%${digits}%` } : {}),
    });
  }
}

/**
 * The birth date a stated age implies, as `YYYY-MM-DD`.
 *
 * Computed in UTC, like every other date in this system: subtracting an age
 * in local time would land on the previous day for any laboratory west of
 * Greenwich whenever the server ran before noon.
 *
 * `Date.UTC` normalises out-of-range parts, so subtracting twenty months
 * rolls the year back on its own. A birthday of 29 February lands on 1 March
 * in a non-leap year, which for a date nobody asserted in the first place is
 * the right amount of precision to care about.
 */
function birthDateFrom(age: PatientAgeDto, now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();

  const born =
    age.unit === "YEAR"
      ? Date.UTC(year - age.value, month, day)
      : age.unit === "MONTH"
        ? Date.UTC(year, month - age.value, day)
        : Date.UTC(year, month, day - age.value);

  return new Date(born).toISOString().slice(0, 10);
}

/** A phone number reduced to the characters that identify it. */
function digitsOf(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

/**
 * The trailing digits a phone number is recognised by, or `""` when there
 * are too few for it to be one.
 *
 * Short strings are rejected rather than padded: matching on four digits
 * would report unrelated people as duplicates of each other.
 */
function tailOf(value: string | null | undefined): string {
  const digits = digitsOf(value);
  return digits.length >= PHONE_TAIL ? digits.slice(-PHONE_TAIL) : "";
}

function fullName(patient: Patient): string {
  return patient.lastName ? `${patient.firstName} ${patient.lastName}` : patient.firstName;
}
