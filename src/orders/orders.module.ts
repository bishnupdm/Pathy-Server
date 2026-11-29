import { Module } from "@nestjs/common";

import { NumberingModule } from "../numbering/numbering.module.js";
import { SamplesModule } from "../samples/samples.module.js";
import { OrdersController } from "./orders.controller.js";
import { OrdersService } from "./orders.service.js";

/**
 * Test and package ordering (docs/PHASES.md §14).
 *
 * Reaches the visit, patient, test and package entities through tenant-scoped
 * repositories rather than through their modules, so nothing here forms a
 * cycle with `VisitsModule` or `MasterDataModule`.
 *
 * `SamplesModule` is the one it does import, because placing an order is
 * what decides which specimens are required (docs/PHASES.md §16). The
 * dependency runs one way: samples reach orders through repositories, not
 * through this module.
 */
@Module({
  imports: [NumberingModule, SamplesModule],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
