import { Inject, Injectable } from "@nestjs/common";

import { DocumentChromeService } from "../documents/document-chrome.service.js";
import type { DocumentChrome } from "../documents/document-chrome.js";
import { pdfOptionsFor } from "../documents/document-chrome.html.js";
import { Order } from "../orders/entities/order.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { ReportDocumentService } from "./report-document.service.js";
import { ReportHtmlService } from "./report-html.service.js";
import { PDF_RENDERER } from "../pdf/pdf-renderer.js";
import type { PdfRenderer } from "../pdf/pdf-renderer.js";
import type { ReportDocument } from "./report-document.js";

/**
 * A preview, as the API carries it.
 *
 * The document with its chrome alongside — not folded into
 * `ReportDocument`, which is the model the renderer takes and has no
 * business knowing about page margins.
 */
export type ReportPreviewView = ReportDocument & { chrome: DocumentChrome };

/**
 * What a 12.1 rendering says across every page.
 *
 * This slice produces nothing releasable: there is no `reports` row, no
 * report number and no release, so a document it renders must not be
 * mistakable for one. Phase 12.2 replaces this with the report's real
 * status (docs/DESIGN.md §36).
 */
const PREVIEW_WATERMARK = "PREVIEW";

/**
 * Rendering a report (docs/PHASES.md Phase 12.1).
 *
 * Three steps, each replaceable on its own: assemble a flat document,
 * render it to HTML, convert that to PDF. Phase 12.2 reuses all three and
 * adds what this slice deliberately does not have — a number, a stored
 * file, a version and a release.
 *
 * ## Why a preview exists at all
 *
 * "PDF rendering. Three layouts" is one of 12.1's deliverables, and a
 * renderer nothing calls is a renderer nobody knows is broken. The preview
 * is the smallest surface that exercises it end to end while storing
 * nothing: it reads what a report would say right now, and says on every
 * page that it is not one.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly documents: ReportDocumentService,
    private readonly html: ReportHtmlService,
    private readonly chrome: DocumentChromeService,
    @Inject(PDF_RENDERER) private readonly pdf: PdfRenderer,
  ) {}

  /**
   * The document model **and the chrome it prints in**.
   *
   * One answer rather than two, because they are one document: the browser
   * draws this with `ReportSheet` while the server draws the same model
   * with `ReportHtmlService`, and the whole reason that pair is safe is
   * that neither composes anything (§Y.4). A screen that drew the body
   * from the model and the head from nothing would be the divergence that
   * rule exists to prevent — the paper would carry the laboratory's
   * template and the screen would not.
   *
   * Resolved live rather than from a stamp: a preview shows what the
   * laboratory prints **now**, which is the point of previewing a template
   * change before releasing anything under it. A *released* version is its
   * stored bytes and is never re-rendered at all.
   */
  async preview(context: TenantContext, orderId: string): Promise<ReportPreviewView> {
    const order = await this.repositories.for(Order, context).findByIdOrFail(orderId);

    const [document, chrome] = await Promise.all([
      this.documents.forOrder(context, orderId, { watermark: PREVIEW_WATERMARK }),
      this.chrome.forBranch(context, order.branchId, "REPORT"),
    ]);

    return { ...document, chrome };
  }

  async previewPdf(context: TenantContext, orderId: string): Promise<Buffer> {
    const { chrome, ...document } = await this.preview(context, orderId);
    return this.pdf.render(this.html.render(document, chrome), pdfOptionsFor(chrome));
  }
}
