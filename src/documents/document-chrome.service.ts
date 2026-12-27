import { Injectable } from "@nestjs/common";

import { FilesService } from "../files/files.service.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { DocumentTemplatesService } from "./document-templates.service.js";
import type { SpareArtwork } from "./document-templates.service.js";
import type {
  ChromeFooter,
  ChromeHeader,
  DocumentChrome,
  SnapshotFooter,
  SnapshotHeader,
  TemplateSnapshot,
} from "./document-chrome.js";
import { FONT_STACKS } from "./document-types.js";
import type { DocumentType } from "./document-types.js";

/**
 * A template, resolved to the thing a renderer can paint
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD.4).
 *
 * Two ways in and one way out.
 *
 * - `forBranch` resolves what applies **now** — a preview, and any document
 *   that carries no stamp.
 * - `forVersion` resolves a **stored snapshot** — a bill or a receipt being
 *   re-rendered, which must look the way it looked when it was issued.
 *
 * Both answer with the same `DocumentChrome`, so nothing downstream knows
 * or cares which it got. That is what makes "an issued document does not
 * change when the template does" a property of one function rather than a
 * rule every renderer has to remember.
 *
 * ## Images are inlined here and nowhere else
 *
 * A snapshot carries file ids; a `DocumentChrome` carries data URIs. The
 * conversion happens once, at this boundary, because the browser that
 * renders a document has no session and could not fetch an authenticated
 * image even if asked — and a PDF that depended on a URL still resolving
 * would stop reproducing the day that URL moved.
 */
@Injectable()
export class DocumentChromeService {
  constructor(
    private readonly templates: DocumentTemplatesService,
    private readonly files: FilesService,
  ) {}

  /** What a document printed at this branch, right now, looks like. */
  async forBranch(
    context: TenantContext,
    branchId: string,
    documentType: DocumentType,
  ): Promise<DocumentChrome> {
    return this.inline(context, await this.snapshotFor(context, branchId, documentType));
  }

  /** The same, as a report version keeps it: pictures named, not inlined. */
  async snapshotFor(
    context: TenantContext,
    branchId: string,
    documentType: DocumentType,
  ): Promise<TemplateSnapshot> {
    const template = await this.templates.resolve(context, branchId, documentType);
    return this.templates.snapshotOf(context, template, branchId);
  }

  /**
   * What a document issued under this version looked like.
   *
   * `versionId` null falls back to `forBranch`, which is the right answer
   * for every row written before templates existed: those documents have
   * always rendered under whatever applied at the time they were asked for.
   */
  async forVersion(
    context: TenantContext,
    versionId: string | null,
    branchId: string,
    documentType: DocumentType,
  ): Promise<DocumentChrome> {
    if (versionId === null) return this.forBranch(context, branchId, documentType);

    const snapshot = await this.templates.snapshotOfVersion(context, versionId);
    return this.inline(context, snapshot);
  }

  // ------------------------------------------------------------- internals

  /** Inline a snapshot's images: a draft being previewed, or a report's own. */
  async fromSnapshot(context: TenantContext, snapshot: TemplateSnapshot): Promise<DocumentChrome> {
    return this.inline(context, snapshot);
  }

  /** Images the editor may need to draw and the chrome does not carry. */
  async spareArtwork(
    context: TenantContext,
    branchId: string,
    documentType: DocumentType,
  ): Promise<SpareArtwork> {
    const files = await this.templates.spareArtworkFiles(context, branchId, documentType);
    const [logo, secondaryLogo, letterhead, header, footer, page] = await Promise.all([
      this.dataUri(context, files.logo),
      this.dataUri(context, files.secondaryLogo),
      this.dataUri(context, files.letterhead),
      this.dataUri(context, files.header),
      this.dataUri(context, files.footer),
      this.dataUri(context, files.page),
    ]);

    return { logo, secondaryLogo, letterhead, header, footer, page };
  }

  private async inline(
    context: TenantContext,
    snapshot: TemplateSnapshot,
  ): Promise<DocumentChrome> {
    const [header, footer, pageImage] = await Promise.all([
      this.header(context, snapshot.header),
      this.footer(context, snapshot.footer),
      this.dataUri(context, snapshot.pageImageFileId),
    ]);

    return {
      documentType: snapshot.documentType,
      templateId: snapshot.templateId,
      theme: snapshot.theme,
      page: snapshot.page,
      palette: snapshot.palette,
      // A snapshot stores the font *name*, not the stack, so a later
      // correction to a stack reaches documents reissued afterwards. The
      // name is what the laboratory chose; the stack is this software's
      // transcription of it.
      fontStack: FONT_STACKS[snapshot.font] ?? FONT_STACKS.HELVETICA,
      pageImage,
      header,
      footer,
      body: snapshot.body,
      title: snapshot.title,
    };
  }

  private async header(
    context: TenantContext,
    snapshot: SnapshotHeader | null,
  ): Promise<ChromeHeader | null> {
    if (snapshot === null) return null;

    const [image, logo, secondaryLogo] = await Promise.all([
      this.dataUri(context, snapshot.imageFileId),
      this.dataUri(context, snapshot.logoFileId),
      this.dataUri(context, snapshot.secondaryLogoFileId),
    ]);

    const { imageFileId, logoFileId, secondaryLogoFileId, ...rest } = snapshot;
    void imageFileId;
    void logoFileId;
    void secondaryLogoFileId;

    return { ...rest, image, logo, secondaryLogo };
  }

  private async footer(
    context: TenantContext,
    snapshot: SnapshotFooter | null,
  ): Promise<ChromeFooter | null> {
    if (snapshot === null) return null;

    const image = await this.dataUri(context, snapshot.imageFileId);
    const { imageFileId, ...rest } = snapshot;
    void imageFileId;

    return { ...rest, image };
  }

  /**
   * The bytes, or nothing.
   *
   * A missing file is **not** an error here. The row is deleted only by
   * housekeeping, and a document that refused to render because a logo had
   * gone would take a laboratory's whole reporting offline for a cosmetic
   * reason. It prints without the mark and stays legible.
   */
  private async dataUri(context: TenantContext, fileId: string | null): Promise<string | null> {
    if (fileId === null) return null;

    try {
      return await this.files.dataUri(context, fileId);
    } catch {
      return null;
    }
  }
}
