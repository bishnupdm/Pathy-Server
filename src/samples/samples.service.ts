import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import type { EntityManager } from "typeorm";

import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import type { SampleEventType, SampleStatus } from "../database/entities/status.js";
import { NumberScope, NumberingService } from "../numbering/numbering.service.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import { Order } from "../orders/entities/order.entity.js";
import {
  assertSpecimenConfigured,
  groupForCollection,
  needsSpecimenConfiguration,
} from "../master-data/specimen-configuration.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { SampleEvent } from "./entities/sample-event.entity.js";
import { SampleItem } from "./entities/sample-item.entity.js";
import { Sample } from "./entities/sample.entity.js";
import type {
  CollectSampleDto,
  ReceiveSampleDto,
  RejectSampleDto,
  SampleQueryDto,
} from "./dto/sample.dto.js";

/**
 * Which statuses a sample may move to from the one it holds.
 *
 * `PENDING → COLLECTED → RECEIVED` is the whole happy path. Rejection is
 * reachable from either of the last two and from neither end: an uncollected
 * sample has nothing to reject, and a rejected one is terminal — a
 * replacement is a new sample, not this one revived.
 */
const ALLOWED_TRANSITIONS: Record<SampleStatus, readonly SampleStatus[]> = {
  PENDING: ["COLLECTED"],
  COLLECTED: ["RECEIVED", "REJECTED"],
  RECEIVED: ["REJECTED"],
  REJECTED: [],
};

/** Still to be drawn or received — what the collection worklist opens on. */
const OUTSTANDING: readonly SampleStatus[] = ["PENDING", "COLLECTED"];

/**
 * Whether anything still has to be drawn into a tube nobody has filled yet.
 *
 * A tube is planned with the case and stays when its tests are taken off, so
 * that adding one back uses the same barcode. Until then nobody should be sent
 * to draw it. `DashboardService` keeps a copy for its counts.
 */
const STILL_WANTED = `("sample"."status" <> 'PENDING' OR EXISTS (
  SELECT 1
    FROM "sample_items" si
    JOIN "order_items" oi
      ON oi."id" = si."order_item_id" AND oi."tenant_id" = si."tenant_id"
   WHERE si."sample_id" = "sample"."id"
     AND si."tenant_id" = "sample"."tenant_id"
     AND oi."status" <> 'CANCELLED'))`;

/** What a sample read carries, so a detail screen needs one request. */
const SAMPLE_RELATIONS = {
  sampleType: true,
  container: true,
  branch: true,
  order: { patient: true },
  items: { orderItem: { test: true } },
} as const;

/**
 * The same set again for a read by order.
 *
 * It once omitted `order` on the grounds that a caller asking by order id
 * already had it. That stopped being true the moment the label sheet
 * started fetching this way: a printed label carries the patient and the
 * order number, and neither was in the payload — labels came out reading
 * "Unknown patient". The join is cheap and the assumption was not worth
 * keeping.
 */
const ORDER_SAMPLE_RELATIONS = {
  sampleType: true,
  container: true,
  order: { patient: true },
  items: { orderItem: { test: true } },
} as const;

