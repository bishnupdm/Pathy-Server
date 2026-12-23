import { Inject, Injectable } from "@nestjs/common";

import { DocumentChromeService } from "../../documents/document-chrome.service.js";
import { pdfOptionsFor } from "../../documents/document-chrome.html.js";
import { PDF_RENDERER } from "../../pdf/pdf-renderer.js";
import type { PdfRenderer } from "../../pdf/pdf-renderer.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { Payment } from "../entities/payment.entity.js";
import { ReceiptDocumentService } from "./receipt-document.service.js";
import { ReceiptHtmlService } from "./receipt-html.service.js";
import type { ReceiptDocument } from "./receipt-document.js";
import type { DocumentChrome } from "../../documents/document-chrome.js";

/** A receipt, as the API carries it: the model with its chrome alongside. */
export type ReceiptDocumentView = ReceiptDocument & { chrome: DocumentChrome };

/**
 * Rendering a payment receipt
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD.6).
 *
 * The same three steps `BillService` takes — assemble a flat document,
 * render it to HTML, convert that to PDF — and the same reasoning about
 * storage: nothing is stored, because a receipt's inputs cannot change. A
 * `payments` row is written once and only ever voided, so re-rendering
 * reproduces it from the same row.
 *
 * ## What templates changed about that argument
 *
 * The figures could never change; the **paper** could, the moment a
 * template decided the layout. So the receipt is rendered under the
 * template version the payment was stamped with, not under whatever
 * applies today — `payments.template_version_id`. The ledger stays live and
 * the appearance stays fixed, which is the split
 * `document_template_versions` exists for.
 *
 * ## 503, not 500, with no Chromium
 *
 * The same renderer the report and the bill use, so the same answer.
 */
@Injectable()
export class ReceiptService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly documents: ReceiptDocumentService,
    private readonly html: ReceiptHtmlService,
    private readonly chrome: DocumentChromeService,
    @Inject(PDF_RENDERER) private readonly pdf: PdfRenderer,
  ) {}

  /**
   * The document model **and the chrome it prints in**.
   *
   * Resolved from the payment's stamp, so the screen shows what the
   * patient was handed rather than what the laboratory prints today — the
   * same rule the bill follows, for the same reason.
   */
  async document(context: TenantContext, paymentId: string): Promise<ReceiptDocumentView> {
    const payment = await this.repositories.for(Payment, context).findByIdOrFail(paymentId);

    const [document, chrome] = await Promise.all([
      this.documents.forPayment(context, paymentId),
      this.chrome.forVersion(context, payment.templateVersionId, payment.branchId, "RECEIPT"),
    ]);

    return { ...document, chrome };
  }

  /** The rendered receipt, as it looked when the money was taken. */
  async pdfFor(context: TenantContext, paymentId: string): Promise<Buffer> {
    const { chrome, ...document } = await this.document(context, paymentId);
    return this.pdf.render(this.html.render(document, chrome), pdfOptionsFor(chrome));
  }
}
