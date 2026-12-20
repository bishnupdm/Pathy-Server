import { Inject, Injectable } from "@nestjs/common";

import type { TenantContext } from "../tenant/types/tenant-context.js";
import { ReportDocumentService } from "./report-document.service.js";
import { ReportHtmlService } from "./report-html.service.js";
import { PDF_RENDERER } from "../pdf/pdf-renderer.js";
import type { PdfRenderer } from "../pdf/pdf-renderer.js";
import type { ReportDocument } from "./report-document.js";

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
    private readonly documents: ReportDocumentService,
    private readonly html: ReportHtmlService,
    @Inject(PDF_RENDERER) private readonly pdf: PdfRenderer,
  ) {}

  /** The document model, for a caller that wants the data rather than a PDF. */
  async preview(context: TenantContext, orderId: string): Promise<ReportDocument> {
    return this.documents.forOrder(context, orderId, { watermark: PREVIEW_WATERMARK });
  }

  async previewPdf(context: TenantContext, orderId: string): Promise<Buffer> {
    const document = await this.preview(context, orderId);
    return this.pdf.render(this.html.render(document));
  }
}
