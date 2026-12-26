import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { Antibiotic } from "../master-data/entities/antibiotic.entity.js";
import { Organism } from "../master-data/entities/organism.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { MicroIsolate } from "./entities/micro-isolate.entity.js";
import { MicroResultVersion } from "./entities/micro-result-version.entity.js";
import { MicroResult } from "./entities/micro-result.entity.js";
import { MicroSusceptibility } from "./entities/micro-susceptibility.entity.js";
import { AMENDABLE, ResultLifecycleService } from "./result-lifecycle.service.js";
import type { SheetContext } from "./result-lifecycle.service.js";
import { microSheetView } from "./micro.view.js";
import type { MicroSheet } from "./micro.view.js";
import type { AmendMicroResultDto, IsolateDto, SaveMicroResultDto } from "./dto/micro.dto.js";
import { assertUnmoved, cultureRevision } from "./stale-sheet.js";

/**
 * Microbiology results (docs/PHASES.md Phase 11.3, docs/DATABASE.md §25.1,
 * docs/API.md §17.1).
 *
 * ## What a culture is
 *
 * One statement per ordered test: whether anything grew, how much, and —
 * where something did — one row per isolated organism, each with a grid of
 * antibiotics it was tested against. A `test_parameters` row cannot express
 * that grid and the phase says not to try, so this is three tables rather
 * than a list of name-value pairs.
 *
 * ## Why the sheet is written whole
 *
 * Saving replaces the grid rather than patching it. A culture is one
 * finding, and a partial write would leave it saying something nobody
 * meant — an isolate dropped from the screen but still on the report, a
 * drug whose interpretation belongs to a previous reading. So `save`,
 * `submit` and `amend` all take the complete sheet, and removing an isolate
 * is posting the sheet without it.
 *
 * The grid is rebuilt inside the transaction that writes it, so a reader
 * never sees a culture with half its isolates.
 *
 * ## What it does not own
 *
 * The lifecycle. Verification, rejection and the rule that a culture is
 * never verified by whoever reported it are `ResultLifecycleService`'s, and
 * identical to the quantitative rules because they are the same rules.
 */