@Injectable()
export class SamplesService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly numbering: NumberingService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Work out which specimens an order needs, and create the ones missing.
   *
   * Called by `OrdersService` from inside its own transaction, which already
   * holds the order's row lock. Samples are never created by hand — placing
   * the order is what decides which specimens are required, which is why
   * there is no `sample:create` permission code and no endpoint behind one.
   *
   * ## How the grouping works
   *
   * `groupForCollection` decides, and it is the only thing that does — the
   * browser's specimen preview mirrors that function so the two agree. One
   * sample per distinct **`(sample_type_id, container_id)`** across the
   * order's live test lines, with a null container joining the named one
   * when its sample type asks for exactly one. The rule and the reasoning
   * are in `master-data/specimen-configuration.ts`; what matters here is
   * that it is the pair and not the sample type alone, because two tests
   * agreeing on "whole blood" and disagreeing on the tube cannot share a
   * draw.
   *
   * A test with no sample type is not grouped. Whether that is a configured
   * "needs no specimen" or a misconfiguration is settled before this point:
   * `unplannedLines` returns only lines whose test requires a specimen, and
   * `assertSpecimenConfigured` refuses every one of those naming no type.
   *
   * ## Why it is safe to call twice
   *
   * Only lines with no live sample are considered, so adding a test to an
   * order plans a sample for that test alone and leaves the rest untouched.
   * Re-running it over an unchanged order does nothing.
   */
  async planForOrder(
    manager: EntityManager,
    context: TenantContext,
    orderId: string,
  ): Promise<void> {
    const order = await this.repositories
      .inTransaction(Order, context, manager)
      .findByIdOrFail(orderId);

    // A cancelled order needs nothing drawn, and a completed one is history.
    if (order.status === "CANCELLED" || order.status === "COMPLETED") return;

    const unplanned = await this.unplannedLines(manager, context, orderId);
    if (unplanned.length === 0) return;

    // Defence in depth. `OrdersService.resolveLines` refuses an order whose
    // tests are not configured, so reaching here with one means something
    // wrote order lines without going through it. Planning a partial set of
    // tubes would be the worst available outcome: the order looks planned,
    // the missing test is never drawn, and nothing downstream can tell.
    assertSpecimenConfigured(
      unplanned
        .map((line) => line.test)
        .filter((test): test is NonNullable<typeof test> => Boolean(test))
        .filter((test) => needsSpecimenConfiguration(test)),
    );

    // One group per tube. The shape handed in is the line's own specimen
    // columns, read from its test; a line whose test is somehow absent
    // carries a null sample type and is therefore not grouped, which the
    // two filters above have already established cannot happen.
    const groups = groupForCollection(
      unplanned.map((line) => ({
        itemId: line.id,
        sampleTypeId: line.test?.sampleTypeId ?? null,
        containerId: line.test?.containerId ?? null,
      })),
    );

    // A tube that has not been drawn yet can still take another test, so a
    // newly-ordered test joins the pending sample of its type rather than
    // demanding a second draw. Once a sample is collected it is physically
    // in a rack somewhere and this stops applying: an add-on to a drawn
    // specimen is a decision for the laboratory, not something order entry
    // should assume, so a new sample is planned and can be rejected if the
    // original tube turns out to have volume enough.
    const pending = await this.repositories
      .inTransaction(Sample, context, manager)
      .find({ where: { orderId, status: "PENDING" } });

    for (const group of groups) {
      const itemIds = group.members.map((member) => member.itemId);

      // Matched on **both** columns, never the sample type alone. A pending
      // tube has a barcode and may already have had its label printed, and
      // that label carries the container — so a line needing a different
      // one cannot be hung off it, and the planner cannot quietly rewrite
      // the container of a tube that already exists. Over-drawing is the
      // safe failure here: a redundant tube can be rejected, whereas two
      // incompatible tests in one tube cannot be un-mixed.
      const existing = pending.find(
        (sample) =>
          sample.sampleTypeId === group.sampleTypeId && sample.containerId === group.containerId,
      );

      if (existing) {
        await this.linkItems(manager, context, existing.id, itemIds);
        continue;
      }

      await this.createSample(manager, context, {
        order,
        sampleTypeId: group.sampleTypeId,
        containerId: group.containerId,
        orderItemIds: itemIds,
        replacesSampleId: null,
      });
    }
  }

  /** Attach ordered tests to a sample. */
  private async linkItems(
    manager: EntityManager,
    context: TenantContext,
    sampleId: string,
    orderItemIds: readonly string[],
  ): Promise<void> {
    const links = this.repositories.inTransaction(SampleItem, context, manager);

    for (const orderItemId of orderItemIds) {
      await links.insert({ sampleId, orderItemId });
    }
  }

  /**
   * The order's test lines that no live sample is already carrying.
   *
   * The "live" part is what makes rejection work: once a sample is refused
   * its lines are unplanned again, and the next call draws them afresh.
   *
   * Reached through the tenant-scoped repository, so the tenant predicate is
   * on the query before any of these conditions.
   */
  private async unplannedLines(
    manager: EntityManager,
    context: TenantContext,
    orderId: string,
  ): Promise<OrderItem[]> {
    return (
      this.repositories
        .inTransaction(OrderItem, context, manager)
        .createQueryBuilder("item")
        .innerJoinAndSelect("item.test", "test")
        .andWhere("item.orderId = :orderId", { orderId })
        .andWhere("item.status <> 'CANCELLED'")
        // Lines whose test needs a tube. **Not** `sampleTypeId IS NOT NULL`,
        // which is what this used to say and was the silent skip itself: an
        // unconfigured test was filtered out here, before any code could
        // notice it, so `planForOrder` could not have refused it even had it
        // wanted to. Now the unconfigured lines come back and
        // `assertSpecimenConfigured` is what decides.
        .andWhere("test.requiresSpecimen = true")
        .andWhere(
          `NOT EXISTS (
           SELECT 1
             FROM "sample_items" link
             JOIN "samples" s
               ON s."id" = link."sample_id" AND s."tenant_id" = link."tenant_id"
            WHERE link."order_item_id" = item."id"
              AND link."tenant_id" = item."tenant_id"
              AND s."status" <> 'REJECTED'
         )`,
        )
        .orderBy("item.createdAt", "ASC")
        .getMany()
    );
  }

  /** Insert one sample, its links and its opening event. */
  private async createSample(
    manager: EntityManager,
    context: TenantContext,
    spec: {
      order: Order;
      sampleTypeId: string;
      containerId: string | null;
      orderItemIds: readonly string[];
      replacesSampleId: string | null;
    },
  ): Promise<Sample> {
    const barcode = await this.numbering.next(manager, NumberScope.SAMPLE, context.tenantId);

    const sample = await this.repositories.inTransaction(Sample, context, manager).insert({
      // Branch and order are inherited, never accepted from a caller — the
      // same rule orders take from visits and invoices from orders.
      branchId: spec.order.branchId,
      orderId: spec.order.id,
      sampleTypeId: spec.sampleTypeId,
      containerId: spec.containerId,
      barcode,
      status: "PENDING" as const,
      replacesSampleId: spec.replacesSampleId,
      createdBy: context.userId,
      version: 1,
    });

    await this.linkItems(manager, context, sample.id, spec.orderItemIds);

    await this.appendEvent(manager, context, sample.id, "CREATED", {
      notes: spec.replacesSampleId ? "Replacement for a rejected sample." : null,
    });

    return sample;
  }

  /**
   * Append one row to a sample's history.
   *
   * `insert`, never `save`: the id may have been minted by the client, and
   * `save()` given a primary key finds and updates whatever row already
   * holds it, unscoped by tenant (see `TenantScopedRepository.insert`).
   */
  private async appendEvent(
    manager: EntityManager,
    context: TenantContext,
    sampleId: string,
    eventType: SampleEventType,
    fields: { id?: string; eventTime?: Date; notes?: string | null },
  ): Promise<void> {
    await this.repositories.inTransaction(SampleEvent, context, manager).insert({
      ...(fields.id ? { id: fields.id } : {}),
      sampleId,
      eventType,
      eventTime: fields.eventTime ?? new Date(),
      performedBy: context.userId,
      notes: fields.notes ?? null,
    });
  }

  /**
   * A page of samples, never wider than the caller's branch access.
   *
   * Samples are branch-owned (docs/MULTI_TENANCY.md §12), so the list is
   * confined to `authorizedBranchIds` before any filter the caller asked
   * for. An empty grant means no samples — never all of them.
   */
  async list(context: TenantContext, query: SampleQueryDto): Promise<Paginated<Sample>> {
    const { page, pageSize, skip, take } = paginationOf(query);

    if (context.authorizedBranchIds.length === 0) {
      return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
    }

    const builder = this.repositories
      .for(Sample, context)
      .createQueryBuilder("sample")
      .leftJoinAndSelect("sample.sampleType", "sampleType")
      .leftJoinAndSelect("sample.container", "container")
      .leftJoinAndSelect("sample.branch", "branch")
      .leftJoinAndSelect("sample.order", "order")
      .leftJoinAndSelect("order.patient", "patient")
      .andWhere("sample.branchId IN (:...authorizedBranches)", {
        authorizedBranches: context.authorizedBranchIds,
      })
      // Barcode breaks the tie, and it has to: `now()` is transaction time
      // in PostgreSQL, so every sample planned for one order shares a
      // `created_at` to the microsecond. Ordering on that alone is a
      // partial order, and the rows shuffle between requests — which on a
      // paginated list means a row can appear on two pages or none.
      .orderBy("sample.createdAt", "DESC")
      .addOrderBy("sample.barcode", "DESC")
      .skip(skip)
      .take(take);

    // Asking for a branch outside the grant narrows the result to nothing
    // rather than widening it: the predicate above still stands.
    if (query.branchId) {
      builder.andWhere("sample.branchId = :branchId", { branchId: query.branchId });
    }
    if (query.orderId) builder.andWhere("sample.orderId = :orderId", { orderId: query.orderId });
    if (query.patientId) {
      builder.andWhere("order.patientId = :patientId", { patientId: query.patientId });
    }
    if (query.sampleTypeId) {
      builder.andWhere("sample.sampleTypeId = :sampleTypeId", {
        sampleTypeId: query.sampleTypeId,
      });
    }
    if (query.status === "OUTSTANDING") {
      builder.andWhere("sample.status IN (:...outstanding)", { outstanding: OUTSTANDING });
      // A withdrawn order's specimens can never be drawn, so they are not
      // outstanding work. They stay visible under the explicit statuses and
      // under `ALL`, because the row is still a record of what was asked
      // for — this only keeps them off the collection room's list.
      builder.andWhere("order.status <> 'CANCELLED'").andWhere(STILL_WANTED);
    } else if (query.status && query.status !== "ALL") {
      builder.andWhere("sample.status = :status", { status: query.status });
    }
    if (query.from) builder.andWhere("sample.createdAt >= :from", { from: query.from });
    if (query.to) {
      // Inclusive of the whole closing day: `to` is a calendar date and the
      // column is an instant, so a plain `<=` would exclude that morning.
      builder.andWhere("sample.createdAt < (:to::date + interval '1 day')", { to: query.to });
    }
    if (query.search) {
      builder.andWhere(
        "(sample.barcode ILIKE :search" +
          " OR order.orderNumber ILIKE :search" +
          " OR patient.patientCode ILIKE :search" +
          " OR patient.firstName ILIKE :search" +
          " OR patient.lastName ILIKE :search)",
        { search: `%${query.search}%` },
      );
    }

    const [rows, total] = await builder.getManyAndCount();

    return { rows, meta: paginatedMeta(page, pageSize, total) };
  }

  /** Another laboratory's sample is 404, never 403 (docs/MULTI_TENANCY.md §21). */
  async findOne(context: TenantContext, id: string): Promise<Sample> {
    const sample = await this.repositories
      .for(Sample, context)
      .findByIdOrFail(id, { relations: SAMPLE_RELATIONS });

    this.repositories.assertBranchAuthorized(context, sample.branchId);

    return sample;
  }

  /** Every sample drawn or still to be drawn for one order, oldest first. */
  async listForOrder(context: TenantContext, orderId: string): Promise<Sample[]> {
    // Reading the order first turns another laboratory's id into a 404 here
    // rather than an empty list, which would read as "no samples yet".
    await this.repositories.for(Order, context).assertOwns(orderId);

    const samples = await this.repositories.for(Sample, context).find({
      where: { orderId },
      relations: ORDER_SAMPLE_RELATIONS,
      // Barcode breaks the tie — samples planned together share a
      // `created_at` exactly (see `list`).
      order: { createdAt: "ASC", barcode: "ASC" },
    });

    // `STILL_WANTED`, over rows already in hand: this list is what the labels
    // are printed from.
    return samples.filter(
      (sample) =>
        sample.status !== "PENDING" ||
        sample.items.some((link) => link.orderItem.status !== "CANCELLED"),
    );
  }

  /**
   * One sample's history, oldest first.
   *
   * The performer is joined with an explicit column list rather than
   * `relations: { performer: true }`. `users.password_hash` is an ordinary
   * selected column on the entity, so loading the whole relation would put
   * every technician's hash into the response body. Naming the three fields
   * a timeline actually shows is the fix; it is also the only join in this
   * service that reaches a table the tenant predicate does not cover, users
   * being a global identity (docs/MULTI_TENANCY.md §13).
   */
  async listEvents(context: TenantContext, id: string): Promise<SampleEvent[]> {
    await this.findOne(context, id);

    return this.repositories
      .for(SampleEvent, context)
      .createQueryBuilder("event")
      .leftJoin("event.performer", "performer")
      .addSelect(["performer.id", "performer.name", "performer.email"])
      .andWhere("event.sampleId = :sampleId", { sampleId: id })
      .orderBy("event.eventTime", "ASC")
      .addOrderBy("event.createdAt", "ASC")
      .getMany();
  }

  /** The specimen has been taken from the patient. */
  async collect(context: TenantContext, id: string, dto: CollectSampleDto): Promise<Sample> {
    return this.transition(context, id, "COLLECTED", dto, (at) => ({ collectedAt: at }));
  }

  /**
   * The laboratory has the specimen in hand.
   *
   * This is the point the order starts being worked, so it is also where
   * `orders.status` moves to `IN_PROGRESS` — the transition
   * `ORDER_STATUSES` describes as "driven by the sample and result
   * workflows of Phases 10 and 11".
   */
  async receive(context: TenantContext, id: string, dto: ReceiveSampleDto): Promise<Sample> {
    return this.transition(context, id, "RECEIVED", dto, (at) => ({ receivedAt: at }));
  }

  /**
   * The specimen is unusable.
   *
   * The rejected sample is never edited into a good one: it keeps its
   * status, its reason and its links, which is what makes "this test was run
   * twice because the first tube haemolysed" answerable later. With
   * `recollect`, a fresh sample is drawn for the same tests in the same
   * transaction, pointing back at this one.
   */
  async reject(context: TenantContext, id: string, dto: RejectSampleDto): Promise<Sample> {
    return this.transition(
      context,
      id,
      "REJECTED",
      dto,
      (at) => ({ rejectedAt: at, rejectionReason: dto.reason }),
      async (manager, sample) => {
        if (dto.recollect !== true) return;

        const order = await this.repositories
          .inTransaction(Order, context, manager)
          .findByIdOrFail(sample.orderId);

        const itemIds = await this.linkedOrderItemIds(manager, context, sample.id);
        if (itemIds.length === 0) return;

        await this.createSample(manager, context, {
          order,
          sampleTypeId: sample.sampleTypeId,
          containerId: sample.containerId,
          orderItemIds: itemIds,
          replacesSampleId: sample.id,
        });
      },
    );
  }

  /**
   * Move a sample along its lifecycle, recording that it happened.
   *
   * The status write and the event append are one transaction: a sample that
   * says it was collected but has no collection event would make its own
   * history a lie.
   *
   * The write is conditional on the status the caller was shown — `WHERE id
   * = … AND status = …` — so two technicians scanning the same tube at once
   * cannot both succeed. The loser gets the same refusal as someone who
   * tried an illegal transition, which is what actually happened.
   *
   * **The same event sent again is answered with the sample**, not refused.
   * The first answer was lost, the work is done, and an error would send
   * somebody looking for a problem that is not there.
   */
  private async transition(
    context: TenantContext,
    id: string,
    to: SampleStatus,
    dto: { id?: string; eventTime?: string; notes?: string | null },
    stamps: (at: Date) => Partial<Sample>,
    after?: (manager: EntityManager, sample: Sample) => Promise<void>,
  ): Promise<Sample> {
    const sample = await this.findOne(context, id);
    if (await this.isRecorded(context, id, to as SampleEventType, dto.id)) return sample;
    this.assertTransitionAllowed(sample.status, to);

    // Rejection stays open on a withdrawn order: a specimen already drawn
    // has to be accounted for however the order ended. Drawing a *new* one
    // for an order nobody is going to work is the thing to refuse.
    if (to !== "REJECTED" && sample.order?.status === "CANCELLED") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          "This order has been cancelled, so its samples are no longer to be collected. " +
          "Place a new order if the tests are still needed.",
      });
    }

    const at = dto.eventTime ? new Date(dto.eventTime) : new Date();

    try {
      await this.dataSource.transaction(async (manager) => {
        const result = await this.repositories
          .inTransaction(Sample, context, manager)
          .update(
            { id, status: sample.status },
            { ...stamps(at), status: to, version: sample.version + 1 },
          );

        if (result.affected === 0) {
          throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message:
              "This sample has been changed by someone else since you loaded it. " +
              "Reload it and try again.",
          });
        }

        await this.appendEvent(manager, context, id, to as SampleEventType, {
          id: dto.id,
          eventTime: at,
          notes: dto.notes ?? null,
        });

        if (after) await after(manager, sample);
        if (to === "RECEIVED") await this.startWork(manager, context, sample);
      });
    } catch (error) {
      // Two copies of one request at once: the other one landed.
      if (await this.isRecorded(context, id, to as SampleEventType, dto.id))
        return this.findOne(context, id);
      if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) throw error;

      // The id belongs to something else — another sample, or another step.
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "That event identifier is already in use. Generate a new one and retry.",
      });
    }

    return this.findOne(context, id);
  }

  private async isRecorded(
    context: TenantContext,
    sampleId: string,
    eventType: SampleEventType,
    id: string | undefined,
  ): Promise<boolean> {
    if (id === undefined) return false;
    return (
      (await this.repositories
        .for(SampleEvent, context)
        .count({ where: { id, sampleId, eventType } })) > 0
    );
  }

  /**
   * Mark work as started, the first time a sample arrives.
   *
   * Two records move, and they move for different reasons.
   *
   * **The order** goes `CONFIRMED → IN_PROGRESS`, conditional on
   * `CONFIRMED` so it fires once and never drags a completed or cancelled
   * order backwards. That is the transition `ORDER_STATUSES` describes as
   * "driven by the sample and result workflows of Phases 10 and 11".
   *
   * **The lines this sample carries** go `PENDING → IN_PROGRESS`, and only
   * those — `ORDER_ITEM_STATUSES` is deliberately separate from the
   * order's, because an order with three specimens has one received and two
   * still outstanding, and a single status cannot say that. Filtering on
   * `PENDING` leaves a cancelled line cancelled.
   *
   * Both are written through the scoped repository rather than by calling
   * `OrdersService`, which would make `OrdersModule` and `SamplesModule` a
   * cycle.
   */
  private async startWork(
    manager: EntityManager,
    context: TenantContext,
    sample: Sample,
  ): Promise<void> {
    const orders = this.repositories.inTransaction(Order, context, manager);
    const order = await orders.findByIdOrFail(sample.orderId);

    if (order.status === "CONFIRMED") {
      await orders.update(
        { id: sample.orderId, status: "CONFIRMED" },
        { status: "IN_PROGRESS" as const, version: order.version + 1 },
      );
    }

    const itemIds = await this.linkedOrderItemIds(manager, context, sample.id);
    if (itemIds.length === 0) return;

    await this.repositories
      .inTransaction(OrderItem, context, manager)
      .update({ id: In(itemIds), status: "PENDING" }, { status: "IN_PROGRESS" as const });
  }

  /** The order-item ids one sample is carrying. */
  private async linkedOrderItemIds(
    manager: EntityManager,
    context: TenantContext,
    sampleId: string,
  ): Promise<string[]> {
    const links = await this.repositories
      .inTransaction(SampleItem, context, manager)
      .find({ where: { sampleId } });

    return links.map((link) => link.orderItemId);
  }

  /**
   * Refuse to withdraw an ordered test whose specimen has already been
   * drawn (`OrderItem`'s own note: a package losing a test "must not make an
   * already-collected sample unexplainable").
   *
   * Called by `OrdersService` inside the transaction that holds the order's
   * row lock, so a sample cannot be collected in the window between this
   * check and the write it guards.
   *
   * Cancelling a line whose sample is still `PENDING` is fine — nothing has
   * been taken from the patient yet — and the sample is left in place rather
   * than deleted, off the collection list until a test needs it again
   * (`STILL_WANTED`).
   */
  async assertItemsNotDrawn(
    manager: EntityManager,
    context: TenantContext,
    orderItemIds: readonly string[],
  ): Promise<void> {
    if (orderItemIds.length === 0) return;

    const drawn = await this.repositories
      .inTransaction(SampleItem, context, manager)
      .createQueryBuilder("link")
      .innerJoinAndSelect("link.sample", "sample")
      .andWhere("link.orderItemId IN (:...orderItemIds)", { orderItemIds: [...orderItemIds] })
      .andWhere("sample.status IN (:...drawnStatuses)", {
        drawnStatuses: ["COLLECTED", "RECEIVED"],
      })
      .getOne();

    if (!drawn) return;

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message:
        `Sample ${drawn.sample.barcode} has already been collected for this test, ` +
        "so it can no longer be withdrawn from the order. Reject the sample instead.",
    });
  }

  private assertTransitionAllowed(from: SampleStatus, to: SampleStatus): void {
    if (ALLOWED_TRANSITIONS[from].includes(to)) return;

    throw new BadRequestException({
      code: ApiErrorCode.VALIDATION_FAILED,
      message: `A ${from.toLowerCase()} sample cannot be marked ${to.toLowerCase()}.`,
    });
  }
}
