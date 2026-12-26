import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { NarrativeTemplate } from "../master-data/entities/narrative-template.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { NarrativeResultVersion } from "./entities/narrative-result-version.entity.js";
import { NarrativeResult } from "./entities/narrative-result.entity.js";
import { AMENDABLE, ResultLifecycleService } from "./result-lifecycle.service.js";
import type { SheetContext } from "./result-lifecycle.service.js";
import { narrativeSheetView } from "./narrative.view.js";
import type { NarrativeSheet } from "./narrative.view.js";
import type {
  AmendNarrativeResultDto,
  ApplyNarrativeTemplateDto,
  SaveNarrativeResultDto,
} from "./dto/narrative.dto.js";
import { assertUnmoved, narrativeRevision } from "./stale-sheet.js";

/** The four sections, in the order a report prints them. */
type Section = "grossDescription" | "microscopy" | "impression" | "note";

/**
 * Narrative results — histopathology and cytology (docs/PHASES.md Phase
 * 11.4, docs/DATABASE.md §25.2, docs/API.md §17.2).
 *
 * ## Four sections of prose, and nothing else
 *
 * Gross description, microscopy, impression, note. The same four
 * `narrative_templates` carries, so a template drops in with no mapping
 * step — and stored as **plain text with explicit paragraph breaks**, never
 * a rich-text document. A released report has to render identically years
 * later, and an editor's markup is not a stable format to promise that
 * against: the editor is replaced, its serialisation changes, and a report
 * that rendered correctly in 2026 renders as angle brackets in 2031.
 *
 * ## The impression is the one required section
 *
 * It is the diagnosis. A submitted narrative without one says nothing a
 * clinician can act on, and a CHECK constraint refuses it at the database
 * as well. The other three are genuinely optional — a cytology report with
 * no gross description is ordinary.
 *
 * ## A template is copied, then forgotten
 *
 * Applying one fills the draft's four sections with its text. Nothing
 * records which template it was: a result pointing at a template row would
 * change wording whenever somebody edited the template, which is exactly
 * what §16.1 exists to prevent. After that the text is the pathologist's,
 * to edit freely.
 *
 * ## What it does not own
 *
 * The lifecycle — `ResultLifecycleService`, the same rules a culture and a
 * lipid profile move under.
 */
