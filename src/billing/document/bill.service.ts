import { Inject, Injectable } from "@nestjs/common";

import { DocumentChromeService } from "../../documents/document-chrome.service.js";
import { pdfOptionsFor } from "../../documents/document-chrome.html.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import { Invoice } from "../entities/invoice.entity.js";
import type { BillPageSize } from "../dto/billing.dto.js";
import { PDF_RENDERER } from "../../pdf/pdf-renderer.js";
import type { PdfRenderer } from "../../pdf/pdf-renderer.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { BillDocumentService } from "./bill-document.service.js";
import { BillHtmlService } from "./bill-html.service.js";
import type { BillDocument } from "./bill-document.js";
import type { DocumentChrome } from "../../documents/document-chrome.js";

/** A bill, as the API carries it: the model with its chrome alongside. */
export type BillDocumentView = BillDocument & { chrome: DocumentChrome };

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
    private readonly repositories: TenantRepositoryFactory,
    private readonly documents: BillDocumentService,
    private readonly html: BillHtmlService,
    private readonly chrome: DocumentChromeService,
    @Inject(PDF_RENDERER) private readonly pdf: PdfRenderer,
  ) {}

  /**
   * The document model **and the chrome it prints in**.
   *
   * This is what the browser renders its on-screen preview from, so the
   * screen and the paper are two renderings of **one model** rather than
   * two independent compositions that could drift (§T.7 note 1). Once a
   * template decides the head and the foot, the chrome has to travel with
   * the model or that sentence stops being true of the furniture.
   *
   * Resolved from the invoice's **stamp**, like the PDF — so a bill opened
   * six weeks later shows on screen what the patient is holding, rather
   * than what the laboratory prints today.
   */
  async document(context: TenantContext, invoiceId: string): Promise<BillDocumentView> {
    const invoice = await this.repositories.for(Invoice, context).findByIdOrFail(invoiceId);

    const [document, chrome] = await Promise.all([
      this.documents.forInvoice(context, invoiceId),
      this.chrome.forVersion(context, invoice.templateVersionId, invoice.branchId, "INVOICE"),
    ]);

    return { ...document, chrome };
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
    pageSize?: BillPageSize,
  ): Promise<Buffer> {
    // The chrome comes from the version stamped on the invoice, which is
    // what makes a bill reprinted six weeks later match the paper the
    // patient was handed — see `document-template-version.entity.ts`.
    const { chrome, ...document } = await this.document(context, invoiceId);

    return this.pdf.render(
      // The caller's stock wins where they named one, because it is the
      // tray at the counter that asked; the template decides otherwise.
      this.html.render(document, pageSize ?? chrome.page.size, chrome),
      pdfOptionsFor(chrome),
    );
  }
}
