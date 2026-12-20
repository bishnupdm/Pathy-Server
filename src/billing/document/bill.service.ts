import { Inject, Injectable } from "@nestjs/common";

import type { BillPageSize } from "../dto/billing.dto.js";
import { PDF_RENDERER } from "../../pdf/pdf-renderer.js";
import type { PdfRenderer } from "../../pdf/pdf-renderer.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { BillDocumentService } from "./bill-document.service.js";
import { BillHtmlService } from "./bill-html.service.js";
import type { BillDocument } from "./bill-document.js";

/**
 * Rendering a bill (docs/UI_IMPLEMENTATION_PLAN.md §T.5, register item
 * B-18).
 *
 * Three steps, each replaceable on its own and each the same three the
 * report takes: assemble a flat document, render it to HTML, convert that
 * to PDF.
 *
 * ## Why there is no stored file, and no version
 *
 * A report is **versioned and stored** because it is a clinical statement
 * that must render identically years later, and because amending one must
 * not change what a patient already holds — `report_versions.file_id` is
 * NOT NULL for that reason.
 *
 * A bill is not that document. Its figures are generated columns and a SQL
 * sum over rows that are themselves immutable: a payment is never edited,
 * only voided, and a mis-billed invoice is cancelled and reissued rather
 * than rewritten. So rendering it again tomorrow reproduces it from the
 * same rows, and storing the bytes would add a second copy that could only
 * ever disagree with the ledger — the opposite of what storage buys a
 * report.
 *
 * The consequence is deliberate and worth stating: **this is not a
 * replacement for `report_versions`' reproducibility rule**, it is the
 * recognition that the rule exists to pin down something that can change,
 * and a bill's inputs cannot.
 *
 * ## 503, not 500, with no Chromium
 *
 * `ChromiumPdfRenderer` raises `ServiceUnavailableException` when no
 * browser is configured. The request was fine and a dependency was not,
 * and the same rule `PDF_CHROMIUM_PATH` already set for reports applies
 * unchanged here because it is literally the same renderer.
 */
@Injectable()
export class BillService {
  constructor(
    private readonly documents: BillDocumentService,
    private readonly html: BillHtmlService,
    @Inject(PDF_RENDERER) private readonly pdf: PdfRenderer,
  ) {}

  /**
   * The document model, for a caller that wants the data rather than a PDF.
   *
   * This is what the browser renders its on-screen preview from, so the
   * screen and the paper are two renderings of **one model** rather than
   * two independent compositions that could drift (§T.7 note 1).
   */
  async document(context: TenantContext, invoiceId: string): Promise<BillDocument> {
    return this.documents.forInvoice(context, invoiceId);
  }

  /**
   * The rendered bill.
   *
   * `pageSize` is the stock in the tray at the counter that asked, and is
   * the only thing a caller may change about the document — see
   * `BillRenderQueryDto` for why it travels on the request rather than
   * being stored.
   */
  async pdfFor(
    context: TenantContext,
    invoiceId: string,
    pageSize: BillPageSize = "A5",
  ): Promise<Buffer> {
    const document = await this.document(context, invoiceId);
    return this.pdf.render(this.html.render(document, pageSize));
  }
}
