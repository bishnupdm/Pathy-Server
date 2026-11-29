var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, } from "@nestjs/common";
import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import { VisitsService } from "../visits/visits.service.js";
import { SetConsentDto } from "../reports/dto/delivery.dto.js";
import { DeliveryConsentService } from "./delivery-consent.service.js";
import { PatientsService } from "./patients.service.js";
import { CreatePatientDto, PatientQueryDto, UpdatePatientDto } from "./dto/patient.dto.js";
let PatientsController = class PatientsController {
    patients;
    visits;
    constructor(patients, visits) {
        this.patients = patients;
        this.visits = visits;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.patients.list(tenant, query);
        return withMeta(rows, meta);
    }
    findOne(tenant, id) {
        return this.patients.findOne(tenant, id);
    }
    async history(tenant, id, query) {
        const patient = await this.patients.findOne(tenant, id);
        const { rows, meta } = await this.visits.list(tenant, {
            ...query,
            patientId: id,
            status: "ALL",
        });
        return withMeta({ patient, visits: rows }, meta);
    }
    create(tenant, dto) {
        return this.patients.create(tenant, dto);
    }
    update(tenant, id, dto) {
        return this.patients.update(tenant, id, dto);
    }
};
__decorate([
    RequirePermissions("patient:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, PatientQueryDto]),
    __metadata("design:returntype", Promise)
], PatientsController.prototype, "list", null);
__decorate([
    RequirePermissions("patient:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PatientsController.prototype, "findOne", null);
__decorate([
    RequirePermissions("patient:read", "visit:read"),
    Get(":id/history"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, PatientQueryDto]),
    __metadata("design:returntype", Promise)
], PatientsController.prototype, "history", null);
__decorate([
    RequirePermissions("patient:create"),
    Post(),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CreatePatientDto]),
    __metadata("design:returntype", void 0)
], PatientsController.prototype, "create", null);
__decorate([
    RequirePermissions("patient:update"),
    Patch(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, UpdatePatientDto]),
    __metadata("design:returntype", void 0)
], PatientsController.prototype, "update", null);
PatientsController = __decorate([
    Controller({ path: "patients", version: "1" }),
    __metadata("design:paramtypes", [PatientsService,
        VisitsService])
], PatientsController);
export { PatientsController };
let DeliveryConsentController = class DeliveryConsentController {
    consents;
    constructor(consents) {
        this.consents = consents;
    }
    find(tenant, id) {
        return this.consents.find(tenant, id);
    }
    set(tenant, id, dto) {
        return this.consents.set(tenant, id, dto.channel, dto.granted);
    }
};
__decorate([
    RequirePermissions("patient:read"),
    Get(":id/delivery-consent"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], DeliveryConsentController.prototype, "find", null);
__decorate([
    RequirePermissions("patient:update"),
    Put(":id/delivery-consent"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetConsentDto]),
    __metadata("design:returntype", void 0)
], DeliveryConsentController.prototype, "set", null);
DeliveryConsentController = __decorate([
    Controller({ path: "patients", version: "1" }),
    __metadata("design:paramtypes", [DeliveryConsentService])
], DeliveryConsentController);
export { DeliveryConsentController };
//# sourceMappingURL=patients.controller.js.map