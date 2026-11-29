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
import { Tenant } from "../../tenant/entities/tenant.entity.js";
let Doctor = class Doctor extends BaseEntity {
    tenantId;
    tenant;
    name;
    registrationNumber;
    specialization;
    phone;
    email;
    status;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], Doctor.prototype, "tenantId", void 0);
__decorate([
    ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "tenant_id" }),
    __metadata("design:type", Tenant)
], Doctor.prototype, "tenant", void 0);
__decorate([
    Column({ name: "name", type: "varchar", length: 200 }),
    __metadata("design:type", String)
], Doctor.prototype, "name", void 0);
__decorate([
    Column({ name: "registration_number", type: "varchar", length: 100, nullable: true }),
    __metadata("design:type", Object)
], Doctor.prototype, "registrationNumber", void 0);
__decorate([
    Column({ name: "specialization", type: "varchar", length: 150, nullable: true }),
    __metadata("design:type", Object)
], Doctor.prototype, "specialization", void 0);
__decorate([
    Column({ name: "phone", type: "varchar", length: 30, nullable: true }),
    __metadata("design:type", Object)
], Doctor.prototype, "phone", void 0);
__decorate([
    Column({ name: "email", type: "varchar", length: 255, nullable: true }),
    __metadata("design:type", Object)
], Doctor.prototype, "email", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" }),
    __metadata("design:type", String)
], Doctor.prototype, "status", void 0);
Doctor = __decorate([
    Entity("doctors"),
    Index("ix_doctors_tenant", ["tenantId"]),
    Index("ix_doctors_name", ["tenantId", "name"])
], Doctor);
export { Doctor };
//# sourceMappingURL=doctor.entity.js.map