var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { BaseEntity } from "../../database/entities/columns.js";
import { User } from "../../users/entities/user.entity.js";
import { Patient } from "./patient.entity.js";
let PatientDeliveryConsent = class PatientDeliveryConsent extends BaseEntity {
    tenantId;
    patientId;
    patient;
    channel;
    granted;
    recordedBy;
    recorder;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], PatientDeliveryConsent.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "patient_id", type: "uuid" }),
    __metadata("design:type", String)
], PatientDeliveryConsent.prototype, "patientId", void 0);
__decorate([
    ManyToOne(() => Patient, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "patient_id" }),
    __metadata("design:type", Patient)
], PatientDeliveryConsent.prototype, "patient", void 0);
__decorate([
    Column({ name: "channel", type: "varchar", length: 20 }),
    __metadata("design:type", String)
], PatientDeliveryConsent.prototype, "channel", void 0);
__decorate([
    Column({ name: "granted", type: "boolean" }),
    __metadata("design:type", Boolean)
], PatientDeliveryConsent.prototype, "granted", void 0);
__decorate([
    Column({ name: "recorded_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], PatientDeliveryConsent.prototype, "recordedBy", void 0);
__decorate([
    ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "recorded_by" }),
    __metadata("design:type", Object)
], PatientDeliveryConsent.prototype, "recorder", void 0);
PatientDeliveryConsent = __decorate([
    Entity("patient_delivery_consents"),
    Index("uq_patient_delivery_consents_patient_channel", ["patientId", "channel"], { unique: true }),
    Index("ix_patient_delivery_consents_tenant", ["tenantId"])
], PatientDeliveryConsent);
export { PatientDeliveryConsent };
//# sourceMappingURL=patient-delivery-consent.entity.js.map