@Injectable()
export class NarrativeService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly lifecycle: ResultLifecycleService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * The entry screen for one narrative report.
   *
   * Carries the templates that suit this specimen — those written for the
   * sample type in hand, plus those written for any specimen. A pathologist
   * reaches for a template by what is on the slide, which is why §16.1 keys
   * them on the specimen type rather than on the test.
   */
  async sheet(context: TenantContext, orderItemId: string): Promise<NarrativeSheet> {
    const entry = await this.lifecycle.loadSheet(context, orderItemId, "NARRATIVE");

    const [result, templates] = await Promise.all([
      this.load(context, orderItemId),
      this.templatesFor(context, entry),
    ]);

    const blocked = this.lifecycle.blockedReason(entry);
    const versions =
      result === null
        ? []
        : await this.repositories
            .for(NarrativeResultVersion, context)
            .find({ where: { narrativeResultId: result.id }, order: { versionNumber: "DESC" } });

    return narrativeSheetView({
      entry,
      result,
      templates,
      versions,
      enterable: blocked === null,
      blockedReason: blocked,
      requiresVerification: this.lifecycle.verificationRequired,
    });
  }

  /** Save the report as a draft — freely editable until it is stated. */
  async save(
    context: TenantContext,
    orderItemId: string,
    dto: SaveNarrativeResultDto,
  ): Promise<NarrativeSheet> {
    await this.dataSource.transaction(async (manager) => {
      await this.lifecycle.lockSheet(manager, orderItemId);
      const entry = await this.lifecycle.loadSheet(context, orderItemId, "NARRATIVE", manager);
      this.lifecycle.assertEnterable(entry);

      const result = await this.upsert(manager, context, entry);
      this.assertDraft(result);
      assertUnmoved(dto.expectedRevision, narrativeRevision(result), narrativeRevision(dto));

      await this.repositories
        .inTransaction(NarrativeResult, context, manager)
        .update({ id: result.id }, this.sections(dto));
    });

    return this.sheet(context, orderItemId);
  }

  /**
   * Apply a template to the draft.
   *
   * **Copied, never referenced.** The four sections are overwritten with
   * the template's text, and where a template leaves a section empty the
   * draft's own text stands — applying a template that says nothing about
   * the gross description should not erase one somebody has already
   * written.
   */
  async applyTemplate(
    context: TenantContext,
    orderItemId: string,
    dto: ApplyNarrativeTemplateDto,
  ): Promise<NarrativeSheet> {
    await this.dataSource.transaction(async (manager) => {
      await this.lifecycle.lockSheet(manager, orderItemId);
      const entry = await this.lifecycle.loadSheet(context, orderItemId, "NARRATIVE", manager);
      this.lifecycle.assertEnterable(entry);

      const template = await this.repositories
        .inTransaction(NarrativeTemplate, context, manager)
        .findByIdOrFail(dto.narrativeTemplateId);

      if (template.status !== "ACTIVE") {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message: `${template.name} has been retired and can no longer be applied.`,
        });
      }

      const result = await this.upsert(manager, context, entry);
      this.assertDraft(result);

      await this.repositories.inTransaction(NarrativeResult, context, manager).update(
        { id: result.id },
        {
          grossDescription: template.grossDescription ?? result.grossDescription,
          microscopy: template.microscopy ?? result.microscopy,
          impression: template.impression ?? result.impression,
          note: template.note ?? result.note,
        },
      );
    });

    return this.sheet(context, orderItemId);
  }

  /** Submit the report for verification. */
  async submit(
    context: TenantContext,
    orderItemId: string,
    dto: SaveNarrativeResultDto,
  ): Promise<NarrativeSheet> {
    await this.dataSource.transaction(async (manager) => {
      await this.lifecycle.lockSheet(manager, orderItemId);
      const entry = await this.lifecycle.loadSheet(context, orderItemId, "NARRATIVE", manager);
      this.lifecycle.assertEnterable(entry);

      const results = this.repositories.inTransaction(NarrativeResult, context, manager);
      const result = await this.upsert(manager, context, entry);
      this.assertDraft(result);
      assertUnmoved(dto.expectedRevision, narrativeRevision(result), narrativeRevision(dto));

      const sections = this.sections(dto);
      const impression = sections.impression ?? null;

      if (impression === null || impression.trim() === "") {
        throw new BadRequestException({
          code: ApiErrorCode.VALIDATION_FAILED,
          message:
            "Write the impression before submitting this report. " +
            "It is the diagnosis, and a report without one says nothing a clinician can act on.",
        });
      }

      await results.update(
        { id: result.id },
        { ...sections, status: "SUBMITTED" as const, enteredBy: context.userId },
      );

      await this.lifecycle.recordStatement(manager, context, entry, [result.id]);
    });

    return this.sheet(context, orderItemId);
  }

  /**
   * Amend a verified report (docs/PHASES.md Phase 11.5).
   *
   * A new `narrative_result_versions` row carrying a reason, and the
   * previous one left exactly as it read. It lands in `SUBMITTED`: a
   * corrected diagnosis needs the same second pair of eyes as the original,
   * and `entered_by` becomes whoever amended so the different-person rule
   * applies to the correction.
   */
  async amend(
    context: TenantContext,
    orderItemId: string,
    dto: AmendNarrativeResultDto,
  ): Promise<NarrativeSheet> {
    await this.dataSource.transaction(async (manager) => {
      await this.lifecycle.lockSheet(manager, orderItemId);
      const entry = await this.lifecycle.loadSheet(context, orderItemId, "NARRATIVE", manager);
      this.lifecycle.assertAmendable(entry);

      const result = await this.load(context, orderItemId, manager);

      if (result === null || !AMENDABLE.includes(result.status)) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message:
            "This report has not been verified, so there is nothing to amend. " +
            "Save it as a draft and submit it in the usual way.",
        });
      }
      assertUnmoved(dto.expectedRevision, narrativeRevision(result), narrativeRevision(dto));

      const sections = this.sections(dto);
      const impression = sections.impression ?? null;

      if (impression === null || impression.trim() === "") {
        throw new BadRequestException({
          code: ApiErrorCode.VALIDATION_FAILED,
          message: "An amendment states a corrected report; it cannot withdraw the impression.",
        });
      }

      await this.repositories.inTransaction(NarrativeResult, context, manager).update(
        { id: result.id },
        {
          ...sections,
          status: "SUBMITTED" as const,
          enteredBy: context.userId,
          verifiedBy: null,
          verifiedAt: null,
        },
      );

      await this.lifecycle.recordStatement(manager, context, entry, [result.id], dto.reason);
    });

    return this.sheet(context, orderItemId);
  }

  /** The three lifecycle transitions, answered with this discipline's sheet. */
  async review(context: TenantContext, orderItemId: string): Promise<NarrativeSheet> {
    await this.lifecycle.review(context, orderItemId);
    return this.sheet(context, orderItemId);
  }

  async verify(context: TenantContext, orderItemId: string): Promise<NarrativeSheet> {
    await this.lifecycle.verify(context, orderItemId);
    return this.sheet(context, orderItemId);
  }

  async reject(
    context: TenantContext,
    orderItemId: string,
    reason: string,
  ): Promise<NarrativeSheet> {
    await this.lifecycle.reject(context, orderItemId, reason);
    return this.sheet(context, orderItemId);
  }

  // ------------------------------------------------------------- internals

  private async load(
    context: TenantContext,
    orderItemId: string,
    manager?: EntityManager,
  ): Promise<NarrativeResult | null> {
    return (
      manager
        ? this.repositories.inTransaction(NarrativeResult, context, manager)
        : this.repositories.for(NarrativeResult, context)
    ).findOne({ where: { orderItemId } });
  }

  /**
   * The report row for this ordered test, created on first use.
   *
   * Created here rather than when the order is placed, so an ordered biopsy
   * that nobody has looked at yet does not read as an empty report.
   */
  private async upsert(
    manager: EntityManager,
    context: TenantContext,
    entry: SheetContext,
  ): Promise<NarrativeResult> {
    const results = this.repositories.inTransaction(NarrativeResult, context, manager);
    const existing = await results.findOne({ where: { orderItemId: entry.orderItem.id } });

    if (existing) return existing;

    return results.save({
      // Branch from the order, specimen through `sample_items`.
      branchId: entry.order.branchId,
      orderItemId: entry.orderItem.id,
      sampleId: entry.sample?.id ?? null,
      status: "DRAFT" as const,
    });
  }

  private assertDraft(result: NarrativeResult): void {
    if (result.status === "DRAFT") return;

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message:
        "This report has already been submitted and can no longer be edited. " +
        "A verifier can send it back, or it can be amended once it has been verified.",
    });
  }

  /**
   * The four sections a request carries.
   *
   * An omitted section is written as null rather than left alone. A
   * narrative is one document: posting it without a microscopy section
   * means there is none, and merging would make deleting a paragraph
   * impossible.
   */
  private sections(dto: SaveNarrativeResultDto): Record<Section, string | null> {
    return {
      grossDescription: dto.grossDescription ?? null,
      microscopy: dto.microscopy ?? null,
      impression: dto.impression ?? null,
      note: dto.note ?? null,
    };
  }

  /**
   * Templates that suit the specimen in hand.
   *
   * Those written for this sample type, plus those written for any — §16.1
   * makes `sample_type_id` nullable for exactly that. Retired templates are
   * left out: they are still resolvable for anything that copied from them,
   * because copying is all that ever happened.
   */
  private async templatesFor(
    context: TenantContext,
    entry: SheetContext,
  ): Promise<NarrativeTemplate[]> {
    const sampleTypeId = entry.orderItem.test?.sampleTypeId ?? null;

    const templates = await this.repositories
      .for(NarrativeTemplate, context)
      .find({ where: { status: "ACTIVE" }, order: { name: "ASC" } });

    return templates.filter(
      (template) => template.sampleTypeId === null || template.sampleTypeId === sampleTypeId,
    );
  }
}
