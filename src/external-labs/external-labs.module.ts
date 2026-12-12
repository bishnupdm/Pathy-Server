import { Module } from "@nestjs/common";

import { MasterDataModule } from "../master-data/master-data.module.js";
import { NumberingModule } from "../numbering/numbering.module.js";
import { ExternalLaboratoriesController } from "./controllers/external-laboratories.controller.js";
import { ExternalTestMappingsController } from "./controllers/external-test-mappings.controller.js";
import {
  OrderItemReferralController,
  OrderReferralsController,
  ReferralsController,
  TestExternalOptionsController,
} from "./controllers/referrals.controller.js";
import { ExternalLaboratoriesService } from "./external-laboratories.service.js";
import { ExternalTestMappingsService } from "./external-test-mappings.service.js";
import { ReferralLifecycleService } from "./referral-lifecycle.service.js";
import { ReferralsService } from "./referrals.service.js";

/**
 * External laboratory management (docs/PHASES.md Phase 19).
 *
 * ## Why it imports almost nothing
 *
 * `MasterDataModule` for `CatalogueService`, so the laboratory master's
 * creation, retirement, uniqueness and delete-blocked messages are the ones
 * every other master already uses rather than a second set. `NumberingModule`
 * for the referral number, because `NumberingService` stays the only thing
 * that issues a business identifier.
 *
 * Everything else — orders, order items, samples, `sample_items`, tests,
 * patients, visits and the `order_item_results` view — is reached through
 * `TenantScopedRepository`. That is the choice `OrdersModule` and
 * `BillingModule` already make about each other, and it is what keeps this
 * module from forming a cycle with the five it reads from.
 *
 * In the other direction, nothing imports this module. The worklist and the
 * report document both need to know that a line was outsourced, and both
 * read `external_referrals` through a repository for the same reason —
 * importing this module into `ResultsModule` or `ReportsModule` would make a
 * cycle out of a read.
 *
 * ## What it deliberately does not touch
 *
 * No table owned by another module is written. `orders`, `order_items`,
 * `samples`, `invoices`, `payments` and all three result tables are read
 * only. An outsourced test produces an **ordinary result**, entered on the
 * ordinary sheet and moved by `ResultLifecycleService`, which is what makes
 * internal verification of an external finding true of the code rather than
 * a rule somebody remembers.
 */
@Module({
  imports: [MasterDataModule, NumberingModule],
  controllers: [
    ExternalLaboratoriesController,
    ExternalTestMappingsController,
    ReferralsController,
    OrderItemReferralController,
    OrderReferralsController,
    TestExternalOptionsController,
  ],
  providers: [
    ExternalLaboratoriesService,
    ExternalTestMappingsService,
    ReferralLifecycleService,
    ReferralsService,
  ],
  // Exported for the slices that attach to a referral: dispatch, result
  // receipt and cost reconciliation all move a referral and must do it
  // through the one service that owns the transitions.
  exports: [ReferralLifecycleService, ReferralsService, ExternalLaboratoriesService],
})
export class ExternalLabsModule {}
