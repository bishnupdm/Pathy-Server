var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Injectable } from "@nestjs/common";
import { DELIVERY_CHANNELS } from "../database/entities/status.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { PatientDeliveryConsent } from "./entities/patient-delivery-consent.entity.js";
import { Patient } from "./entities/patient.entity.js";
let DeliveryConsentService = class DeliveryConsentService {
    repositories;
    constructor(repositories) {
        this.repositories = repositories;
    }
    async find(context, patientId) {
        await this.repositories.for(Patient, context).assertOwns(patientId);
        const rows = await this.repositories
            .for(PatientDeliveryConsent, context)
            .find({ where: { patientId } });
        return DELIVERY_CHANNELS.map((channel) => {
            const row = rows.find((candidate) => candidate.channel === channel);
            return {
                channel,
                granted: row?.granted ?? false,
                recorded: row !== undefined,
                recordedBy: row?.recordedBy ?? null,
                updatedAt: row?.updatedAt ?? null,
            };
        });
    }
    async set(context, patientId, channel, granted) {
        await this.repositories.for(Patient, context).assertOwns(patientId);
        const consents = this.repositories.for(PatientDeliveryConsent, context);
        const existing = await consents.findOne({ where: { patientId, channel } });
        if (existing) {
            await consents.update({ id: existing.id }, { granted, recordedBy: context.userId });
        }
        else {
            await consents.save({ patientId, channel, granted, recordedBy: context.userId });
        }
        return this.find(context, patientId);
    }
};
DeliveryConsentService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory])
], DeliveryConsentService);
export { DeliveryConsentService };
//# sourceMappingURL=delivery-consent.service.js.map