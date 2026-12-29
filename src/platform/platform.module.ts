import { Module } from "@nestjs/common";

import { JwtModule } from "@nestjs/jwt";

import { AuthModule } from "../auth/auth.module.js";
import { FilesModule } from "../files/files.module.js";
import { MasterDataModule } from "../master-data/master-data.module.js";
import { PdfModule } from "../pdf/pdf.module.js";
import { ReportsModule } from "../reports/reports.module.js";
import {
  AccountAgreementsController,
  AccountCrashesController,
  AccountDataController,
  AccountNoticesController,
  AccountPlanController,
  AccountTicketsController,
} from "./account.controllers.js";
import { AgreementsService } from "./agreements.service.js";
import { AnnouncementsService } from "./announcements.service.js";
import { ChargesService } from "./billing/charges.service.js";
import { PlatformInvoicesService } from "./billing/invoices.service.js";
import { PAYMENT_PROVIDER } from "./billing/payment-provider.js";
import { PlanViewService } from "./billing/plan-view.service.js";
import { PlansService } from "./billing/plans.service.js";
import { PlatformEmailsService } from "./billing/platform-emails.service.js";
import { RazorpayProvider } from "./billing/razorpay.provider.js";
import { RemindersService } from "./billing/reminders.service.js";
import { PlatformSettingsService } from "./billing/settings.service.js";
import { ErrorsService } from "./errors.service.js";
import { LaboratoriesService } from "./laboratories.service.js";
import { ClosingService } from "./leaving/closing.service.js";
import { ExportsService } from "./leaving/exports.service.js";
import {
  MasterItemsController,
  MasterListsController,
  MasterTestsController,
} from "./master-data/master-data.controllers.js";
import { MasterDataService } from "./master-data/master-data.service.js";
import { MasterListsService } from "./master-data/master-lists.service.js";
import { MetricsService } from "./metrics.service.js";
import { NoticesService } from "./notices.service.js";
import { OperatorAccountService } from "./operator-account.service.js";
import { OperatorGuard } from "./operator.guard.js";
import { OperatorsService } from "./operators.service.js";
import {
  PlatformAccountController,
  PlatformAgreementsController,
  PlatformAnnouncementsController,
  PlatformErrorsController,
  PlatformInvitationsController,
  PlatformLaboratoriesController,
  PlatformLogController,
  PlatformMetricsController,
  PlatformSessionController,
  PlatformTeamController,
  PlatformTicketsController,
} from "./platform.controllers.js";
import {
  PlatformInvoicesController,
  PlatformLaboratoryPlanController,
  PlatformPlansController,
  PlatformSettingsController,
} from "./platform-billing.controllers.js";
import { PlatformLogService } from "./platform-log.service.js";
import { PlatformWorkerService } from "./platform-worker.service.js";
import {
  ExportDownloadController,
  JobsController,
  PaymentWebhookController,
  PublicLegalController,
  PublicPlansController,
} from "./public.controllers.js";
import { SignupsController } from "./signups.controller.js";
import { SignupsService } from "./signups.service.js";
import { SsoService } from "./sso.service.js";
import { TeamService } from "./team.service.js";
import { TicketsService } from "./tickets.service.js";

/**
 * Selling the system rather than using it (docs/SAAS_PLAN.md).
 *
 * No laboratory module imports this one.
 */
@Module({
  // Its own `JwtService`, holding no key: it only reads what a provider signed.
  imports: [
    AuthModule,
    FilesModule,
    JwtModule.register({}),
    MasterDataModule,
    PdfModule,
    ReportsModule,
  ],
  controllers: [
    SignupsController,
    PublicPlansController,
    PaymentWebhookController,
    JobsController,
    ExportDownloadController,
    PublicLegalController,
    AccountPlanController,
    AccountAgreementsController,
    AccountDataController,
    AccountNoticesController,
    AccountTicketsController,
    AccountCrashesController,
    PlatformSessionController,
    PlatformAccountController,
    PlatformTeamController,
    PlatformLaboratoriesController,
    MasterListsController,
    MasterTestsController,
    MasterItemsController,
    PlatformInvitationsController,
    PlatformErrorsController,
    PlatformTicketsController,
    PlatformAnnouncementsController,
    PlatformAgreementsController,
    PlatformLogController,
    PlatformMetricsController,
    PlatformSettingsController,
    PlatformPlansController,
    PlatformInvoicesController,
    PlatformLaboratoryPlanController,
  ],
  providers: [
    PlatformLogService,
    OperatorsService,
    OperatorAccountService,
    OperatorGuard,
    SsoService,
    TeamService,
    AgreementsService,
    AnnouncementsService,
    NoticesService,
    SignupsService,
    LaboratoriesService,
    MasterDataService,
    MasterListsService,
    MetricsService,
    ErrorsService,
    TicketsService,
    PlatformSettingsService,
    PlansService,
    PlatformEmailsService,
    ChargesService,
    PlatformInvoicesService,
    PlanViewService,
    RemindersService,
    ExportsService,
    ClosingService,
    PlatformWorkerService,
    // Another payment company is another class here (`PaymentProvider`).
    { provide: PAYMENT_PROVIDER, useClass: RazorpayProvider },
  ],
})
export class PlatformModule {}
