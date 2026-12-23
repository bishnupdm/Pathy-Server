import { Module } from "@nestjs/common";

import { DocumentsModule } from "../documents/documents.module.js";
import { FilesModule } from "../files/files.module.js";
import { NumberingModule } from "../numbering/numbering.module.js";
import { PdfModule } from "../pdf/pdf.module.js";
import { InvoicesController, PaymentsController } from "./billing.controller.js";
import { BillingService } from "./billing.service.js";
import { BillDocumentService } from "./document/bill-document.service.js";
import { BillHtmlService } from "./document/bill-html.service.js";
import { BillService } from "./document/bill.service.js";
import { ReceiptDocumentService } from "./document/receipt-document.service.js";
import { ReceiptHtmlService } from "./document/receipt-html.service.js";
import { ReceiptService } from "./document/receipt.service.js";

/**
 * Invoicing and payment (docs/PHASES.md §15).
 *
 * Reaches the order entity through a tenant-scoped repository rather than
 * through `OrdersModule`, so the two do not form a cycle — `OrdersService`
 * needs to know whether an order has been invoiced before it lets anyone
 * change its money.
 *
 * §T.5 added the bill document, and with it the module's only two imports
 * beyond numbering: `FilesModule` for the branch letterhead it inlines, and
 * `PdfModule` for the renderer. Neither is `ReportsModule` — billing does
 * not depend on the clinical module to print a receipt, which is the whole
 * reason the renderer was moved out of it.
 *
 * §AD added `DocumentsModule` and the **payment receipt**, which is a third
 * document rather than a mode on the bill: a bill states what is owed, and
 * a receipt acknowledges one payment against it. `DocumentsModule` supplies
 * the chrome both print and the template version each is stamped with, and
 * it imports nothing from here — the dependency runs one way, because a
 * template knows nothing about money.
 */
@Module({
  imports: [NumberingModule, FilesModule, PdfModule, DocumentsModule],
  controllers: [InvoicesController, PaymentsController],
  providers: [
    BillingService,
    BillDocumentService,
    BillHtmlService,
    BillService,
    ReceiptDocumentService,
    ReceiptHtmlService,
    ReceiptService,
  ],
  exports: [BillingService, BillService, ReceiptService],
})
export class BillingModule {}
