import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { SelectQueryBuilder } from "typeorm";

import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { NumberScope, NumberingService } from "../numbering/numbering.service.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import { Order } from "../orders/entities/order.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { ExternalLaboratoriesService } from "./external-laboratories.service.js";
import { ExternalReferralEvent } from "./entities/external-referral-event.entity.js";
import { ExternalReferral } from "./entities/external-referral.entity.js";
import { ExternalTestMapping } from "./entities/external-test-mapping.entity.js";
import {
  CHASEABLE_REFERRALS,
  OUTSTANDING_REFERRALS,
  ReferralLifecycleService,
} from "./referral-lifecycle.service.js";
import { referralEventView, referralView } from "./referral.view.js";
import type { ReferralEventView, ReferralResultStage, ReferralView } from "./referral.view.js";
import type {
  CreateReferralDto,
  ReferralFollowUpDto,
  ReferralQueryDto,
  UpdateReferralDto,
} from "./dto/referral.dto.js";

/** What a referral read carries, so a detail screen needs one request. */
const REFERRAL_RELATIONS = {
  order: true,
  orderItem: { test: true },
  patient: true,
  externalLaboratory: true,
  sample: true,
} as const;

/**
 * Past its expected date and still chaseable.
 *
 * Decided in SQL so the filter, the flag and the row count are one answer.
 * `expected_result_at` is null wherever no turnaround was promised, which
 * makes such a referral honestly **not** overdue rather than overdue against
 * a number nobody agreed.
 *
 * One definition of the rule, taking how the status membership is spelled,
 * because it is used twice — once as a query-builder predicate and once in
 * the raw statement that projects the flag. Two copies would be a filtered
 * list whose flags disagreed with the filter.
 *
 * Only the membership test differs, and it has to: the builder has
 * TypeORM's list expansion, while the raw statement binds a text array
 * positionally. The two date conditions — the part that is actually the
 * rule — are written once.
 */
const overdue = (statusMembership: string): string => `(
  "referral"."expected_result_at" IS NOT NULL
  AND "referral"."expected_result_at" < now()
  AND ${statusMembership}
)`;

/** The query-builder form, using TypeORM's list expansion. */
const OVERDUE = overdue(`"referral"."status" IN (:...chaseable)`);

/**
 * How far the finding has got, in each discipline's own terms.
 *
 * Read from `order_item_results`, the view across all three result tables,
 * for the reason everything else reads it: a query against `results` alone
 * is a bug that only shows up in a microbiology laboratory.
 *
 * It is a **display** read. Nothing branches on it, and in particular
 * nothing about the referral lifecycle is decided by it in this stage —
 * `COMPLETED` is set by the slice that records a result, from the same view.
 * `has_value` is what separates a blank draft from work in progress, as it
 * does in the worklist.
 */
const RESULT_STAGE = `
  CASE
    WHEN EXISTS (
      SELECT 1 FROM "order_item_results" r
       WHERE r."order_item_id" = oi."id" AND r."tenant_id" = oi."tenant_id"
         AND r."status" = 'RELEASED'
    ) THEN 'RELEASED'
    WHEN EXISTS (
      SELECT 1 FROM "order_item_results" r
       WHERE r."order_item_id" = oi."id" AND r."tenant_id" = oi."tenant_id"
         AND r."status" = 'VERIFIED'
    ) THEN 'VERIFIED'
    WHEN EXISTS (
      SELECT 1 FROM "order_item_results" r
       WHERE r."order_item_id" = oi."id" AND r."tenant_id" = oi."tenant_id"
         AND r."status" IN ('SUBMITTED', 'UNDER_VERIFICATION')
    ) THEN 'AWAITING_VERIFICATION'
    WHEN EXISTS (
      SELECT 1 FROM "order_item_results" r
       WHERE r."order_item_id" = oi."id" AND r."tenant_id" = oi."tenant_id"
         AND r."status" = 'DRAFT' AND r."has_value"
    ) THEN 'IN_PROGRESS'
    ELSE 'NOT_ENTERED'
  END
`;

