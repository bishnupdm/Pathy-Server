var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Column, DeleteDateColumn, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { BaseEntity, VERSION_COLUMN } from "../../database/entities/columns.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";
let Patient = class Patient extends BaseEntity {
    tenantId;
    tenant;
    patientCode;
    firstName;
    lastName;
    dateOfBirth;
    dobIsEstimated;
    gender;
    phone;
    email;
    address;
    bloodGroup;
    version;
    deletedAt;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], Patient.prototype, "tenantId", void 0);
__decorate([
    ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "tenant_id" }),
    __metadata("design:type", Tenant)
], Patient.prototype, "tenant", void 0);
__decorate([
    Column({ name: "patient_code", type: "varchar", length: 50 }),
    __metadata("design:type", String)
], Patient.prototype, "patientCode", void 0);
__decorate([
    Column({ name: "first_name", type: "varchar", length: 100 }),
    __metadata("design:type", String)
], Patient.prototype, "firstName", void 0);
__decorate([
    Column({ name: "last_name", type: "varchar", length: 100, nullable: true }),
    __metadata("design:type", Object)
], Patient.prototype, "lastName", void 0);
__decorate([
    Column({ name: "date_of_birth", type: "date", nullable: true }),
    __metadata("design:type", Object)
], Patient.prototype, "dateOfBirth", void 0);
__decorate([
    Column({ name: "dob_is_estimated", type: "boolean", default: false }),
    __metadata("design:type", Boolean)
], Patient.prototype, "dobIsEstimated", void 0);
__decorate([
    Column({ name: "gender", type: "varchar", length: 10 }),
    __metadata("design:type", String)
], Patient.prototype, "gender", void 0);
__decorate([
    Column({ name: "phone", type: "varchar", length: 30, nullable: true }),
    __metadata("design:type", Object)
], Patient.prototype, "phone", void 0);
__decorate([
    Column({ name: "email", type: "varchar", length: 255, nullable: true }),
    __metadata("design:type", Object)
], Patient.prototype, "email", void 0);
__decorate([
    Column({ name: "address", type: "text", nullable: true }),
    __metadata("design:type", Object)
], Patient.prototype, "address", void 0);
__decorate([
    Column({ name: "blood_group", type: "varchar", length: 5, nullable: true }),
    __metadata("design:type", Object)
], Patient.prototype, "bloodGroup", void 0);
__decorate([
    Column(VERSION_COLUMN),
    __metadata("design:type", Number)
], Patient.prototype, "version", void 0);
__decorate([
    DeleteDateColumn({ name: "deleted_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], Patient.prototype, "deletedAt", void 0);
Patient = __decorate([
    Entity("patients"),
    Index("uq_patients_tenant_code", ["tenantId", "patientCode"], { unique: true }),
    Index("ix_patients_tenant", ["tenantId"]),
    Index("ix_patients_phone", ["tenantId", "phone"])
], Patient);
export { Patient };
//# sourceMappingURL=patient.entity.js.map