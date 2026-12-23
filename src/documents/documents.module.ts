import { Module } from "@nestjs/common";

import { BillHtmlService } from "../billing/document/bill-html.service.js";
import { ReceiptHtmlService } from "../billing/document/receipt-html.service.js";
import { FilesModule } from "../files/files.module.js";
import { PdfModule } from "../pdf/pdf.module.js";
import { ReportHtmlService } from "../reports/report-html.service.js";
import { BrandingService } from "./branding.service.js";
import { DocumentChromeService } from "./document-chrome.service.js";
import { DocumentPreviewService } from "./document-preview.service.js";
import { DocumentTemplatesService } from "./document-templates.service.js";
import { DocumentsController } from "./documents.controller.js";

/**
 * Document templates and shared branding
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD).
 *
 * Added by explicit instruction, outside the phase plan — on the same
 * footing as the bill document (§T), the reporting register (§U) and the
 * bulk test import.
 *
 * ## Where it sits
 *
 * Below `ReportsModule` and `BillingModule`, both of which import it to
 * resolve the chrome their documents print. It imports neither, so there is
 * no cycle, and that direction is the right one: a template knows nothing
 * about results or money, while both documents need to know what the
 * laboratory's paper looks like.
 *
 * `FilesModule` for the images it inlines, `PdfModule` for the preview it
 * renders. The same two `BillingModule` already takes, and for the same
 * reasons.
 *
 * ## Why the three HTML services are providers here
 *
 * They are stateless string composers with no constructor dependencies, and
 * `DocumentPreviewService` renders a sample of each. Importing
 * `ReportsModule` and `BillingModule` to reach them would make this module
 * depend on the two that depend on it. A second instance of a class that
 * holds nothing costs nothing — which is precisely not true of
 * `ChromiumPdfRenderer`, and is why that one is bound once in `PdfModule`
 * and injected rather than re-provided.
 */
@Module({
  imports: [FilesModule, PdfModule],
  controllers: [DocumentsController],
  providers: [
    BrandingService,
    DocumentTemplatesService,
    DocumentChromeService,
    DocumentPreviewService,
    ReportHtmlService,
    BillHtmlService,
    ReceiptHtmlService,
  ],
  // `DocumentTemplatesService` is exported for `BillingService`, which
  // stamps the version in force onto every invoice and payment it writes.
  exports: [BrandingService, DocumentTemplatesService, DocumentChromeService],
})
export class DocumentsModule {}
