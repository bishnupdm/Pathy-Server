import { Module } from "@nestjs/common";

import { BranchesController } from "./branches.controller.js";
import { BranchesService } from "./branches.service.js";

/**
 * Branch administration.
 *
 * Registers no entity of its own: `Branch` is already registered by
 * `TenantModule`, which is global, and every read and write here goes
 * through `TenantScopedRepository` from the global repository factory.
 */
@Module({
  controllers: [BranchesController],
  providers: [BranchesService],
})
export class BranchesModule {}
