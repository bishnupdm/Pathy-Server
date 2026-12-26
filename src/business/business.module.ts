import { Module } from "@nestjs/common";

import { OrdersModule } from "../orders/orders.module.js";
import { BusinessController } from "./business.controller.js";
import { BusinessService } from "./business.service.js";

/**
 * Business figures (docs/UI_IMPLEMENTATION_PLAN.md §AZ). Owns no table.
 *
 * Imports `OrdersModule` for the cases list's filters, so that a doctor's
 * figures and that doctor's cases are one set.
 */
@Module({
  imports: [OrdersModule],
  controllers: [BusinessController],
  providers: [BusinessService],
})
export class BusinessModule {}
