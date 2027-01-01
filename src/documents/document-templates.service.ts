import { BadRequestException, Injectable } from "@nestjs/common";
import { DataSource, IsNull } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { FilesService } from "../files/files.service.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { Branch } from "../branch/entities/branch.entity.js";
import { BrandingService, THEME_PALETTES } from "./branding.service.js";
import type {
  ChromeBody,
  ChromePage,
  ChromePalette,
  SnapshotFooter,
  SnapshotHeader,
} from "./document-chrome.js";
import type { TemplateSnapshot } from "./document-chrome.js";
import type {
  DesignHeaderMode,
  DocumentFont,
  DocumentTheme,
  DocumentType,
  PageSize,
} from "./document-types.js";
import { DocumentTemplateVersion } from "./entities/document-template-version.entity.js";
import { FONT_STACKS, TEXT_SIZE_PX } from "./document-types.js";
import type { ContactGlyph } from "./curve-theme.js";
import { DocumentTemplate } from "./entities/document-template.entity.js";
import type { UpdateDocumentTemplateDto } from "./dto/document-template.dto.js";

/**
 * What the editor needs to resolve a draft locally.
 *
 * The **branch side** of the precedence — the values that beat the
 * laboratory's and that this screen cannot edit — plus what an unset
 * colour falls back to per theme. Both are constants for the session,
 * which is the whole reason the editor need not ask again per keystroke.
 */
export interface DraftResolution {
  branch: {
    legalName: string | null;
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    accreditationNumber: string | null;
    footerText: string | null;
  };
  fallback: Record<DocumentTheme, ChromePalette>;
  /** What each typeface choice is drawn in. */
  fontStacks: Record<DocumentFont, string>;
}

/**
 * Artwork the laboratory has and its saved template is not printing.
 *
 * The editor needs it to draw a logo or a header being switched back on.
 * What **is** printing is already in the chrome, and is not sent twice.
 */
export interface SpareArtwork {
  logo: string | null;
  secondaryLogo: string | null;
  letterhead: string | null;
  header: string | null;
  footer: string | null;
  page: string | null;
}

/** Which band an upload is for. */
export type ImageSlot = "HEADER" | "FOOTER" | "PAGE";

/**
 * What a new template starts as, per document type.
 *
 * Chosen so that **creating one changes nothing**: a laboratory that has
 * never opened this screen gets a template whose rendering is byte-for-byte
 * what the document printed before templates existed. A report is A4 with a
 * typeset head; a bill is A5, which is what a counter printer is loaded
 * with (`bill-html.service.ts`); a receipt follows the bill.
 *
 * Every one of the five footer claim lines is absent, deliberately and
 * permanently. Shipping a default "NABL accredited" line would have this
 * software asserting a certification on behalf of a laboratory that may not
 * hold one.
 */
const DEFAULTS: Record<DocumentType, { name: string; pageSize: PageSize; margins: number }> = {
  REPORT: { name: "Pathology report", pageSize: "A4", margins: 12 },
  INVOICE: { name: "Invoice / Bill", pageSize: "A5", margins: 8 },
  RECEIPT: { name: "Payment receipt", pageSize: "A5", margins: 8 },
};

/** A template as the API carries it. Numerics become numbers — see §AD.4. */
export interface DocumentTemplateView extends Omit<
  DocumentTemplate,
  | "marginTopMm"
  | "marginRightMm"
  | "marginBottomMm"
  | "marginLeftMm"
  | "letterheadTopMm"
  | "letterheadBottomMm"
  | "headerHeightMm"
  | "footerHeightMm"
  | "signatureHeightMm"
  | "textSizePx"
> {
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  letterheadTopMm: number;
  letterheadBottomMm: number;
  headerHeightMm: number;
  footerHeightMm: number;
  signatureHeightMm: number;
  textSizePx: number;
  /** True when this row is a branch's override rather than the default. */
  isOverride: boolean;
  /** The version in force. Null only before the first has been written. */
  currentVersionNumber: number | null;
}

/**
 * Document templates (docs/UI_IMPLEMENTATION_PLAN.md §AD, docs/API.md §22).
 *
 * ## Resolution has one answer
 *
 * `resolve` asks for the branch's override and falls back to the tenant
 * default, and the two partial unique indexes mean neither query can return
 * two rows. Nothing else in this system decides which template applies —
 * a second resolver would be a document that looked different depending on
 * which code path printed it.
 *
 * An **`INACTIVE` override is skipped** and the default applies, which is
 * how a branch stops overriding without losing what it configured. An
 * inactive default is still used: there is nothing beneath it, and a
 * document with no template is not something this system can print.
 *
 * ## Every write makes a version
 *
 * `update`, `reset`, `setImage` and `clearImage` each write a
 * `document_template_versions` row inside the transaction that changed the
 * template. An invoice or a payment stamps a version saying what its own branch
 * printed when it was raised (`currentVersionId`), so editing a template changes
 * what new documents look like and never what an issued one looked like.
 *
 * That is also why **a replaced header or footer image is never deleted**: a
 * snapshot written months ago names the file id, and removing the bytes would
 * leave a reissued bill unable to draw the artwork it was issued with.
 */
