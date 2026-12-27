import { Module } from "@nestjs/common";

import { DocumentsModule } from "../documents/documents.module.js";
import { FilesModule } from "../files/files.module.js";
import { PdfModule } from "../pdf/pdf.module.js";
import { MasterDataModule } from "../master-data/master-data.module.js";
import { NumberingModule } from "../numbering/numbering.module.js";
import { CounterChannel } from "./delivery/counter.channel.js";
import { DELIVERY_CHANNELS_TOKEN } from "./delivery/delivery-channel.js";
import { DeliveryWorkerService } from "./delivery/delivery-worker.service.js";
import {
  DeliveriesController,
  ReportDeliveryController,
  ReportLinkController,
} from "./delivery/delivery.controller.js";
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
import {
  OrderReportController,
  ReportLifecycleController,
  ReportsController,
} from "./reports.controller.js";
import { ReportsService } from "./reports.service.js";

/**
 * Report rendering (docs/PHASES.md Phase 12.1).
 *
 * Imports `FilesModule` for two things a document needs: the branch's
 * report identity, and the letterhead and signature images it inlines.
 * Everything else — orders, results in all three disciplines, specimens —
 * is reached through tenant-scoped repositories, so this module depends on
 * one other and nothing depends on it.
 *
 * The renderer comes from `PdfModule`. It was bound here until §T.5 gave
 * the bill a document of its own: one Chromium is launched once and shared,
 * and a second binding would have meant a second browser on a machine sized
 * for one.
 *
 * Phase 12.2 added `ReportLifecycleService` and `NumberingModule` with it —
 * a report number comes from the same per-tenant counter every other
 * business identifier does, never from a second implementation.
 *
 * Phase 12.3 added delivery, and with it the first thing in this system that
 * runs outside a request: `DeliveryWorkerService` polls `report_deliveries`,
 * which is itself the queue. The three channels are bound as one array under
 * `DELIVERY_CHANNELS_TOKEN`, so adding SMS later is a fourth provider and a
 * value in `DELIVERY_CHANNELS` — not a `switch` anybody has to find.
 *
 * The register (`ReportRegisterService`) was added outside the phase plan by
 * explicit instruction, on the same footing as the bill document and the
 * bulk test import. It lives here because its subject is the report —
 * everything it reads, orders and results included, it reaches through
 * tenant-scoped repositories, so it adds no dependency edge to this module
 * and nothing depends on it.
 *
 * Consent lives in `PatientsModule`, because it is a property of the person
 * rather than of a document — and this module still imports nothing for it:
 * `DeliveryService` reads `patient_delivery_consents` through a tenant-scoped
 * repository, the same way it reads patients and orders.
 */
@Module({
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
    // Delivery (Phase 12.3).
    DeliveryService,
    DeliveryWorkerService,
    ReportLinkService,
    CounterChannel,
    EmailChannel,
    WhatsAppChannel,
    {
      // The channels, as one array. Both the service that offers them and
      // the worker that sends through them ask "which channel handles this",
      // and a list bound once here is what stops the answer being a `switch`
      // in two places.
      provide: DELIVERY_CHANNELS_TOKEN,
      useFactory: (counter: CounterChannel, email: EmailChannel, whatsapp: WhatsAppChannel) => [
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
export class ReportsModule {}