@Injectable()
export class MicrobiologyService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly lifecycle: ResultLifecycleService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * The entry screen for one culture.
   *
   * Reading is always allowed, even when entry is not — a technician needs
   * to see *why* a screen is closed to them, so `blockedReason` comes back
   * on the payload rather than as an error.
   *
   * The organism and antibiotic masters come back with it: the screen is a
   * grid of pickers, and fetching them separately would mean three requests
   * to draw one sheet.
   */
  async sheet(context: TenantContext, orderItemId: string): Promise<MicroSheet> {
    const entry = await this.lifecycle.loadSheet(context, orderItemId, "MICROBIOLOGY");

    const [result, organisms, antibiotics] = await Promise.all([
      this.load(context, orderItemId),
      this.repositories
        .for(Organism, context)
        .find({ where: { status: "ACTIVE" }, order: { name: "ASC" } }),
      this.repositories
        .for(Antibiotic, context)
        .find({ where: { status: "ACTIVE" }, order: { displayOrder: "ASC", name: "ASC" } }),
    ]);

    const blocked = this.lifecycle.blockedReason(entry);
    const versions =
      result === null
        ? []
        : await this.repositories
            .for(MicroResultVersion, context)
            .find({ where: { microResultId: result.id }, order: { versionNumber: "DESC" } });

    return microSheetView({
      entry,
      result,
      organisms,
      antibiotics,
      versions,
      enterable: blocked === null,
      blockedReason: blocked,
      requiresVerification: this.lifecycle.verificationRequired,
    });
  }

  /**
   * Save the culture as a draft.
   *
   * A draft is working state: it may say nothing at all, and it may be
   * changed as often as the bench likes. What it may not be is a finding
   * that has already been stated — a submitted culture is superseded by a
   * new version carrying a reason, never edited in place.
   */
  async save(
    context: TenantContext,
    orderItemId: string,
    dto: SaveMicroResultDto,
  ): Promise<MicroSheet> {
    await this.dataSource.transaction(async (manager) => {
      await this.lifecycle.lockSheet(manager, orderItemId);
      const entry = await this.lifecycle.loadSheet(context, orderItemId, "MICROBIOLOGY", manager);
      this.lifecycle.assertEnterable(entry);

      const result = await this.upsert(manager, context, entry);
      this.assertDraft(result);
      assertUnmoved(
        dto.expectedRevision,
        cultureRevision(await this.load(context, orderItemId, manager)),
        cultureRevision(dto),
      );

      await this.writeSheet(manager, context, result, dto, {
        status: "DRAFT",
        enteredBy: result.enteredBy,
      });
    });

    return this.sheet(context, orderItemId);
  }

  /**
   * Submit the culture for verification.
   *
   * One transaction, because a culture that is submitted but has no version
   * row is a record that contradicts itself. Nothing is computed here — a
   * culture has no formula, no reference range and no delta; what makes it
   * reportable is that a person read the plate.
   */
  async submit(
    context: TenantContext,
    orderItemId: string,
    dto: SaveMicroResultDto,
  ): Promise<MicroSheet> {
    await this.dataSource.transaction(async (manager) => {
      await this.lifecycle.lockSheet(manager, orderItemId);
      const entry = await this.lifecycle.loadSheet(context, orderItemId, "MICROBIOLOGY", manager);
      this.lifecycle.assertEnterable(entry);

      const result = await this.upsert(manager, context, entry);
      this.assertDraft(result);
      assertUnmoved(
        dto.expectedRevision,
        cultureRevision(await this.load(context, orderItemId, manager)),
        cultureRevision(dto),
      );

      await this.writeSheet(manager, context, result, dto, {
        status: "SUBMITTED",
        enteredBy: context.userId,
      });

      await this.lifecycle.recordStatement(manager, context, entry, [result.id]);
    });

    return this.sheet(context, orderItemId);
  }

  /**
   * Amend a verified culture (docs/PHASES.md Phase 11.5).
   *
   * **Never an update in place.** The corrected sheet becomes a new
   * `micro_result_versions` row carrying a reason, and the previous one is
   * left exactly as it read — including the grid it froze, which is what
   * makes "we reported the wrong organism" answerable afterwards.
   *
   * It lands in `SUBMITTED`, not back in `VERIFIED`: a corrected culture
   * needs the same second pair of eyes as the original. `entered_by`
   * becomes whoever amended, so the different-person rule re-applies to the
   * correction rather than to the first reading.
   */
  async amend(
    context: TenantContext,
    orderItemId: string,
    dto: AmendMicroResultDto,
  ): Promise<MicroSheet> {
    await this.dataSource.transaction(async (manager) => {
      await this.lifecycle.lockSheet(manager, orderItemId);
      const entry = await this.lifecycle.loadSheet(context, orderItemId, "MICROBIOLOGY", manager);
      this.lifecycle.assertAmendable(entry);

      const result = await this.load(context, orderItemId, manager);

      if (result === null || !AMENDABLE.includes(result.status)) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message:
            "This culture has not been verified, so there is nothing to amend. " +
            "Save it as a draft and submit it in the usual way.",
        });
      }
      assertUnmoved(dto.expectedRevision, cultureRevision(result), cultureRevision(dto));

      await this.writeSheet(manager, context, result, dto, {
        status: "SUBMITTED",
        enteredBy: context.userId,
        clearVerification: true,
      });

      await this.lifecycle.recordStatement(manager, context, entry, [result.id], dto.reason);
    });

    return this.sheet(context, orderItemId);
  }

  /** The three lifecycle transitions, answered with this discipline's sheet. */
  async review(context: TenantContext, orderItemId: string): Promise<MicroSheet> {
    await this.lifecycle.review(context, orderItemId);
    return this.sheet(context, orderItemId);
  }

  async verify(context: TenantContext, orderItemId: string): Promise<MicroSheet> {
    await this.lifecycle.verify(context, orderItemId);
    return this.sheet(context, orderItemId);
  }

  async reject(context: TenantContext, orderItemId: string, reason: string): Promise<MicroSheet> {
    await this.lifecycle.reject(context, orderItemId, reason);
    return this.sheet(context, orderItemId);
  }

  // ------------------------------------------------------------- internals

  private async load(
    context: TenantContext,
    orderItemId: string,
    manager?: EntityManager,
  ): Promise<MicroResult | null> {
    const results = manager
      ? this.repositories.inTransaction(MicroResult, context, manager)
      : this.repositories.for(MicroResult, context);

    return results.findOne({
      where: { orderItemId },
      relations: { isolates: { organism: true, susceptibilities: { antibiotic: true } } },
    });
  }

  /**
   * The culture row for this ordered test, created on first use.
   *
   * Created here rather than when the order is placed, because a row that
   * exists before anybody has looked at a plate would make every ordered
   * culture read as "reported, nothing found".
   */
  private async upsert(
    manager: EntityManager,
    context: TenantContext,
    entry: SheetContext,
  ): Promise<MicroResult> {
    const results = this.repositories.inTransaction(MicroResult, context, manager);
    const existing = await results.findOne({ where: { orderItemId: entry.orderItem.id } });

    if (existing) return existing;

    return results.save({
      // Branch from the order, specimen through `sample_items`. Neither is
      // ever accepted from a client.
      branchId: entry.order.branchId,
      orderItemId: entry.orderItem.id,
      sampleId: entry.sample?.id ?? null,
      status: "DRAFT" as const,
    });
  }

  private assertDraft(result: MicroResult): void {
    if (result.status === "DRAFT") return;

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message:
        "This culture has already been submitted and can no longer be edited. " +
        "A verifier can send it back, or it can be amended once it has been verified.",
    });
  }

  /**
   * Write the header and rebuild the grid, in one transaction.
   *
   * The isolates are replaced rather than merged. Merging would need a
   * client-supplied identity for every isolate and every cell, and the
   * first thing a bench does on re-reading a plate is decide there were two
   * organisms rather than three — a shape no patch expresses honestly.
   *
   * `ON DELETE CASCADE` from isolate to susceptibility means dropping an
   * isolate takes its panel with it, so the grid can never keep cells whose
   * row is gone.
   */
  private async writeSheet(
    manager: EntityManager,
    context: TenantContext,
    result: MicroResult,
    dto: SaveMicroResultDto,
    fields: {
      status: MicroResult["status"];
      enteredBy: string | null;
      clearVerification?: boolean;
    },
  ): Promise<void> {
    const results = this.repositories.inTransaction(MicroResult, context, manager);
    const isolates = dto.isolates ?? [];

    await this.assertReferencesExist(manager, context, isolates);

    // "One row per isolated organism": the same organism twice is a keying
    // slip, and the database refuses it — but a clear message beats a
    // constraint name for somebody holding a plate.
    const organismIds = isolates.map((isolate) => isolate.organismId);
    if (new Set(organismIds).size !== organismIds.length) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: "The same organism is listed twice. A culture reports one row per isolate.",
      });
    }

    const cultureResult = dto.cultureResult ?? null;

    // Checked before the status is written rather than after. The database
    // refuses a stated culture with no reading too — but a CHECK constraint
    // answers with a constraint name and a 500, and the person reading the
    // answer is at a bench.
    if (fields.status !== "DRAFT" && cultureResult === null) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          "Say whether anything grew before submitting this culture. " +
          "A report that does not answer that says nothing a clinician can act on.",
      });
    }

    if (cultureResult === "NO_GROWTH" && isolates.length > 0) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          "A culture reported as no growth cannot also name isolates. " +
          "Record it as growth, or remove them.",
      });
    }

    if (cultureResult === "GROWTH" && isolates.length === 0) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          "A culture reported as growth has to name what grew. " +
          "Add the isolate, or record it as mixed growth if nothing could be isolated.",
      });
    }

    await results.update(
      { id: result.id },
      {
        cultureResult,
        colonyCount: dto.colonyCount ?? null,
        note: dto.note ?? null,
        status: fields.status,
        enteredBy: fields.enteredBy,
        ...(fields.clearVerification ? { verifiedBy: null, verifiedAt: null } : {}),
      },
    );

    // Rebuilt whole. The cascade takes each isolate's panel with it.
    await this.repositories
      .inTransaction(MicroIsolate, context, manager)
      .delete({ microResultId: result.id });

    for (const [index, isolate] of isolates.entries()) {
      const row = await this.repositories.inTransaction(MicroIsolate, context, manager).save({
        microResultId: result.id,
        organismId: isolate.organismId,
        colonyCount: isolate.colonyCount ?? null,
        note: isolate.note ?? null,
        displayOrder: isolate.displayOrder ?? index,
      });

      for (const cell of isolate.susceptibilities ?? []) {
        await this.repositories.inTransaction(MicroSusceptibility, context, manager).save({
          microIsolateId: row.id,
          antibioticId: cell.antibioticId,
          interpretation: cell.interpretation,
          mic: cell.mic ?? null,
        });
      }
    }
  }

  /**
   * Refuse an organism or antibiotic this laboratory does not have.
   *
   * The composite foreign keys already stop another tenant's master data
   * reaching a culture, but they answer with a constraint name — and the
   * person reading the answer is at a bench. Checking first turns it into a
   * sentence, which is the same reason `assertOwns` exists.
   */
  private async assertReferencesExist(
    manager: EntityManager,
    context: TenantContext,
    isolates: readonly IsolateDto[],
  ): Promise<void> {
    const organismIds = [...new Set(isolates.map((isolate) => isolate.organismId))];
    const antibioticIds = [
      ...new Set(
        isolates.flatMap((isolate) =>
          (isolate.susceptibilities ?? []).map((cell) => cell.antibioticId),
        ),
      ),
    ];

    if (organismIds.length > 0) {
      const found = await this.repositories
        .inTransaction(Organism, context, manager)
        .count({ where: { id: In(organismIds) } });

      if (found !== organismIds.length) {
        throw new BadRequestException({
          code: ApiErrorCode.VALIDATION_FAILED,
          message: "An organism on this culture is not in this laboratory's organism master.",
        });
      }
    }

    if (antibioticIds.length > 0) {
      const found = await this.repositories
        .inTransaction(Antibiotic, context, manager)
        .count({ where: { id: In(antibioticIds) } });

      if (found !== antibioticIds.length) {
        throw new BadRequestException({
          code: ApiErrorCode.VALIDATION_FAILED,
          message: "An antibiotic on this culture is not in this laboratory's antibiotic master.",
        });
      }
    }
  }
}
