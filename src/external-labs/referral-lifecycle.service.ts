import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import type { ReferralEventType, ReferralStatus } from "../database/entities/status.js";
import { Sample } from "../samples/entities/sample.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { ExternalReferralEvent } from "./entities/external-referral-event.entity.js";
import { ExternalReferral } from "./entities/external-referral.entity.js";

/**
 * Which statuses a referral may move to from the one it holds.
 *
 * Read it as the specimen's journey out of the building and the paper's
 * journey back in. Three things in it are deliberate:
 *
 * - **`COMPLETED`, `REJECTED` and `CANCELLED` are terminal.** A referral the
 *   external laboratory refused is not revived; a fresh referral replaces
 *   it, exactly as a rejected sample is replaced rather than re-collected
 *   into. The partial unique index allows that precisely because those two
 *   statuses are excluded from it.
 * - **`CANCELLED` is reachable from everything before dispatch and from
 *   nothing after.** Once a tube has physically left the building, "never
 *   mind" is not a thing this system can make true; what happened instead is
 *   that the external laboratory was told to stop, which is a `FOLLOW_UP`
 *   note and then a rejection or a result.
 * - **`PROCESSING` is reachable from `ACKNOWLEDGED` and from `DISPATCHED`.**
 *   Plenty of laboratories never acknowledge anything and simply report;
 *   requiring the middle step would leave every referral to such a
 *   laboratory stuck one state short of the truth.
 */
const ALLOWED_TRANSITIONS: Record<ReferralStatus, readonly ReferralStatus[]> = {
  DRAFT: ["AWAITING_DISPATCH", "CANCELLED"],
  AWAITING_DISPATCH: ["DISPATCHED", "CANCELLED"],
  DISPATCHED: ["ACKNOWLEDGED", "PROCESSING", "RESULT_RECEIVED", "REJECTED"],
  ACKNOWLEDGED: ["PROCESSING", "RESULT_RECEIVED", "REJECTED"],
  PROCESSING: ["RESULT_RECEIVED", "REJECTED"],
  RESULT_RECEIVED: ["COMPLETED"],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
};

/**
 * Still somebody's job — what the referral worklist opens on.
 *
 * `RESULT_RECEIVED` is on the list because the work is not finished when the
 * paper arrives: somebody still has to key the values in and somebody else
 * still has to verify them. `DRAFT` is on it because a referral nobody
 * committed is a tube nobody sent.
 */
export const OUTSTANDING_REFERRALS: readonly ReferralStatus[] = [
  "DRAFT",
  "AWAITING_DISPATCH",
  "DISPATCHED",
  "ACKNOWLEDGED",
  "PROCESSING",
  "RESULT_RECEIVED",
];

/**
 * The statuses an overdue referral can be in.
 *
 * Narrower than `OUTSTANDING_REFERRALS`: a `DRAFT` has not been promised to
 * anybody, and a `RESULT_RECEIVED` referral arrived — late or not, the
 * external laboratory has done its part, and leaving it on an overdue list
 * would point the chasing at the wrong people.
 */
export const CHASEABLE_REFERRALS: readonly ReferralStatus[] = [
  "AWAITING_DISPATCH",
  "DISPATCHED",
  "ACKNOWLEDGED",
  "PROCESSING",
];

/**
 * The lifecycle every referral moves through
 * (docs/PHASES.md Phase 19).
 *
 * ## Why this is its own service
 *
 * The same reason `ResultLifecycleService` is: every rule about how a
 * referral *moves* lives in one place, and the services that own what a
 * referral *means* — raising one, consigning one, recording what came back,
 * reconciling the bill — call into it. Four services writing their own
 * `UPDATE ... SET status` is how a dispatch screen comes to disagree with a
 * cancellation about what was allowed.
 *
 * ## It says nothing about results
 *
 * There is no `VERIFIED` here and no `UNDER_VERIFICATION`. Those are
 * `RESULT_STATUSES`, owned by `ResultLifecycleService`, and a copy of them
 * on the referral would be a second answer to "is this finding signed" —
 * with the report reading one and the referral screen showing the other.
 * `COMPLETED` is set *from* that service's answer, read through
 * `order_item_results`, and never asserted here.
 */
