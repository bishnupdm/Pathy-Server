import { Module } from "@nestjs/common";

import { NumberingModule } from "../numbering/numbering.module.js";
import { ReportsModule } from "../reports/reports.module.js";
import { VisitsModule } from "../visits/visits.module.js";
import { DeliveryConsentService } from "./delivery-consent.service.js";
import { DeliveryConsentController, PatientsController } from "./patients.controller.js";
import { PatientHistoryService } from "./patient-history.service.js";
import { PatientsService } from "./patients.service.js";

/**
 * Patient registration and search (docs/PHASES.md §13).
 *
 * Depends on `VisitsModule` for the history endpoint, and never the other
 * way round: `VisitsService` reaches the `Patient` entity through a
 * tenant-scoped repository rather than through this module, which is what
 * keeps the two from forming a cycle.
 *
 * Phase 12.3 added delivery consent here rather than to `ReportsModule`,
 * because consent is a property of the **person**: given once at the desk and
 * standing until they change it, not asked again per document. It is exported
 * for `DeliveryService`, which will not send on a channel nobody agreed to.
 */
@Module({
  imports: [NumberingModule, ReportsModule, VisitsModule],
  controllers: [PatientsController, DeliveryConsentController],
  providers: [PatientsService, PatientHistoryService, DeliveryConsentService],
  exports: [PatientsService, DeliveryConsentService],
})
export class PatientsModule {}
