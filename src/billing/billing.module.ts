import { Module } from "@nestjs/common";

import { NumberingModule } from "../numbering/numbering.module.js";
import { InvoicesController, PaymentsController } from "./billing.controller.js";
import { BillingService } from "./billing.service.js";

/**
 * Invoicing and payment (docs/PHASES.md §15).
 *
 * Reaches the order entity through a tenant-scoped repository rather than
 * through `OrdersModule`, so the two do not form a cycle — `OrdersService`
 * needs to know whether an order has been invoiced before it lets anyone
 * change its money.
 */
@Module({
  imports: [NumberingModule],
  controllers: [InvoicesController, PaymentsController],
  providers: [BillingService],
  exports: [BillingService],
})
export class BillingModule {}