/**
 * Raising, reading and amending external referrals
 * (docs/PHASES.md Phase 19).
 *
 * ## What a caller may state, and what it may not
 *
 * One field: which laboratory. Everything else is derived — the branch,
 * order, patient and visit from the ordered test; the specimen through
 * `sample_items`; the external test's name, code, cost and turnaround from
 * the mapping. That is not minimalism for its own sake: a client that could
 * state its own cost could quote itself a rate, and one that could state its
 * own specimen could attach a tube that never carried the test.
 *
 * ## Nothing is routed automatically
 *
 * A preferred mapping pre-selects in the drawer and decides nothing. The
 * brief is explicit about it, and so is the absence of any code here that
 * raises a referral without being asked to.
 *
 * ## It does not touch the order
 *
 * No `order_items.status` value is written, no total is recalculated and no
 * invoice is consulted. An outsourced line is `IN_PROGRESS` like any other
 * being worked — `settleWork`, `recalculateTotals`, the worklist's
 * `NOT_DONE` and a CHECK constraint all read that column, and a second
 * value would make two records claim to say whether the line is finished.
 */
@Injectable()
export class ReferralsService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly laboratories: ExternalLaboratoriesService,
    private readonly lifecycle: ReferralLifecycleService,
    private readonly numbering: NumberingService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Refer one ordered test to an external laboratory.
   *
   * Everything happens in one transaction: allocating the referral number,
   * resolving the specimen and writing the row. A failure at any point
   * leaves no referral and no gap in the numbering.
   */
  async create(
    context: TenantContext,
    orderItemId: string,
    dto: CreateReferralDto,
  ): Promise<ReferralView> {
    // Idempotency first: posting the same client-minted referral twice
    // returns the first rather than raising a second.
    if (dto.id) {
      const existing = await this.repositories
        .for(ExternalReferral, context)
        .findOne({ where: { id: dto.id } });
      if (existing) return this.findOne(context, existing.id);
    }

    const { orderItem, order } = await this.loadLine(context, orderItemId);

    const laboratory = await this.laboratories.assertUsable(
      context,
      dto.externalLaboratoryId,
      order.branchId,
    );

    const mapping = await this.resolveMapping(context, laboratory.id, orderItem.testId as string);

    const commit = (dto.status ?? "AWAITING_DISPATCH") === "AWAITING_DISPATCH";

    const created = await this.insert(context, {
      id: dto.id,
      orderItem,
      order,
      laboratoryId: laboratory.id,
      laboratoryTurnaround: laboratory.defaultTurnaroundMinutes,
      mapping,
      commit,
      notes: dto.notes ?? null,
    });

    return this.findOne(context, created);
  }

  private async insert(
    context: TenantContext,
    spec: {
      id?: string;
      orderItem: OrderItem;
      order: Order;
      laboratoryId: string;
      laboratoryTurnaround: number | null;
      mapping: ExternalTestMapping;
      commit: boolean;
      notes: string | null;
    },
  ): Promise<string> {
    /*
     * The turnaround promised for *this* referral: the mapping's, falling
     * back to the laboratory's default, and null when neither says one.
     *
     * `expected_result_at` is computed from it here rather than in SQL so
     * that the two are derived from one instant. A CHECK constraint ties
     * them together — an expected date exists exactly where a turnaround was
     * promised — and computing one from `now()` while the other came from
     * the application clock is how that pair comes to disagree by the length
     * of a round trip.
     */
    const turnaround = spec.mapping.turnaroundMinutes ?? spec.laboratoryTurnaround;
    const requestedAt = new Date();
    const expectedResultAt =
      turnaround === null ? null : new Date(requestedAt.getTime() + turnaround * 60_000);

    try {
      return await this.dataSource.transaction(async (manager) => {
        // A laboratory cannot send what it does not hold. Resolving the
        // specimen here, inside the transaction, is also what keeps
        // `ResultLifecycleService.assertVerifiable` satisfied later with no
        // change to it — see `resolveSpecimen`.
        const sample = spec.commit
          ? await this.lifecycle.resolveSpecimen(context, spec.orderItem.id, manager)
          : null;

        const referralNumber = await this.numbering.next(
          manager,
          NumberScope.REFERRAL,
          context.tenantId,
        );

        // `insert`, never `save`: with a client-supplied primary key `save`
        // would find and update whatever row already holds it, in any
        // laboratory (see `TenantScopedRepository.insert`).
        const referral = await this.repositories
          .inTransaction(ExternalReferral, context, manager)
          .insert({
            ...(spec.id ? { id: spec.id } : {}),
            // Inherited from the ordered test, never accepted from a client.
            branchId: spec.order.branchId,
            referralNumber,
            orderId: spec.order.id,
            orderItemId: spec.orderItem.id,
            patientId: spec.order.patientId,
            visitId: spec.order.visitId,
            externalLaboratoryId: spec.laboratoryId,
            externalTestMappingId: spec.mapping.id,
            sampleId: sample?.id ?? null,
            // Snapshotted from the mapping and never read back from it:
            // renegotiating a rate must not rewrite what this referral was
            // quoted (docs/DATABASE.md §43).
            externalTestName: spec.mapping.externalTestName,
            externalTestCode: spec.mapping.externalTestCode,
            turnaroundMinutes: turnaround,
            status: spec.commit ? ("AWAITING_DISPATCH" as const) : ("DRAFT" as const),
            requestedAt,
            requestedBy: context.userId,
            expectedResultAt,
            notes: spec.notes,
            quotedCost: spec.mapping.cost,
            // What the patient is paying for this line, as it stands now.
            // Informational, for margin reporting; nothing bills from it.
            patientCharge: spec.orderItem.netAmount,
            costStatus: "PENDING" as const,
            version: 1,
          });

        await this.lifecycle.appendEvent(manager, context, referral.id, "CREATED", {
          eventTime: requestedAt,
          notes: spec.commit ? null : "Raised as a draft.",
        });

        return referral.id;
      });
    } catch (error) {
      if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) throw error;

      // Either the client-minted id collided, or — far more likely — this
      // test already has a live referral. The partial unique index is what
      // prevents the duplicate; this turns it into something readable.
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          "This test has already been referred to an external laboratory. " +
          "Cancel the existing referral first if it is to go somewhere else.",
      });
    }
  }

  /** Commit a draft, which is where the specimen requirement bites. */
  async commit(context: TenantContext, id: string): Promise<ReferralView> {
    const referral = await this.load(context, id);

    await this.dataSource.transaction(async (manager) => {
      const sample = await this.lifecycle.resolveSpecimen(context, referral.orderItemId, manager);

      await this.lifecycle.transition(
        context,
        referral,
        "AWAITING_DISPATCH",
        {},
        { sampleId: sample.id },
        manager,
      );
    });

    return this.findOne(context, id);
  }

  /**
   * Withdraw a referral.
   *
   * Only before the specimen leaves the building — see
   * `ALLOWED_TRANSITIONS`. Once a tube is in a courier bag, "never mind" is
   * not something this system can make true, and the honest record is a
   * follow-up note followed by whatever the external laboratory does.
   *
   * The row is kept, with its reason: the partial unique index excludes
   * cancelled referrals, so the test can be referred again — which is the
   * point — and the history of where it was sent first survives.
   */
  async cancel(context: TenantContext, id: string, reason: string): Promise<ReferralView> {
    const referral = await this.load(context, id);

    await this.lifecycle.transition(context, referral, "CANCELLED", { notes: reason });

    return this.findOne(context, id);
  }

  /** Change what a referral says about itself. Never where it is. */
  async update(context: TenantContext, id: string, dto: UpdateReferralDto): Promise<ReferralView> {
    const referral = await this.load(context, id);

    if (referral.expectedResultAt === null && dto.expectedResultAt !== undefined) {
      // The CHECK constraint ties an expected date to a promised turnaround,
      // so setting one here would be refused by the database. Saying why is
      // more use than surfacing a constraint name.
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          "This referral has no expected date because no turnaround time was agreed for it. " +
          "Set a turnaround on the laboratory or on its mapping for this test, and raise " +
          "future referrals against that.",
      });
    }

    const defined = Object.fromEntries(
      Object.entries({
        externalReferenceNumber: dto.externalReferenceNumber,
        notes: dto.notes,
        expectedResultAt:
          dto.expectedResultAt === undefined ? undefined : new Date(dto.expectedResultAt),
      }).filter(([, value]) => value !== undefined),
    );

    if (Object.keys(defined).length > 0) {
      await this.repositories
        .for(ExternalReferral, context)
        .update({ id: referral.id }, { ...defined, version: referral.version + 1 });
    }

    return this.findOne(context, id);
  }

  /**
   * Record a telephone call or a stated delay.
   *
   * Appends an event and moves nothing, which is the whole reason
   * `external_referral_events` exists rather than a notes column each entry
   * would overwrite. Allowed in every state including the terminal ones: a
   * laboratory explaining a month later why a rejected specimen was refused
   * is exactly the note somebody will want.
   */
  async recordFollowUp(
    context: TenantContext,
    id: string,
    dto: ReferralFollowUpDto,
  ): Promise<ReferralEventView[]> {
    const referral = await this.load(context, id);

    await this.lifecycle.note(context, referral.id, dto.eventType, {
      id: dto.id,
      eventTime: dto.eventTime ? new Date(dto.eventTime) : undefined,
      notes: dto.notes,
    });

    return this.listEvents(context, id);
  }

  // -------------------------------------------------------------------- reads

  /**
   * A page of referrals, never wider than the caller's branch access.
   *
   * Referrals are branch-owned (docs/MULTI_TENANCY.md §12), so the list is
   * confined to `authorizedBranchIds` before any filter the caller asked
   * for. An empty grant means no referrals — never all of them.
   */
  async list(context: TenantContext, query: ReferralQueryDto): Promise<Paginated<ReferralView>> {
    const { page, pageSize, skip, take } = paginationOf(query);

    if (context.authorizedBranchIds.length === 0) {
      return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
    }

    const [rows, total] = await this.scoped(context, query)
      .orderBy("referral.createdAt", "DESC")
      // The referral number breaks the tie: `now()` is transaction time in
      // PostgreSQL, so referrals raised together share `created_at` to the
      // microsecond. Ordering on that alone is a partial order and rows
      // shuffle between requests, which on a paginated list means a row can
      // appear on two pages or none.
      .addOrderBy("referral.referralNumber", "DESC")
      .skip(skip)
      .take(take)
      .getManyAndCount();

    return { rows: await this.views(context, rows), meta: paginatedMeta(page, pageSize, total) };
  }

  /** Another laboratory's referral is 404, never 403 (docs/MULTI_TENANCY.md §21). */
  async findOne(context: TenantContext, id: string): Promise<ReferralView> {
    const referral = await this.load(context, id);
    const extras = await this.extrasFor(context, [referral.id]);

    return referralView(referral, {
      resultStage: extras.get(referral.id)?.resultStage ?? "NOT_ENTERED",
      overdue: extras.get(referral.id)?.overdue ?? false,
      includeCost: context.permissions.has("externalcost:read"),
    });
  }

  /** Every referral raised against one order, oldest first. */
  async listForOrder(context: TenantContext, orderId: string): Promise<ReferralView[]> {
    // Reading the order first turns another laboratory's id into a 404 here
    // rather than an empty list, which would read as "nothing outsourced".
    const order = await this.repositories.for(Order, context).findByIdOrFail(orderId);
    this.repositories.assertBranchAuthorized(context, order.branchId);

    const rows = await this.repositories.for(ExternalReferral, context).find({
      where: { orderId },
      relations: REFERRAL_RELATIONS,
      order: { createdAt: "ASC", referralNumber: "ASC" },
    });

    return this.views(context, rows);
  }

  /**
   * One referral's history, oldest first.
   *
   * The performer is joined with an explicit column list rather than
   * `relations: { performer: true }`. `users.password_hash` is an ordinary
   * selected column on the entity, so loading the whole relation would put
   * every member's hash into the response body — the same reason
   * `SamplesService.listEvents` names its three fields.
   */
  async listEvents(context: TenantContext, id: string): Promise<ReferralEventView[]> {
    await this.load(context, id);

    const events = await this.repositories
      .for(ExternalReferralEvent, context)
      .createQueryBuilder("event")
      .leftJoin("event.performer", "performer")
      .addSelect(["performer.id", "performer.name", "performer.email"])
      .andWhere("event.referralId = :referralId", { referralId: id })
      .orderBy("event.eventTime", "ASC")
      .addOrderBy("event.createdAt", "ASC")
      .getMany();

    return events.map(referralEventView);
  }

  // ---------------------------------------------------------------- internals

  /** One referral with its relations, branch access checked. */
  async load(context: TenantContext, id: string): Promise<ExternalReferral> {
    const referral = await this.repositories
      .for(ExternalReferral, context)
      .findByIdOrFail(id, { relations: REFERRAL_RELATIONS });

    this.repositories.assertBranchAuthorized(context, referral.branchId);

    return referral;
  }

  /**
   * The ordered test a referral is being raised against.
   *
   * Four refusals, each naming what to do instead. The third is the one
   * worth reading twice: a test configured as needing **no** specimen cannot
   * be referred, because every referral past `DRAFT` names a specimen and a
   * CHECK constraint enforces it. Reporting from externally prepared
   * material with nothing drawn here would need the aliquot model this
   * schema does not have, so it is refused rather than half-supported.
   */
  private async loadLine(
    context: TenantContext,
    orderItemId: string,
  ): Promise<{ orderItem: OrderItem; order: Order }> {
    const orderItem = await this.repositories
      .for(OrderItem, context)
      .findByIdOrFail(orderItemId, { relations: { test: true, order: true } });

    const order = orderItem.order;
    this.repositories.assertBranchAuthorized(context, order.branchId);

    if (orderItem.testId === null || orderItem.test === null) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          "That order line is a package charge rather than a test, so there is nothing to " +
          "refer. Refer the package's individual tests instead.",
      });
    }

    if (order.status === "CANCELLED") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "This order has been cancelled, so its tests are no longer to be sent out.",
      });
    }

    if (orderItem.status === "CANCELLED") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "This test has been withdrawn from the order.",
      });
    }

    if (orderItem.test.requiresSpecimen === false) {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          `"${orderItem.test.name}" is configured as needing no specimen, so there is nothing ` +
          "to send to an external laboratory. A referral always sends a specimen this " +
          "laboratory has received.",
      });
    }

    return { orderItem, order };
  }

  /**
   * The arrangement under which this laboratory performs this test.
   *
   * Required, and deliberately so: the mapping is what says they do it, what
   * they call it and what it costs, and a referral with none would have to
   * invent all three. The refusal names the configuration screen, because
   * the fix is somebody else's job.
   */
  private async resolveMapping(
    context: TenantContext,
    externalLaboratoryId: string,
    testId: string,
  ): Promise<ExternalTestMapping> {
    // Read through a repository rather than through
    // `ExternalTestMappingsService`: the question asked here is "the
    // arrangement for this pair, whatever its status", which is narrower
    // than anything that service offers and carries its own two refusals.
    // It also keeps this service's dependencies to the three it actually
    // calls into.
    const mapping = await this.repositories
      .for(ExternalTestMapping, context)
      .findOne({ where: { externalLaboratoryId, testId } });

    if (mapping === null) {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          "That external laboratory has no mapping for this test, so there is nothing to " +
          "quote or to ask them for. Add the test to the laboratory's supported tests first.",
      });
    }

    if (mapping.status !== "ACTIVE") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          "The arrangement for this test at that laboratory has been retired. " +
          "Reinstate it, or choose another laboratory.",
      });
    }

    return mapping;
  }

  /** The set of referrals a listing is about, before paging. */
  private scoped(
    context: TenantContext,
    query: ReferralQueryDto,
  ): SelectQueryBuilder<ExternalReferral> {
    const builder = this.repositories
      .for(ExternalReferral, context)
      .createQueryBuilder("referral")
      .leftJoinAndSelect("referral.order", "order")
      .leftJoinAndSelect("referral.orderItem", "orderItem")
      .leftJoinAndSelect("orderItem.test", "test")
      .leftJoinAndSelect("referral.patient", "patient")
      .leftJoinAndSelect("referral.externalLaboratory", "lab")
      .leftJoinAndSelect("referral.sample", "sample")
      .andWhere("referral.branchId IN (:...authorizedBranches)", {
        authorizedBranches: context.authorizedBranchIds,
      });

    // Asking for a branch outside the grant narrows the result to nothing
    // rather than widening it: the predicate above still stands.
    if (query.branchId) {
      builder.andWhere("referral.branchId = :branchId", { branchId: query.branchId });
    }
    if (query.externalLaboratoryId) {
      builder.andWhere("referral.externalLaboratoryId = :labId", {
        labId: query.externalLaboratoryId,
      });
    }
    if (query.patientId) {
      builder.andWhere("referral.patientId = :patientId", { patientId: query.patientId });
    }
    if (query.orderId) {
      builder.andWhere("referral.orderId = :orderId", { orderId: query.orderId });
    }
    if (query.testId) {
      builder.andWhere("orderItem.testId = :testId", { testId: query.testId });
    }

    if (query.status === "OUTSTANDING") {
      builder.andWhere("referral.status IN (:...outstanding)", {
        outstanding: OUTSTANDING_REFERRALS,
      });
    } else if (query.status && query.status !== "ALL") {
      builder.andWhere("referral.status = :status", { status: query.status });
    }

    if (query.costStatus) {
      builder.andWhere("referral.costStatus = :costStatus", { costStatus: query.costStatus });
    }

    // A breach is reported, never hidden: this filter exists so a supervisor
    // can open on the overdue ones, not so anyone can file them away — the
    // same note `WorklistService` carries about `breached`.
    if (query.overdue === "true") {
      builder.andWhere(OVERDUE, { chaseable: [...CHASEABLE_REFERRALS] });
    } else if (query.overdue === "false") {
      builder.andWhere(`NOT ${OVERDUE}`, { chaseable: [...CHASEABLE_REFERRALS] });
    }

    if (query.from) builder.andWhere("referral.requestedAt >= :from", { from: query.from });
    if (query.to) {
      // Inclusive of the whole closing day: `to` is a calendar date and the
      // column is an instant, so a plain `<=` would exclude that morning.
      builder.andWhere("referral.requestedAt < (:to::date + interval '1 day')", { to: query.to });
    }

    if (query.search) {
      builder.andWhere(
        "(referral.referralNumber ILIKE :search" +
          " OR referral.externalReferenceNumber ILIKE :search" +
          " OR referral.externalTestName ILIKE :search" +
          " OR order.orderNumber ILIKE :search" +
          " OR sample.barcode ILIKE :search" +
          " OR lab.name ILIKE :search" +
          " OR patient.patientCode ILIKE :search" +
          " OR patient.firstName ILIKE :search" +
          " OR patient.lastName ILIKE :search" +
          " OR test.name ILIKE :search)",
        { search: `%${query.search}%` },
      );
    }

    return builder;
  }

  /**
   * Add what the row itself cannot say: how far the finding has got, and
   * whether the referral is overdue.
   *
   * One batched query for the whole page rather than one per row. `overdue`
   * is recomputed here with the same predicate the filter uses, against
   * `now()` in the same statement, so a filtered list and the flags on it
   * cannot disagree.
   *
   * Cost is included only for a caller holding `externalcost:read` —
   * omitted, never zeroed, which is the rule `DashboardService` follows for
   * a figure the caller cannot see.
   */
  private async views(
    context: TenantContext,
    rows: readonly ExternalReferral[],
  ): Promise<ReferralView[]> {
    if (rows.length === 0) return [];

    const includeCost = context.permissions.has("externalcost:read");
    const extras = await this.extrasFor(
      context,
      rows.map((row) => row.id),
    );

    return rows.map((row) =>
      referralView(row, {
        resultStage: extras.get(row.id)?.resultStage ?? "NOT_ENTERED",
        overdue: extras.get(row.id)?.overdue ?? false,
        includeCost,
      }),
    );
  }

  /**
   * The two derived columns, for one page of referrals, in one statement.
   *
   * Raw SQL is a deliberate exception to routing every query through
   * `TenantScopedRepository`: this is a projection over a `UNION ALL` view
   * joined to `order_items`, which that wrapper does not express — the same
   * exception `OrdersService.recalculateTotals` and `WorklistService` take.
   * The tenant is not thereby unscoped. It is bound as `$1` from the
   * request's server-derived context and appears in both the outer predicate
   * and every correlated subquery, and the ids in `$2` came from a page the
   * scoped repository had already confined to this tenant and the caller's
   * branches.
   *
   * Casts are spelled `CAST(x AS t)` rather than `x::t` for the reason
   * `DashboardService` records: TypeORM rewrites named parameters across the
   * whole statement and mis-parses `::` while doing it.
   */
  private async extrasFor(
    context: TenantContext,
    ids: readonly string[],
  ): Promise<Map<string, { resultStage: ReferralResultStage; overdue: boolean }>> {
    const rows = await this.dataSource.query<
      { id: string; result_stage: ReferralResultStage; overdue: boolean }[]
    >(
      `
        SELECT "referral"."id" AS id,
               ${RESULT_STAGE} AS result_stage,
               ${overdue(`"referral"."status" = ANY(CAST($3 AS varchar[]))`)} AS overdue
          FROM "external_referrals" "referral"
          JOIN "order_items" oi
            ON oi."id" = "referral"."order_item_id" AND oi."tenant_id" = "referral"."tenant_id"
         WHERE "referral"."tenant_id" = $1
           AND "referral"."id" = ANY(CAST($2 AS uuid[]))
      `,
      [context.tenantId, [...ids], [...CHASEABLE_REFERRALS]],
    );

    return new Map(
      rows.map((row) => [row.id, { resultStage: row.result_stage, overdue: row.overdue }]),
    );
  }
}
