import { Module } from "@nestjs/common";

import { NumberingModule } from "../numbering/numbering.module.js";
import { OrderSamplesController, SamplesController } from "./samples.controller.js";
import { SamplesService } from "./samples.service.js";

/**
 * Sample collection and processing (docs/PHASES.md §16).
 *
 * Reaches the order and order-item entities through tenant-scoped
 * repositories rather than through `OrdersModule`, so that the dependency
 * runs one way only: `OrdersModule` imports this one — order placement is
 * what plans a sample — and nothing here imports `OrdersModule` back.
 */
@Module({
  imports: [NumberingModule],
  controllers: [SamplesController, OrderSamplesController],
  providers: [SamplesService],
  exports: [SamplesService],
})
export class SamplesModule {}
