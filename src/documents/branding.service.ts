import { Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";

import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { Branch } from "../branch/entities/branch.entity.js";
import { FilesService } from "../files/files.service.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import type { ChromePalette } from "./document-chrome.js";
import { CURVE_DEFAULT_ACCENT, CURVE_DEFAULT_PRIMARY, FONT_STACKS } from "./document-types.js";
import type { DocumentFont, DocumentTheme } from "./document-types.js";
import { LabBranding } from "./entities/lab-branding.entity.js";
import type { UpdateBrandingDto } from "./dto/branding.dto.js";

/**
 * The ink a document uses when the laboratory has chosen none.
 *
 * These are the exact values `ReportHtmlService` and `BillHtmlService` had
 * hard-coded before templates existed, which is what makes configuring
 * nothing a no-op: a laboratory that never opens this screen keeps printing
 * the document it printed yesterday.
 */
export const DEFAULT_PALETTE: ChromePalette = {
  primary: "#16181d",
  secondary: "#4a4f5a",
  text: "#16181d",
  accent: "#16181d",
};

/**
 * What the designed theme prints in before a laboratory chooses.
 *
 * `CLASSIC` keeps the ink §AD shipped — black on white, so configuring
 * nothing stays a no-op for every template that predates themes. `CURVE`
 * is a *design*, and a design in undifferentiated black is not the thing
 * that was asked for, so it brings a navy and a teal with it. Either is
 * overridden the moment the laboratory sets its own.
 */
export const CURVE_PALETTE: ChromePalette = {
  primary: CURVE_DEFAULT_PRIMARY,
  secondary: "#4a4f5a",
  text: "#16181d",
  accent: CURVE_DEFAULT_ACCENT,
};

/** What each design prints in until the laboratory chooses its own inks. */
export const THEME_PALETTES: Record<DocumentTheme, ChromePalette> = {
  CLASSIC: DEFAULT_PALETTE,
  CURVE: CURVE_PALETTE,
  BOLD: { ...DEFAULT_PALETTE, primary: "#1d3557", accent: "#f2a03d" },
  ELEGANT: { ...DEFAULT_PALETTE, primary: "#5a1e3c", accent: "#b8935a" },
};

export const DEFAULT_FONT: DocumentFont = "HELVETICA";

/** Branding as the API carries it. */
export interface BrandingView {
  name: string | null;
  tagline: string | null;
  logoFileId: string | null;
  secondaryLogoFileId: string | null;
  registrationNumber: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  website: string | null;
  primaryColor: string | null;
  secondaryColor: string | null;
  textColor: string | null;
  accentColor: string | null;
  fontFamily: DocumentFont;
  version: number;
}

/**
 * Who the laboratory is, after a branch has had its say.
 *
 * Everything a document's head and foot needs, with the inheritance already
 * applied — so nothing downstream has to know that there are two places a
 * phone number can come from.
 */
export interface ResolvedIdentity {
  name: string;
  tagline: string | null;
  logoFileId: string | null;
  secondaryLogoFileId: string | null;
  registrationNumber: string | null;
  accreditationNumber: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  website: string | null;
  palette: ChromePalette;
  font: DocumentFont;
  fontStack: string;
  /**
   * The letterhead uploaded against this branch in Phase 12.1.
   *
   * Still honoured, and that is the whole of this feature's backward
   * compatibility: a `BUILT` header prints this image when the branch has
   * one, exactly as `ReportHtmlService.letterhead` did, and typesets the
   * identity only when it does not. A template that uploads its own header
   * overrides it.
   */
  legacyLetterheadFileId: string | null;
  /** `branches.report_footer` — the standing note Phase 12.1 printed. */
  legacyFooterText: string | null;
}

/**
 * The laboratory's shared branding (docs/UI_IMPLEMENTATION_PLAN.md §AD.2).
 *
 * ## Why a tenant-level row exists beside the branch columns
 *
 * A laboratory with three branches has three addresses and one logo. Phase
 * 12.1 put the address, phone, email, legal name and accreditation number
 * on `branches` because those are genuinely per-location; it had no logo,
 * tagline, website, palette or typeface to put anywhere, and this is where
 * they go.
 *
 * The two compose in one direction only: **a branch value wins where it is
 * set, and this is the fallback.** Nothing was migrated and nothing moved,
 * so `/settings/report-identity` keeps writing the branch and a laboratory
 * that had configured one keeps printing exactly what it printed.
 *
 * ## The row is created on first read
 *
 * A singleton that might not exist is a null check in every caller. `find`
 * inserts the empty row the first time anybody asks, so there is one shape
 * to handle rather than two.
 */
@Injectable()
export class BrandingService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly files: FilesService,
  ) {}

  async find(context: TenantContext): Promise<BrandingView> {
    return this.view(await this.row(context));
  }

  async update(context: TenantContext, dto: UpdateBrandingDto): Promise<BrandingView> {
    const branding = await this.row(context);

    // Only what the request named, the same rule `ReportIdentityService`
    // follows: a screen that edits the palette cannot blank the website it
    // never showed, while an explicit `null` still clears one.
    //
    // `!== undefined` rather than `in` — a class field with no initialiser
    // is still *defined* on the instance under `useDefineForClassFields`,
    // so `in` would report that the request named every optional property.
    const changes: Partial<LabBranding> = {};
    if (dto.name !== undefined) changes.name = dto.name;
    if (dto.tagline !== undefined) changes.tagline = dto.tagline;
    if (dto.registrationNumber !== undefined) {
      changes.registrationNumber = dto.registrationNumber;
    }
    if (dto.phone !== undefined) changes.phone = dto.phone;
    if (dto.email !== undefined) changes.email = dto.email;
    if (dto.address !== undefined) changes.address = dto.address;
    if (dto.website !== undefined) changes.website = dto.website;
    if (dto.primaryColor !== undefined) changes.primaryColor = dto.primaryColor;
    if (dto.secondaryColor !== undefined) changes.secondaryColor = dto.secondaryColor;
    if (dto.textColor !== undefined) changes.textColor = dto.textColor;
    if (dto.accentColor !== undefined) changes.accentColor = dto.accentColor;
    if (dto.fontFamily !== undefined) changes.fontFamily = dto.fontFamily;

    if (Object.keys(changes).length > 0) {
      await this.repositories.for(LabBranding, context).update({ id: branding.id }, changes);
    }

    return this.find(context);
  }

  /**
   * Replace a logo.
   *
   * Stored, repointed, and the old row **kept**. A design saved months ago,
   * or a report made then, names the file that was in force, and deleting the
   * bytes would leave it unable to draw the mark it was issued with.
   */
  async setLogo(
    context: TenantContext,
    slot: "PRIMARY" | "SECONDARY",
    upload: { mimeType: string; bytes: Buffer },
  ): Promise<BrandingView> {
    const branding = await this.row(context);
    this.files.assertImageBytes(upload.mimeType, upload.bytes);

    const stored = await this.files.store(context, {
      entityType: "TENANT_LOGO",
      entityId: branding.id,
      mimeType: upload.mimeType,
      bytes: upload.bytes,
    });

    await this.repositories
      .for(LabBranding, context)
      .update(
        { id: branding.id },
        slot === "PRIMARY" ? { logoFileId: stored.id } : { secondaryLogoFileId: stored.id },
      );

    return this.find(context);
  }

  /** Stop printing a logo. The file stays — see `setLogo`. */
  async clearLogo(context: TenantContext, slot: "PRIMARY" | "SECONDARY"): Promise<BrandingView> {
    const branding = await this.row(context);

    await this.repositories
      .for(LabBranding, context)
      .update(
        { id: branding.id },
        slot === "PRIMARY" ? { logoFileId: null } : { secondaryLogoFileId: null },
      );

    return this.find(context);
  }

  /**
   * The identity a document at this branch prints.
   *
   * The one place the branch-over-tenant rule is applied. Anything that
   * needs "who is this laboratory, here" calls this rather than reading
   * either table — two readers with two fallback orders is two documents.
   */
  /**
   * `overrides` are unsaved edits from a draft preview.
   *
   * Applied over the stored row **here**, so a preview of something nobody
   * has saved still resolves through the one resolver. The browser could
   * have folded them in itself and would then be deciding which of a
   * branch's or a tenant's values wins — a second answer to a question
   * this method exists to have one answer to.
   */
  async resolve(
    context: TenantContext,
    branchId: string,
    theme: DocumentTheme = "CLASSIC",
    overrides: Partial<LabBranding> = {},
    manager?: EntityManager,
  ): Promise<ResolvedIdentity> {
    // A transaction is one connection, which answers one question at a time.
    const [stored, branch] = manager
      ? [
          await this.row(context, manager),
          await this.repositories.inTransaction(Branch, context, manager).findByIdOrFail(branchId),
        ]
      : await Promise.all([
          this.row(context),
          this.repositories.for(Branch, context).findByIdOrFail(branchId),
        ]);

    const branding = { ...stored, ...overrides };

    const font = branding.fontFamily;
    // The theme decides only what an *unset* colour falls back to. A
    // laboratory that has chosen its inks gets them whichever layout it
    // prints in.
    const fallback = THEME_PALETTES[theme];

    return {
      // Three deep, and the order is a compliance decision rather than a
      // preference: the entity accountable for the document first, the
      // laboratory's own name next, and what staff call the building only
      // when neither has been set (docs/DATABASE.md §5.1).
      name: branch.legalName ?? branding.name ?? branch.name,
      tagline: branding.tagline,
      logoFileId: branding.logoFileId,
      secondaryLogoFileId: branding.secondaryLogoFileId,
      registrationNumber: branding.registrationNumber,
      // Accreditation is the branch's: it is granted to a laboratory at an
      // address, and a group's second site may not hold it.
      accreditationNumber: branch.accreditationNumber,
      phone: branch.phone ?? branding.phone,
      email: branch.email ?? branding.email,
      address: branch.address ?? branding.address,
      // No branch column exists for a website, and a second one would be a
      // field nobody fills differently.
      website: branding.website,
      palette: {
        primary: branding.primaryColor ?? fallback.primary,
        secondary: branding.secondaryColor ?? fallback.secondary,
        text: branding.textColor ?? fallback.text,
        accent: branding.accentColor ?? fallback.accent,
      },
      font,
      fontStack: FONT_STACKS[font],
      legacyLetterheadFileId: branch.letterheadFileId,
      legacyFooterText: branch.reportFooter,
    };
  }

  // ------------------------------------------------------------- internals

  /**
   * The tenant's row, created empty the first time anybody asks for it.
   *
   * Read-then-insert, so two requests arriving together both read nothing
   * and both insert — `uq_lab_branding_tenant` refuses the second. There is
   * no row to lock yet, so the race is **resolved rather than avoided**:
   * the loser re-reads and uses the row the winner created, which is the
   * same empty default it was about to write. The same arrangement
   * `DocumentTemplatesService.ensureDefault` makes, for the same reason.
   *
   * Inside a transaction the insert has a savepoint of its own, or losing the
   * race would end the caller's transaction as well.
   */
  private async row(context: TenantContext, manager?: EntityManager): Promise<LabBranding> {
    const branding = manager
      ? this.repositories.inTransaction(LabBranding, context, manager)
      : this.repositories.for(LabBranding, context);
    const existing = await branding.findOne({ where: {} });
    if (existing !== null) return existing;

    try {
      // `save` rather than `insert`: no client-minted primary key is
      // involved, so the hazard `TenantScopedRepository.insert` exists for
      // does not apply, and the default-everything row needs no explicit
      // columns.
      const empty = { fontFamily: DEFAULT_FONT };
      if (!manager) return await branding.save(empty);
      return await manager.transaction((nested) =>
        this.repositories.inTransaction(LabBranding, context, nested).save(empty),
      );
    } catch (error) {
      if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) throw error;

      const won = await branding.findOne({ where: {} });
      if (won !== null) return won;
      throw error;
    }
  }

  private view(branding: LabBranding): BrandingView {
    return {
      name: branding.name,
      tagline: branding.tagline,
      logoFileId: branding.logoFileId,
      secondaryLogoFileId: branding.secondaryLogoFileId,
      registrationNumber: branding.registrationNumber,
      phone: branding.phone,
      email: branding.email,
      address: branding.address,
      website: branding.website,
      primaryColor: branding.primaryColor,
      secondaryColor: branding.secondaryColor,
      textColor: branding.textColor,
      accentColor: branding.accentColor,
      fontFamily: branding.fontFamily,
      version: branding.version,
    };
  }
}
