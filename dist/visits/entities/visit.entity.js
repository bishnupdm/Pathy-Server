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
import { BaseEntity, VERSION_COLUMN } from "../../database/entities/columns.js";
import { Doctor } from "../../doctors/entities/doctor.entity.js";
import { Patient } from "../../patients/entities/patient.entity.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";
let Visit = class Visit extends BaseEntity {
    tenantId;
    tenant;
    branchId;
    branch;
    patientId;
    patient;
    doctorId;
    doctor;
    visitNumber;
    visitDate;
    status;
    notes;
    createdBy;
    version;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], Visit.prototype, "tenantId", void 0);
__decorate([
    ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "tenant_id" }),
    __metadata("design:type", Tenant)
], Visit.prototype, "tenant", void 0);
__decorate([
    Column({ name: "branch_id", type: "uuid" }),
    __metadata("design:type", String)
], Visit.prototype, "branchId", void 0);
__decorate([
    ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "branch_id" }),
    __metadata("design:type", Branch)
], Visit.prototype, "branch", void 0);
__decorate([
    Column({ name: "patient_id", type: "uuid" }),
    __metadata("design:type", String)
], Visit.prototype, "patientId", void 0);
__decorate([
    ManyToOne(() => Patient, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "patient_id" }),
    __metadata("design:type", Patient)
], Visit.prototype, "patient", void 0);
__decorate([
    Column({ name: "doctor_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Visit.prototype, "doctorId", void 0);
__decorate([
    ManyToOne(() => Doctor, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "doctor_id" }),
    __metadata("design:type", Object)
], Visit.prototype, "doctor", void 0);
__decorate([
    Column({ name: "visit_number", type: "varchar", length: 50 }),
    __metadata("design:type", String)
], Visit.prototype, "visitNumber", void 0);
__decorate([
    Column({ name: "visit_date", type: "timestamptz" }),
    __metadata("design:type", Date)
], Visit.prototype, "visitDate", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "OPEN" }),
    __metadata("design:type", String)
], Visit.prototype, "status", void 0);
__decorate([
    Column({ name: "notes", type: "text", nullable: true }),
    __metadata("design:type", Object)
], Visit.prototype, "notes", void 0);
__decorate([
    Column({ name: "created_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Visit.prototype, "createdBy", void 0);
__decorate([
    Column(VERSION_COLUMN),
    __metadata("design:type", Number)
], Visit.prototype, "version", void 0);
Visit = __decorate([
    Entity("visits"),
    Index("uq_visits_tenant_branch_number", ["tenantId", "branchId", "visitNumber"], { unique: true }),
    Index("ix_visits_tenant", ["tenantId"]),
    Index("ix_visits_patient", ["tenantId", "patientId"]),
    Index("ix_visits_branch_date", ["tenantId", "branchId", "visitDate"])
], Visit);
export { Visit };
//# sourceMappingURL=visit.entity.js.map