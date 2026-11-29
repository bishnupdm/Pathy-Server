import { Module } from "@nestjs/common";

import { NumberingModule } from "../numbering/numbering.module.js";
import { VisitsController } from "./visits.controller.js";
import { VisitsService } from "./visits.service.js";

/**
 * Visits — the branch-level record of a patient's attendance
 * (docs/PHASES.md §13).
 *
 * Exports its service so the patient history endpoint can compose visits
 * into a patient's record without duplicating the branch-authorisation
 * rules that govern reading them.
 */
@Module({
  imports: [NumberingModule],
  controllers: [VisitsController],
  providers: [VisitsService],
  exports: [VisitsService],
})
export class VisitsModule {}
