import { Module } from "@nestjs/common";

import { DashboardController } from "./dashboard.controller.js";
import { DashboardService } from "./dashboard.service.js";

/**
 * Operational dashboards (docs/PHASES.md §25).
 *
 * Read-only and owns no tables: every figure is an aggregate over records
 * other modules already govern. That is why it holds no entities of its own
 * and imports no other module — it reaches its data through
 * `TenantRepositoryFactory`, the same way every other reader does.
 */
@Module({
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