@Injectable()
export class ReferralLifecycleService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Move a referral along its lifecycle, recording that it happened.
   *
   * The status write and the event append are one transaction: a referral
   * that says it was dispatched but has no dispatch event would make its own
   * history a lie — the same reason `SamplesService.transition` does both at
   * once.
   *
   * The write is conditional on the status the caller was shown — `WHERE id
   * = ... AND status = ...` — so two people acting on one referral cannot
   * both succeed. The loser gets the same refusal as somebody who attempted
   * an illegal transition, which is what actually happened.
   *
   * `manager` is accepted so a caller already inside a transaction — the
   * dispatch service, writing a consignment and moving every referral in it
   * — joins that transaction rather than opening a second one that could
   * commit independently of it.
   */
  async transition(
    context: TenantContext,
    referral: ExternalReferral,
    to: ReferralStatus,
    event: {
      eventType?: ReferralEventType;
      id?: string;
      eventTime?: Date;
      notes?: string | null;
    } = {},
    stamps: Partial<ExternalReferral> = {},
    manager?: EntityManager,
  ): Promise<void> {
    this.assertTransitionAllowed(referral.status, to);

    const run = async (tx: EntityManager): Promise<void> => {
      const referrals = this.repositories.inTransaction(ExternalReferral, context, tx);

      const result = await referrals.update(
        { id: referral.id, status: referral.status },
        { ...stamps, status: to, version: referral.version + 1 },
      );

      if (result.affected === 0) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message:
            "This referral has been changed by someone else since you loaded it. " +
            "Reload it and try again.",
        });
      }

      await this.appendEvent(tx, context, referral.id, event.eventType ?? ARRIVAL_EVENT[to], {
        id: event.id,
        eventTime: event.eventTime,
        notes: event.notes ?? null,
      });
    };

    try {
      if (manager) await run(manager);
      else await this.dataSource.transaction(run);
    } catch (error) {
      if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) throw error;

      // Only reachable when the client minted the event id. A replay is not
      // an error the caller can act on beyond knowing it already landed.
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "That event has already been recorded against this referral.",
      });
    }
  }

  /**
   * Append one row to a referral's history without moving it.
   *
   * What `FOLLOW_UP`, `DELAY_NOTED` and `COST_UPDATED` are for: somebody
   * telephoned, the laboratory explained the delay, the invoice came in for
   * a different figure. None changes where the referral is, and all three
   * are what the person chasing it needs to read.
   */
  async note(
    context: TenantContext,
    referralId: string,
    eventType: ReferralEventType,
    fields: { id?: string; eventTime?: Date; notes?: string | null },
  ): Promise<void> {
    try {
      await this.dataSource.transaction(async (manager) => {
        await this.appendEvent(manager, context, referralId, eventType, fields);
      });
    } catch (error) {
      if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) throw error;

      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "That event has already been recorded against this referral.",
      });
    }
  }

  /**
   * Append one row to a referral's history.
   *
   * `insert`, never `save`: the id may have been minted by the client, and
   * `save()` given a primary key finds and updates whatever row already
   * holds it, **unscoped by tenant** (see `TenantScopedRepository.insert`).
   */
  async appendEvent(
    manager: EntityManager,
    context: TenantContext,
    referralId: string,
    eventType: ReferralEventType,
    fields: { id?: string; eventTime?: Date; notes?: string | null } = {},
  ): Promise<void> {
    await this.repositories.inTransaction(ExternalReferralEvent, context, manager).insert({
      ...(fields.id ? { id: fields.id } : {}),
      referralId,
      eventType,
      eventTime: fields.eventTime ?? new Date(),
      performedBy: context.userId,
      notes: fields.notes ?? null,
    });
  }

  /**
   * The specimen this ordered test may be sent on, or a refusal saying why
   * there is none.
   *
   * ## It has to be a specimen the laboratory holds
   *
   * `samples.status = 'RECEIVED'`, and nothing weaker. A tube still in the
   * collection room cannot be put in a courier bag, and a rejected one must
   * not be — but the reason this is a *hard* requirement rather than a
   * sensible default runs further than the loading bay:
   *
   * `ResultLifecycleService.assertVerifiable` refuses to sign a finding
   * unless some specimen for the line has reached the laboratory, because
   * results were once verified for patients from whom nothing had been
   * taken. An outsourced result is signed by the same guard. So requiring
   * reception **here**, before anything leaves, is what makes the external
   * result signable later without touching that guard at all — the tube was
   * received, `samples.received_at` is set, and a rejection by the external
   * laboratory afterwards does not clear it.
   *
   * ## It is reached through `sample_items`
   *
   * Never by matching `tests.sample_type_id`, which is ambiguous the moment
   * a rejected specimen has a replacement — the same reason every result
   * resolves its specimen this way. The most recently received one wins,
   * which is the same specimen the worklist shows for the line.
   */
  async resolveSpecimen(
    context: TenantContext,
    orderItemId: string,
    manager?: EntityManager,
  ): Promise<Sample> {
    const samples = manager
      ? this.repositories.inTransaction(Sample, context, manager)
      : this.repositories.for(Sample, context);

    const received = await samples
      .createQueryBuilder("sample")
      .innerJoin(
        "sample_items",
        "link",
        `"link"."sample_id" = "sample"."id"` +
          ` AND "link"."tenant_id" = "sample"."tenant_id"` +
          ` AND "link"."order_item_id" = :orderItemId`,
        { orderItemId },
      )
      .andWhere("sample.status = 'RECEIVED'")
      .orderBy("sample.receivedAt", "DESC")
      .addOrderBy("sample.barcode", "DESC")
      .getOne();

    if (received) return received;

    // Say which of the three situations it is, because the next action
    // differs in each: wait, chase the collection room, or redraw.
    const any = await samples
      .createQueryBuilder("sample")
      .innerJoin(
        "sample_items",
        "link",
        `"link"."sample_id" = "sample"."id"` +
          ` AND "link"."tenant_id" = "sample"."tenant_id"` +
          ` AND "link"."order_item_id" = :orderItemId`,
        { orderItemId },
      )
      .orderBy("sample.createdAt", "DESC")
      .getMany();

    if (any.length === 0) {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          "No specimen has been planned for this test, so there is nothing to send. " +
          "Set a specimen type on the test under Master data → Tests, then have the " +
          "specimen drawn and received.",
      });
    }

    if (any.every((sample) => sample.status === "REJECTED")) {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          "Every specimen for this test has been rejected. A replacement has to be drawn " +
          "and received before it can be sent out.",
      });
    }

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message:
        "The specimen for this test has not reached the laboratory yet. It can be sent out " +
        "once it has been received — a laboratory cannot dispatch what it does not hold.",
    });
  }

  private assertTransitionAllowed(from: ReferralStatus, to: ReferralStatus): void {
    if (ALLOWED_TRANSITIONS[from].includes(to)) return;

    throw new BadRequestException({
      code: ApiErrorCode.VALIDATION_FAILED,
      message:
        `A referral that is ${phrase(from)} cannot be marked ${phrase(to)}.` +
        (ALLOWED_TRANSITIONS[from].length === 0
          ? " That is a final state."
          : ` It can only become: ${ALLOWED_TRANSITIONS[from].map(phrase).join(", ")}.`),
    });
  }
}

