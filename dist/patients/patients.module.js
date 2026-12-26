var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Module } from "@nestjs/common";
import { NumberingModule } from "../numbering/numbering.module.js";
import { ReportsModule } from "../reports/reports.module.js";
import { VisitsModule } from "../visits/visits.module.js";
import { DeliveryConsentService } from "./delivery-consent.service.js";
import { DeliveryConsentController, PatientsController } from "./patients.controller.js";
import { PatientHistoryService } from "./patient-history.service.js";
import { PatientsService } from "./patients.service.js";
let PatientsModule = class PatientsModule {
};
PatientsModule = __decorate([
    Module({
        imports: [NumberingModule, ReportsModule, VisitsModule],
        controllers: [PatientsController, DeliveryConsentController],
        providers: [PatientsService, PatientHistoryService, DeliveryConsentService],
        exports: [PatientsService, DeliveryConsentService],
    })
], PatientsModule);
export { PatientsModule };
//# sourceMappingURL=patients.module.js.map