var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Module } from "@nestjs/common";
import { DocumentsModule } from "../documents/documents.module.js";
import { FilesModule } from "../files/files.module.js";
import { PdfModule } from "../pdf/pdf.module.js";
import { MasterDataModule } from "../master-data/master-data.module.js";
import { NumberingModule } from "../numbering/numbering.module.js";
import { CounterChannel } from "./delivery/counter.channel.js";
import { DELIVERY_CHANNELS_TOKEN } from "./delivery/delivery-channel.js";
import { DeliveryWorkerService } from "./delivery/delivery-worker.service.js";
import { DeliveriesController, ReportDeliveryController, ReportLinkController, } from "./delivery/delivery.controller.js";
import { DeliveryService } from "./delivery/delivery.service.js";
import { EmailChannel } from "./delivery/email.channel.js";
import { ReportLinkService } from "./delivery/report-link.service.js";
import { WhatsAppChannel } from "./delivery/whatsapp.channel.js";
import { ReportLifecycleService } from "./report-lifecycle.service.js";
import { ReportRegisterController } from "./report-register.controller.js";
import { ReportRegisterService } from "./report-register.service.js";
import { ReportDocumentService } from "./report-document.service.js";
import { ReportHtmlService } from "./report-html.service.js";
import { ReportPdfService } from "./report-pdf.service.js";
import { OrderReportController, ReportLifecycleController, ReportsController, } from "./reports.controller.js";
import { ReportsService } from "./reports.service.js";
let ReportsModule = class ReportsModule {
};
ReportsModule = __decorate([
    Module({
        imports: [FilesModule, MasterDataModule, NumberingModule, PdfModule, DocumentsModule],
        controllers: [
            ReportsController,
            ReportLifecycleController,
            ReportRegisterController,
            OrderReportController,
            ReportDeliveryController,
            DeliveriesController,
            ReportLinkController,
        ],
        providers: [
            ReportDocumentService,
            ReportHtmlService,
            ReportPdfService,
            ReportsService,
            ReportLifecycleService,
            ReportRegisterService,
            DeliveryService,
            DeliveryWorkerService,
            ReportLinkService,
            CounterChannel,
            EmailChannel,
            WhatsAppChannel,
            {
                provide: DELIVERY_CHANNELS_TOKEN,
                useFactory: (counter, email, whatsapp) => [
                    counter,
                    email,
                    whatsapp,
                ],
                inject: [CounterChannel, EmailChannel, WhatsAppChannel],
            },
        ],
        exports: [
            ReportDocumentService,
            ReportHtmlService,
            ReportPdfService,
            ReportsService,
            ReportLifecycleService,
            ReportRegisterService,
            DeliveryService,
            DeliveryWorkerService,
        ],
    })
], ReportsModule);
export { ReportsModule };
//# sourceMappingURL=reports.module.js.map