/**
 * The event that records arriving at a status.
 *
 * A total lookup rather than a parameter every caller has to remember:
 * `REFERRAL_EVENT_TYPES` mirrors `REFERRAL_STATUSES` for the same reason
 * `SAMPLE_EVENT_TYPES` mirrors `SAMPLE_STATUSES` — the event log is the
 * audit of how a referral reached the status it holds, so every status
 * change has a name there.
 *
 * Two entries are not a transition's own event, and both map to `CREATED`:
 *
 * - **`AWAITING_DISPATCH`.** Committing a draft is the referral being
 *   raised in earnest rather than something happening to it, and `CREATED`
 *   is already that row.
 * - **`DRAFT`.** Nothing in `ALLOWED_TRANSITIONS` targets it — a referral
 *   begins there and never returns — so this entry is unreachable. It is
 *   present because the map is typed total: an incomplete one would compile
 *   only by being indexed unsafely, and the next status added to the set
 *   would then silently have no event rather than failing to build.
 */
const ARRIVAL_EVENT: Record<ReferralStatus, ReferralEventType> = {
  DRAFT: "CREATED",
  AWAITING_DISPATCH: "CREATED",
  DISPATCHED: "DISPATCHED",
  ACKNOWLEDGED: "ACKNOWLEDGED",
  PROCESSING: "PROCESSING",
  RESULT_RECEIVED: "RESULT_RECEIVED",
  COMPLETED: "COMPLETED",
  REJECTED: "REJECTED",
  CANCELLED: "CANCELLED",
};

/** A status as a sentence reads it. */
function phrase(status: ReferralStatus): string {
  return status.toLowerCase().replace(/_/g, " ");
}
