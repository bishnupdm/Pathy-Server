var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Module } from "@nestjs/common";
import { AuditModule } from "./audit/audit.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { BillingModule } from "./billing/billing.module.js";
import { BranchesModule } from "./branch/branches.module.js";
import { AlertsModule } from "./common/alerts/alerts.module.js";
import { CommonModule } from "./common/common.module.js";
import { MembersModule } from "./members/members.module.js";
import { DashboardModule } from "./dashboard/dashboard.module.js";
import { appConfigModule } from "./config/configuration.js";
import { DatabaseModule } from "./database/database.module.js";
import { ExternalLabsModule } from "./external-labs/external-labs.module.js";
import { FeaturesModule } from "./common/features/features.module.js";
import { FilesModule } from "./files/files.module.js";
import { MasterDataModule } from "./master-data/master-data.module.js";
import { NumberingModule } from "./numbering/numbering.module.js";
import { OrdersModule } from "./orders/orders.module.js";
import { BusinessModule } from "./business/business.module.js";
import { ExpensesModule } from "./expenses/expenses.module.js";
import { PatientsModule } from "./patients/patients.module.js";
import { DocumentsModule } from "./documents/documents.module.js";
import { PlatformModule } from "./platform/platform.module.js";
import { ReportsModule } from "./reports/reports.module.js";
import { ResultsModule } from "./results/results.module.js";
import { RolesModule } from "./roles/roles.module.js";
import { SamplesModule } from "./samples/samples.module.js";
import { TenantModule } from "./tenant/tenant.module.js";
import { VisitsModule } from "./visits/visits.module.js";
let AppModule = class AppModule {
};
AppModule = __decorate([
    Module({
        imports: [
            appConfigModule,
            DatabaseModule,
            AlertsModule,
            CommonModule,
            AuditModule,
            FeaturesModule,
            RolesModule,
            TenantModule,
            AuthModule,
            BranchesModule,
            MembersModule,
            MasterDataModule,
            NumberingModule,
            VisitsModule,
            PatientsModule,
            SamplesModule,
            OrdersModule,
            BillingModule,
            ResultsModule,
            FilesModule,
            ReportsModule,
            DocumentsModule,
            ExternalLabsModule,
            ExpensesModule,
            BusinessModule,
            DashboardModule,
            PlatformModule,
        ],
    })
], AppModule);
export { AppModule };
//# sourceMappingURL=app.module.js.map