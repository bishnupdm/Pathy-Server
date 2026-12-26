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

/**
 * Root module — the backend foundation (docs/PHASES.md §7).
 *
 * Configuration, the database connection and the cross-cutting HTTP layer
 * (correlation ids, logging, validation, response and error envelopes,
 * health). No business logic lives here.
 *
 * `FeaturesModule` is global and sits before the business modules: it answers
 * what this *deployment* is entitled to run, which `RequestContextGuard`
 * consults last and any controller may declare with `@RequiresFeature`. It is
 * not a permission — no role grants a feature (see `common/features/feature.ts`).
 *
 * `AuthModule` and `TenantModule` each bind a global guard, so every route is
 * default-deny twice over: it requires a valid session, and it requires an
 * active tenant unless it says otherwise, and the permissions a route
 * declares. Remaining business modules arrive in their own phases — the
 * laboratory modules listed in docs/ARCHITECTURE.md §4.
 *
 * `BranchesModule` and `MembersModule` are the administration half of the
 * authority model Phases 4 and 5 built the enforcement half of: branches and
 * memberships were readable by the request pipeline from the start and
 * writable only by a development script. `MembersModule` imports `AuthModule`
 * for `PasswordService` and reaches `RolesService` through the global
 * `RolesModule`, so role assignment has one implementation rather than two.
 *
 * `PatientsModule` imports `VisitsModule` rather than the reverse, so the
 * patient history endpoint composes visits without the two forming a cycle.
 * `BillingModule` and `OrdersModule` import neither each other's module: each
 * reaches the other's entity through a tenant-scoped repository, so an
 * invoice can read the order it bills and an order can tell whether it has
 * been invoiced, without a cycle between them.
 *
 * `OrdersModule` imports `SamplesModule` and not the reverse: placing an
 * order is what plans the specimens it needs, while samples reach orders
 * through repositories.
 *
 * `ResultsModule` imports `MasterDataModule` for the two services that
 * decide what a value means — `FormulaService` and `ReferenceRangesService`
 * — and reaches orders, order items and samples through repositories, so it
 * adds no cycle. Nothing imports it back.
 *
 * `ExternalLabsModule` (Phase 19) imports `MasterDataModule` for
 * `CatalogueService` and `NumberingModule` for the referral number, and
 * reaches orders, order items, samples, patients, visits and the
 * `order_item_results` view through repositories — so it adds no cycle, and
 * nothing imports it back. It writes no table any other module owns: an
 * outsourced test produces an ordinary result, moved by
 * `ResultLifecycleService` like any other.
 *
 * `DashboardModule` is last and imports nothing. It owns no tables and only
 * aggregates records the modules above govern, reaching them through
 * tenant-scoped repositories — so it depends on no module and nothing
 * depends on it.
 */
@Module({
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
export class AppModule {}
