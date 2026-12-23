var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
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
let BillingModule = class BillingModule {
};
BillingModule = __decorate([
    Module({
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
], BillingModule);
export { BillingModule };
//# sourceMappingURL=billing.module.js.map