@Injectable()
export class DocumentTemplatesService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly branding: BrandingService,
    private readonly files: FilesService,
    private readonly dataSource: DataSource,
  ) {}

  /** Every document type, for the scope the caller named. */
  async list(context: TenantContext, branchId: string | null): Promise<DocumentTemplateView[]> {
    const types: DocumentType[] = ["REPORT", "INVOICE", "RECEIPT"];
    return Promise.all(types.map((type) => this.find(context, type, branchId)));
  }

  /**
   * One template, created at its defaults if this scope has none.
   *
   * Creating on read rather than on a tenant being provisioned: templates
   * arrived after the tenants that need them, and a lazily created row with
   * documented defaults is one code path where a backfill migration plus a
   * provisioning hook would be two.
   */
  async find(
    context: TenantContext,
    documentType: DocumentType,
    branchId: string | null,
  ): Promise<DocumentTemplateView> {
    if (branchId !== null) this.repositories.assertBranchAuthorized(context, branchId);

    const existing = await this.row(context, documentType, branchId);

    // A **retired** override is not this branch's template: `resolve` skips
    // it and the default applies, so a read that returned it would show an
    // administrator settings no document is printed under. The two have to
    // agree about what applies here, which is the whole point of there
    // being one resolver.
    if (existing !== null && !(branchId !== null && existing.status === "INACTIVE")) {
      return this.view(context, existing);
    }

    // A branch override is never created implicitly: a branch with no
    // override inherits, and conjuring one would turn a read into a
    // decision to stop inheriting.
    if (branchId !== null) {
      const fallback = await this.ensureDefault(context, documentType);
      return { ...(await this.view(context, fallback)), isOverride: false };
    }

    return this.view(context, await this.ensureDefault(context, documentType));
  }

  /**
   * Begin overriding the default at this branch.
   *
   * The override starts as a copy of the default rather than at the
   * built-in settings, because an administrator who clicks "customise for
   * this branch" means "start from what we print now".
   */
  async createOverride(
    context: TenantContext,
    documentType: DocumentType,
    branchId: string,
    userId: string | null,
  ): Promise<DocumentTemplateView> {
    this.repositories.assertBranchAuthorized(context, branchId);

    const existing = await this.row(context, documentType, branchId);
    if (existing?.status === "ACTIVE") return this.view(context, existing);

    const base = await this.ensureDefault(context, documentType);
    const { id, createdAt, updatedAt, version, ...copied } = base;
    void id;
    void createdAt;
    void updatedAt;
    void version;

    if (existing !== null) {
      // A branch that overrode before, reset, and is now overriding again.
      // The row is reused rather than re-created: it cannot be deleted
      // (`document_template_versions` holds a RESTRICT key onto it), and
      // reviving it keeps every version this branch has ever had in one
      // numbered sequence. Its settings are the default's, like any other
      // new override: what it said before the reset is what was reset.
      return this.dataSource.transaction(async (manager) => {
        const templates = this.repositories.inTransaction(DocumentTemplate, context, manager);
        await templates.update(
          { id: existing.id },
          { ...copied, branchId, status: "ACTIVE" as const },
        );

        const revived = await templates.findByIdOrFail(existing.id);
        await this.writeVersion(context, manager, revived, userId);
        return this.view(context, revived, manager);
      });
    }

    return this.dataSource.transaction(async (manager) => {
      const templates = this.repositories.inTransaction(DocumentTemplate, context, manager);
      const created = await templates.save({ ...copied, branchId });
      await this.writeVersion(context, manager, created, userId);
      return this.view(context, created, manager);
    });
  }

  async update(
    context: TenantContext,
    documentType: DocumentType,
    branchId: string | null,
    dto: UpdateDocumentTemplateDto,
    userId: string | null,
  ): Promise<DocumentTemplateView> {
    const template = await this.editable(context, documentType, branchId);
    const changes = this.changesFrom(dto);

    // The CHECK would refuse this, and a constraint violation is a 500 that
    // tells an administrator nothing about which control to use.
    const headerMode = changes.headerMode ?? template.headerMode;
    const footerMode = changes.footerMode ?? template.footerMode;
    if (headerMode === "UPLOAD" && template.headerFileId === null) {
      throw this.needsImage("header");
    }
    if (headerMode === "FULL_PAGE" && template.pageImageFileId === null) {
      throw this.needsImage("full-page letterhead");
    }
    if (footerMode === "UPLOAD" && template.footerFileId === null) {
      throw this.needsImage("footer");
    }

    // A caller that only names the letterhead still gets its design back later.
    if (headerMode === "FULL_PAGE") changes.designHeaderMode ??= designUnder(template);

    return this.dataSource.transaction(async (manager) => {
      const templates = this.repositories.inTransaction(DocumentTemplate, context, manager);

      if (Object.keys(changes).length > 0) {
        await templates.update({ id: template.id }, changes);
      }

      const saved = await templates.findByIdOrFail(template.id);
      await this.writeVersion(context, manager, saved, userId);
      return this.view(context, saved, manager);
    });
  }

  /**
   * Put a template back to its built-in settings.
   *
   * A **branch override is deleted**, which restores inheritance — that is
   * what "reset" means for a row whose whole purpose is to differ. The
   * **tenant default is rewritten** to the built-in values, because
   * deleting it would leave nothing to inherit from.
   *
   * Either way a version is written first, so a reset is itself
   * reproducible and an invoice stamped before it still renders as it did.
   */
  async reset(
    context: TenantContext,
    documentType: DocumentType,
    branchId: string | null,
    userId: string | null,
  ): Promise<DocumentTemplateView> {
    const template = await this.editable(context, documentType, branchId);

    if (branchId !== null) {
      await this.dataSource.transaction(async (manager) => {
        const templates = this.repositories.inTransaction(DocumentTemplate, context, manager);
        // `ON DELETE RESTRICT` from `document_template_versions` means a
        // template that has ever been saved cannot be deleted. Retiring it
        // is the same outcome — `resolve` skips an inactive override — and
        // keeps every stamped version resolvable, which deleting would not.
        await templates.update({ id: template.id }, { status: "INACTIVE" as const });
      });

      return this.find(context, documentType, branchId);
    }

    return this.dataSource.transaction(async (manager) => {
      const templates = this.repositories.inTransaction(DocumentTemplate, context, manager);
      await templates.update({ id: template.id }, this.builtIn(documentType));

      const saved = await templates.findByIdOrFail(template.id);
      await this.writeVersion(context, manager, saved, userId);
      return this.view(context, saved, manager);
    });
  }

  /**
   * Upload the artwork for a band, and switch that band to `UPLOAD`.
   *
   * One call rather than upload-then-set: a stored image the template does
   * not use is a file an administrator has to go and activate, and the only
   * reason to upload one is to print it.
   */
  async setImage(
    context: TenantContext,
    documentType: DocumentType,
    branchId: string | null,
    slot: ImageSlot,
    upload: { mimeType: string; bytes: Buffer },
    userId: string | null,
  ): Promise<DocumentTemplateView> {
    const template = await this.editable(context, documentType, branchId);

    // Only the page has a shape it must match; a band takes any readable
    // image and is fitted into the millimetres it was given.
    if (slot === "PAGE") this.files.assertPageShape(upload.mimeType, upload.bytes);
    else this.files.assertImageBytes(upload.mimeType, upload.bytes);

    const stored = await this.files.store(context, {
      entityType:
        slot === "PAGE"
          ? "DOCUMENT_PAGE"
          : slot === "HEADER"
            ? "DOCUMENT_HEADER"
            : "DOCUMENT_FOOTER",
      entityId: template.id,
      mimeType: upload.mimeType,
      bytes: upload.bytes,
    });

    return this.dataSource.transaction(async (manager) => {
      const templates = this.repositories.inTransaction(DocumentTemplate, context, manager);

      // The previous file is deliberately **not** removed. A snapshot may
      // name it, and a reissued bill has to be able to draw the artwork it
      // was issued with.
      await templates.update(
        { id: template.id },
        slot === "PAGE"
          ? {
              pageImageFileId: stored.id,
              headerMode: "FULL_PAGE" as const,
              designHeaderMode: designUnder(template),
            }
          : slot === "HEADER"
            ? { headerFileId: stored.id, headerMode: "UPLOAD" as const }
            : { footerFileId: stored.id, footerMode: "UPLOAD" as const },
      );

      const saved = await templates.findByIdOrFail(template.id);
      await this.writeVersion(context, manager, saved, userId);
      return this.view(context, saved, manager);
    });
  }

  /** Stop printing the uploaded artwork, and fall back to a built band. */
  async clearImage(
    context: TenantContext,
    documentType: DocumentType,
    branchId: string | null,
    slot: ImageSlot,
    userId: string | null,
  ): Promise<DocumentTemplateView> {
    const template = await this.editable(context, documentType, branchId);

    return this.dataSource.transaction(async (manager) => {
      const templates = this.repositories.inTransaction(DocumentTemplate, context, manager);

      // The mode moves with the file. Leaving `UPLOAD` behind with no image
      // is the state `ck_document_templates_header_upload_has_file` exists
      // to refuse, and it would reserve a band and paint nothing.
      await templates.update(
        { id: template.id },
        slot === "PAGE"
          ? { pageImageFileId: null, headerMode: designUnder(template) }
          : slot === "HEADER"
            ? { headerFileId: null, headerMode: "BUILT" as const }
            : { footerFileId: null, footerMode: "BUILT" as const },
      );

      const saved = await templates.findByIdOrFail(template.id);
      await this.writeVersion(context, manager, saved, userId);
      return this.view(context, saved, manager);
    });
  }

  // ----------------------------------------------------------- resolution

  /**
   * The template a document printed at this branch uses.
   *
   * The branch's active override, or the tenant default. The one place this
   * is decided.
   */
  async resolve(
    context: TenantContext,
    branchId: string,
    documentType: DocumentType,
  ): Promise<DocumentTemplate> {
    const override = await this.repositories.for(DocumentTemplate, context).findOne({
      where: { branchId, documentType, status: "ACTIVE" },
    });

    return override ?? (await this.ensureDefault(context, documentType));
  }

  /**
   * The version an issued document should be stamped with: one that says what a
   * document printed at this branch says **now**, written if there is none.
   *
   * Never simply the latest. Branches with no design of their own share one
   * template, and each resolves it to its own letterhead and address; and a new
   * logo or address changes what is printed without anybody saving the template.
   * The latest version would put one branch's letterhead on another's bill, or an
   * address the laboratory has left.
   *
   * Called by `BillingService` before the transaction that raises an invoice or
   * records a payment. Two calls racing may write the same thing twice, which
   * changes nothing about either document.
   */
  async currentVersionId(
    context: TenantContext,
    branchId: string,
    documentType: DocumentType,
  ): Promise<string> {
    const template = await this.resolve(context, branchId, documentType);
    const snapshot = await this.snapshotOf(context, template, branchId);

    const held = await this.repositories
      .for(DocumentTemplateVersion, context)
      .createQueryBuilder("version")
      .select("version.id")
      .andWhere("version.templateId = :templateId", { templateId: template.id })
      .andWhere("version.snapshot = CAST(:snapshot AS jsonb)", {
        snapshot: JSON.stringify(snapshot),
      })
      .orderBy("version.versionNumber", "DESC")
      .limit(1)
      .getOne();

    if (held !== null) return held.id;

    const written = await this.dataSource.transaction((manager) =>
      this.writeVersion(context, manager, template, null, snapshot),
    );
    return written.id;
  }

  /**
   * The facts an editor needs to resolve a draft without asking again.
   *
   * ## Why this exists
   *
   * The editor used to POST every keystroke and have the server resolve
   * it. That is two DB reads and a base64 of every image — the logo
   * re-encoded on each character — and it leaves the preview a round trip
   * behind the typing, which is the opposite of what a live preview is
   * for.
   *
   * What the server actually decides is **precedence**: a branch's legal
   * name, address, phone, email, accreditation and letterhead beat the
   * laboratory's, and none of those is editable on this screen. So the
   * precedence is a constant for the whole session, not a question to ask
   * per character. Stated once, the browser can apply the remaining edits
   * itself.
   *
   * The server stays the authority: a save re-resolves through
   * `snapshotOf`, and the editor reloads from it. Anything the browser got
   * wrong is corrected the moment it is saved — and never reaches a
   * document, because a document is only ever rendered from `snapshotOf`.
   */
  async resolutionFor(context: TenantContext, branchId: string): Promise<DraftResolution> {
    // The branch row itself, not `BrandingService.resolve`'s output: that
    // hands back values already merged, and what an editor needs is the
    // *unmerged* branch side so it can tell "the branch beats whatever I
    // type" from "my typing is what shows".
    const branch = await this.repositories.for(Branch, context).findByIdOrFail(branchId);

    return {
      branch: {
        legalName: branch.legalName,
        name: branch.name,
        phone: branch.phone,
        email: branch.email,
        address: branch.address,
        accreditationNumber: branch.accreditationNumber,
        footerText: branch.reportFooter,
      },
      fallback: THEME_PALETTES,
      fontStacks: FONT_STACKS,
    };
  }

  /** The files behind `SpareArtwork`. Null where the chrome has the image. */
  async spareArtworkFiles(
    context: TenantContext,
    branchId: string,
    documentType: DocumentType,
  ): Promise<SpareArtwork> {
    const template = await this.resolve(context, branchId, documentType);
    const identity = await this.branding.resolve(context, branchId, template.theme);
    const logos = template.headerMode !== "NONE" && template.headerShowLogo;
    const built = template.headerMode === "BUILT" || template.headerMode === "FULL_PAGE";

    return {
      logo: logos ? null : identity.logoFileId,
      secondaryLogo: logos ? null : identity.secondaryLogoFileId,
      letterhead: built ? null : identity.legacyLetterheadFileId,
      header: template.headerMode === "UPLOAD" ? null : template.headerFileId,
      footer: template.footerMode === "UPLOAD" ? null : template.footerFileId,
      page: template.headerMode === "FULL_PAGE" ? null : template.pageImageFileId,
    };
  }

  /** A stored snapshot, for re-rendering a document as it was issued. */
  async snapshotOfVersion(context: TenantContext, versionId: string): Promise<TemplateSnapshot> {
    const version = await this.repositories
      .for(DocumentTemplateVersion, context)
      .findByIdOrFail(versionId);

    return version.snapshot;
  }

  /**
   * The resolved snapshot for a template as it stands now.
   *
   * Takes no `EntityManager`, deliberately. Everything it reads — the
   * branch and the laboratory's branding — is configuration the enclosing
   * transaction has not touched, so reading it on the pool rather than on
   * the transaction's connection is correct and keeps this callable from
   * outside one. The only write it can cause is `BrandingService` creating
   * the tenant's empty branding row on first use, which is idempotent and
   * means nothing if the caller's transaction later rolls back.
   */
  async snapshotOf(
    context: TenantContext,
    template: DocumentTemplate,
    printedAt?: string,
    manager?: EntityManager,
  ): Promise<TemplateSnapshot> {
    // A branch override resolves against its own branch. The tenant default
    // has none, so it takes the branch the document is for, or it would print
    // one branch's letterhead on another's report. Only the design itself,
    // which is for no branch, falls back to one the caller works in.
    const branchId = template.branchId ?? printedAt ?? context.authorizedBranchIds[0];

    if (branchId === undefined) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: "You have no branch access in this laboratory, so there is nothing to preview.",
      });
    }

    const identity = await this.branding.resolve(context, branchId, template.theme, {}, manager);

    const reachable: { kind: ContactGlyph; value: string | null }[] = [
      { kind: "PHONE", value: identity.phone },
      { kind: "EMAIL", value: identity.email },
      // The same condition as `header.address` below. Without it an address
      // the laboratory had hidden still printed among the contact rows.
      { kind: "PLACE", value: template.headerShowAddress ? identity.address : null },
      { kind: "WEB", value: template.headerShowWebsite ? identity.website : null },
    ];
    const rows = reachable.filter(
      (row): row is { kind: ContactGlyph; value: string } => row.value !== null && row.value !== "",
    );
    const contact = rows.map((row) => row.value);
    // The plain head sets the address on a line of its own, so its contact
    // line leaves it out rather than printing it twice.
    const headerRows = template.headerShowContact
      ? rows.filter((row) => template.theme !== "CLASSIC" || row.kind !== "PLACE")
      : [];

    /*
     * A full-page letterhead replaces every band — the artwork already
     * carries whatever would have gone in them, and a second head drawn
     * over it would be two heads on one page.
     *
     * The bands are still **described**, because their heights are what
     * keeps body text off the artwork's own head and foot. The heights are
     * the letterhead's own and run from the paper's edge, so the top and
     * bottom margins are nothing here. Nothing is painted into the bands;
     * the renderers read `pageImage` for that.
     */
    const fullPage = template.headerMode === "FULL_PAGE";

    const header: SnapshotHeader | null =
      template.headerMode === "NONE"
        ? null
        : {
            mode: template.headerMode,
            theme: template.theme,
            heightMm: Number(fullPage ? template.letterheadTopMm : template.headerHeightMm),
            align: template.headerAlign,
            repeat: template.headerRepeat,
            rule: template.headerRule,
            fit: template.headerFit,
            layout: template.headerLayout,
            // `UPLOAD` uses the template's own artwork. A `BUILT` head still
            // honours a branch letterhead uploaded in Phase 12.1 — which is
            // exactly what `ReportHtmlService.letterhead` did, and is what
            // keeps this feature from silently restyling a laboratory that
            // had already supplied its own head.
            imageFileId:
              template.headerMode === "UPLOAD"
                ? template.headerFileId
                : identity.legacyLetterheadFileId,
            logoFileId: template.headerShowLogo ? identity.logoFileId : null,
            secondaryLogoFileId: template.headerShowLogo ? identity.secondaryLogoFileId : null,
            name: identity.name,
            tagline: template.headerShowTagline ? identity.tagline : null,
            contact: headerRows.map((row) => row.value),
            contactKinds: headerRows.map((row) => row.kind),
            address: template.headerShowAddress ? identity.address : null,
            registrationNumber: identity.registrationNumber,
          };

    const footer: SnapshotFooter | null =
      template.footerMode === "NONE" && !fullPage
        ? null
        : {
            mode: template.footerMode,
            theme: template.theme,
            heightMm: Number(fullPage ? template.letterheadBottomMm : template.footerHeightMm),
            align: template.footerAlign,
            repeat: template.footerRepeat,
            rule: template.footerRule,
            fit: template.footerFit,
            imageFileId: template.footerMode === "UPLOAD" ? template.footerFileId : null,
            contact: template.footerShowContact ? contact : [],
            showPageNumbers: template.footerShowPageNumbers,
            ...(fullPage ? { numbersOnLetterhead: true } : {}),
            // Only what the laboratory wrote, in print order. An empty list
            // is the correct output for a laboratory that has claimed
            // nothing — never a seeded accreditation line.
            // **The order is contract.** `CURVE` draws the first three as
            // its badge strip and the browser's editor writes back to the
            // column at each position, so accreditation, certification and
            // the motto are the first three — matching the three badges
            // the design shows. Registration and the branch's standing
            // note follow, and `CLASSIC` prints all of them in this order.
            lines: [
              template.footerAccreditationText,
              template.footerCertificationText,
              template.footerThankYouText,
              template.footerRegistrationText ??
                (identity.accreditationNumber === null
                  ? null
                  : `Accreditation ${identity.accreditationNumber}`),
              // The branch's Phase 12.1 standing note, still printed.
              template.footerMode === "BUILT" ? identity.legacyFooterText : null,
            ].filter((line): line is string => line !== null && line !== ""),
            disclaimer: template.footerDisclaimerText,
          };

    const page: ChromePage = {
      size: template.pageSize,
      marginTopMm: fullPage ? 0 : Number(template.marginTopMm),
      marginRightMm: Number(template.marginRightMm),
      marginBottomMm: fullPage ? 0 : Number(template.marginBottomMm),
      marginLeftMm: Number(template.marginLeftMm),
    };

    const body: ChromeBody = {
      showBarcode: template.showBarcode,
      showWatermark: template.showBodyWatermark,
      showReferringDoctor: template.showReferringDoctor,
      showPatientContact: template.showPatientContact,
      // Only where it is read: a new key in a bill's snapshot would make every
      // stored one look out of date.
      ...(template.documentType === "REPORT" ? { textSizePx: Number(template.textSizePx) } : {}),
      showUnits: template.showUnits,
      showReferenceRanges: template.showReferenceRanges,
      showAbnormalFlags: template.showAbnormalFlags,
      showMethod: template.showMethod,
      showSpecimen: template.showSpecimen,
      showTimeline: template.showTimeline,
      showSignatures: template.showSignatures,
      signatureHeightMm: Number(template.signatureHeightMm),
      showDepartmentTotals: template.showDepartmentTotals,
      showPaymentHistory: template.showPaymentHistory,
      showAmountInWords: template.showAmountInWords,
      showBalanceDue: template.showBalanceDue,
      showReceivedBy: template.showReceivedBy,
      note: template.bodyNote,
      disclaimer: template.disclaimer,
    };

    return {
      documentType: template.documentType,
      templateId: template.id,
      templateName: template.name,
      theme: template.theme,
      pageImageFileId: fullPage ? template.pageImageFileId : null,
      page,
      palette: identity.palette,
      font: identity.font,
      header,
      footer,
      body,
      title: template.title,
    };
  }

  // ------------------------------------------------------------- internals

  private async row(
    context: TenantContext,
    documentType: DocumentType,
    branchId: string | null,
  ): Promise<DocumentTemplate | null> {
    return this.repositories.for(DocumentTemplate, context).findOne({
      where: { documentType, branchId: branchId === null ? IsNull() : branchId },
    });
  }

  /**
   * The tenant default, created at its built-in settings if absent.
   *
   * ## Why the unique violation is caught rather than prevented
   *
   * This is read-then-insert, and two requests arriving together both read
   * nothing and both insert — `uq_document_templates_default` then refuses
   * the second. It is not a hypothetical: `billing.spec.ts`'s concurrent
   * invoice cases hit it, which is exactly the shape it would take in
   * production — the first two bills raised at a laboratory that has never
   * opened the templates screen, one of them a 500.
   *
   * A lock cannot help, because there is no row to lock yet. So the race is
   * **resolved rather than avoided**: the loser re-reads and uses the row
   * the winner created, which is the correct outcome and the one a caller
   * wanted anyway. The index is what makes that safe — without it the two
   * inserts would both succeed and "which template applies" would have two
   * answers (docs/DATABASE.md §47.2).
   */
  private async ensureDefault(
    context: TenantContext,
    documentType: DocumentType,
  ): Promise<DocumentTemplate> {
    const existing = await this.row(context, documentType, null);
    if (existing !== null) return existing;

    const templates = this.repositories.for(DocumentTemplate, context);

    try {
      return await templates.save({
        documentType,
        branchId: null,
        ...this.builtIn(documentType),
      });
    } catch (error) {
      if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) throw error;

      const won = await this.row(context, documentType, null);
      if (won !== null) return won;
      throw error;
    }
  }

  /**
   * The template this request may write to.
   *
   * A branch scope needs the row to exist — writing to a branch that has no
   * override would silently edit the tenant default for every other branch.
   */
  private async editable(
    context: TenantContext,
    documentType: DocumentType,
    branchId: string | null,
  ): Promise<DocumentTemplate> {
    if (branchId === null) return this.ensureDefault(context, documentType);

    this.repositories.assertBranchAuthorized(context, branchId);
    const override = await this.row(context, documentType, branchId);

    if (override === null || override.status === "INACTIVE") {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          "This branch has no template of its own. Create an override before changing it, " +
          "or edit the laboratory default that it inherits.",
      });
    }

    return override;
  }

  private builtIn(documentType: DocumentType): Partial<DocumentTemplate> {
    const defaults = DEFAULTS[documentType];
    const margin = String(defaults.margins.toFixed(1));

    const a4 = defaults.pageSize === "A4";

    return {
      name: defaults.name,
      status: "ACTIVE" as const,
      // The designed letterhead is what a new laboratory gets, because a
      // document that looks like a document is the thing that was asked
      // for. `CLASSIC` remains, and every template that predates themes
      // was pinned to it by the migration.
      theme: "CURVE" as const,
      pageSize: defaults.pageSize,
      marginTopMm: margin,
      marginRightMm: margin,
      marginBottomMm: margin,
      marginLeftMm: margin,
      headerMode: "BUILT" as const,
      headerFileId: null,
      pageImageFileId: null,
      designHeaderMode: "BUILT" as const,
      // The bands below with the margin outside them: a fair first guess at
      // where a printed letterhead's own head and foot end.
      letterheadTopMm: a4 ? "50.0" : "36.0",
      letterheadBottomMm: a4 ? "38.0" : "27.0",
      // Tall enough for the mark beside four contact rows, and for the
      // swept edge beneath them. A5 gets less of both.
      headerHeightMm: a4 ? "38.0" : "28.0",
      headerFit: "CONTAIN" as const,
      headerAlign: "CENTER" as const,
      headerLayout: "LOGO_LEFT" as const,
      headerShowLogo: true,
      headerShowTagline: true,
      headerShowContact: true,
      headerShowAddress: true,
      headerShowWebsite: true,
      headerRepeat: documentType === "REPORT",
      headerRule: true,
      footerMode: "BUILT" as const,
      footerFileId: null,
      // The accreditation strip and the curved base under it.
      footerHeightMm: a4 ? "26.0" : "19.0",
      footerFit: "CONTAIN" as const,
      footerAlign: "CENTER" as const,
      footerShowContact: false,
      footerShowPageNumbers: documentType === "REPORT",
      footerRepeat: documentType === "REPORT",
      footerRule: true,
      footerAccreditationText: null,
      footerCertificationText: null,
      footerRegistrationText: null,
      footerDisclaimerText: null,
      footerThankYouText: null,
      title: null,
      showBarcode: true,
      // Off until asked for: a motif behind a clinical table is decoration
      // competing with values somebody is reading.
      showBodyWatermark: false,
      showReferringDoctor: true,
      showPatientContact: false,
      textSizePx: TEXT_SIZE_PX.usual.toFixed(1),
      showUnits: true,
      showReferenceRanges: true,
      showAbnormalFlags: true,
      showMethod: true,
      showSpecimen: true,
      showTimeline: true,
      showSignatures: true,
      signatureHeightMm: "26.0",
      showDepartmentTotals: true,
      showPaymentHistory: true,
      showAmountInWords: true,
      showBalanceDue: true,
      showReceivedBy: true,
      bodyNote: null,
      disclaimer: null,
    };
  }

  /** Only what the request named — see `UpdateDocumentTemplateDto`. */
  private changesFrom(dto: UpdateDocumentTemplateDto): Partial<DocumentTemplate> {
    const changes: Partial<DocumentTemplate> = {};

    // Measurements are stored as NUMERIC and TypeORM wants a string. This is
    // page geometry rather than money, so `toFixed` is the formatting of a
    // measurement, not arithmetic on an amount.
    const measurements = new Set([
      "marginTopMm",
      "marginRightMm",
      "marginBottomMm",
      "marginLeftMm",
      "letterheadTopMm",
      "letterheadBottomMm",
      "headerHeightMm",
      "footerHeightMm",
      "signatureHeightMm",
      "textSizePx",
    ]);

    for (const [key, value] of Object.entries(dto)) {
      if (value === undefined) continue;
      // One write per key, through an index signature the entity does not
      // declare — the DTO's field names are the entity's by construction,
      // and a per-field mapping of fifty-eight columns would be fifty-eight
      // chances to mistype one.
      (changes as Record<string, unknown>)[key] = measurements.has(key)
        ? (value as number).toFixed(1)
        : value;
    }

    return changes;
  }

  /**
   * Freeze the template as it now stands. Dense from 1.
   *
   * ## The template's row is locked first
   *
   * The version number is read and then written, so two writes to one
   * template arriving together would both compute N+1 and the second would
   * be refused by `uq_document_template_versions_number`. Locking the
   * template row makes PostgreSQL serialise them, exactly as
   * `BillingService` locks the invoice row before summing its payments —
   * and checking without locking would be advisory only.
   *
   * Unlike `ensureDefault`'s race there *is* a row to lock here, so this is
   * prevented rather than resolved: a retry would renumber a snapshot that
   * had already been composed, and the two versions would then disagree
   * about which of them is later.
   *
   * The `WHERE` carries the tenant, so even reached directly this cannot
   * lock another laboratory's row.
   */
  private async writeVersion(
    context: TenantContext,
    manager: EntityManager,
    template: DocumentTemplate,
    userId: string | null,
    snapshot?: TemplateSnapshot,
  ): Promise<DocumentTemplateVersion> {
    await manager.query(
      `SELECT 1 FROM "document_templates"
        WHERE "id" = $1 AND "tenant_id" = $2
        FOR UPDATE`,
      [template.id, context.tenantId],
    );

    const versions = this.repositories.inTransaction(DocumentTemplateVersion, context, manager);

    const latest = await versions.findOne({
      where: { templateId: template.id },
      order: { versionNumber: "DESC" },
    });

    return versions.save({
      templateId: template.id,
      versionNumber: (latest?.versionNumber ?? 0) + 1,
      snapshot: snapshot ?? (await this.snapshotOf(context, template, undefined, manager)),
      createdBy: userId,
    });
  }

  private async view(
    context: TenantContext,
    template: DocumentTemplate,
    manager?: EntityManager,
  ): Promise<DocumentTemplateView> {
    const versions = manager
      ? this.repositories.inTransaction(DocumentTemplateVersion, context, manager)
      : this.repositories.for(DocumentTemplateVersion, context);

    const latest = await versions.findOne({
      where: { templateId: template.id },
      order: { versionNumber: "DESC" },
    });

    return {
      ...template,
      marginTopMm: Number(template.marginTopMm),
      marginRightMm: Number(template.marginRightMm),
      marginBottomMm: Number(template.marginBottomMm),
      marginLeftMm: Number(template.marginLeftMm),
      letterheadTopMm: Number(template.letterheadTopMm),
      letterheadBottomMm: Number(template.letterheadBottomMm),
      headerHeightMm: Number(template.headerHeightMm),
      footerHeightMm: Number(template.footerHeightMm),
      signatureHeightMm: Number(template.signatureHeightMm),
      textSizePx: Number(template.textSizePx),
      isOverride: template.branchId !== null,
      currentVersionNumber: latest?.versionNumber ?? null,
    };
  }

  private needsImage(band: string): BadRequestException {
    return new BadRequestException({
      code: ApiErrorCode.VALIDATION_FAILED,
      message: `Upload a ${band} image before switching the ${band} to an uploaded design.`,
    });
  }
}

/** The header a template prints without its letterhead. */
function designUnder(template: DocumentTemplate): DesignHeaderMode {
  const mode =
    template.headerMode === "FULL_PAGE" ? template.designHeaderMode : template.headerMode;
  return mode === "UPLOAD" && template.headerFileId === null ? "BUILT" : mode;
}
