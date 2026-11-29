import { Module } from "@nestjs/common";

import { MasterDataModule } from "../master-data/master-data.module.js";
import {
  OrderResultsController,
  ResultEntryController,
  ResultsController,
  WorklistController,
} from "./results.controller.js";
import { MicrobiologyController, NarrativeController } from "./discipline.controller.js";
import { MicrobiologyService } from "./microbiology.service.js";
import { NarrativeService } from "./narrative.service.js";
import { ResultLifecycleService } from "./result-lifecycle.service.js";
import { ResultsService } from "./results.service.js";
import { WorklistService } from "./worklist.service.js";

/**
 * Results, in all three disciplines (docs/PHASES.md Phases 11.2 to 11.5).
 *
 * Four services, split along the one seam that matters. `ResultsService`,
 * `MicrobiologyService` and `NarrativeService` each own what it means to
 * *state* a finding in their discipline — a number against a parameter, a
 * plate that has been read, an impression that has been written — and
 * `ResultLifecycleService` owns everything about how any of them then
 * moves. §17 calls that "one lifecycle, three result shapes", and this is
 * that sentence as a dependency graph.
 *
 * Imports `MasterDataModule` for the two services that decide what a value
 * means: `FormulaService`, the only thing in this system that evaluates a
 * calculated parameter, and `ReferenceRangesService`, the only thing that
 * decides which range applied to a patient on a date. Neither is
 * reimplemented here — a second evaluator is how two screens come to
 * disagree about one number. The organism, antibiotic and narrative-template
 * masters are reached through tenant-scoped repositories instead: they are
 * read as data rather than through behaviour, so importing a service for
 * them would buy nothing.
 *
 * Orders, order items and samples are reached through tenant-scoped
 * repositories rather than through their modules, so the dependency runs
 * one way only and no cycle forms.
 *
 * Nothing imports this module. `DashboardService` counts the verification
 * queue for itself rather than calling `WorklistService`: it owns no
 * tables, imports no module and reaches everything through
 * `TenantScopedRepository`, and that is the shape it keeps. The two
 * definitions are kept in step by `test/dashboard.spec.ts`, which asserts
 * the tile and the worklist agree.
 */
@Module({
  imports: [MasterDataModule],
  controllers: [
    ResultEntryController,
    ResultsController,
    OrderResultsController,
    MicrobiologyController,
    NarrativeController,
    WorklistController,
  ],
  providers: [
    ResultLifecycleService,
    ResultsService,
    MicrobiologyService,
    NarrativeService,
    WorklistService,
  ],
  exports: [ResultsService],
})
export class ResultsModule {}
