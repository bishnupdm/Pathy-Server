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
let Antibiotic = class Antibiotic extends BaseEntity {
    tenantId;
    tenant;
    name;
    code;
    antibioticClass;
    description;
    displayOrder;
    status;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], Antibiotic.prototype, "tenantId", void 0);
__decorate([
    ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "tenant_id" }),
    __metadata("design:type", Tenant)
], Antibiotic.prototype, "tenant", void 0);
__decorate([
    Column({ name: "name", type: "varchar", length: 200 }),
    __metadata("design:type", String)
], Antibiotic.prototype, "name", void 0);
__decorate([
    Column({ name: "code", type: "varchar", length: 50 }),
    __metadata("design:type", String)
], Antibiotic.prototype, "code", void 0);
__decorate([
    Column({ name: "antibiotic_class", type: "varchar", length: 100, nullable: true }),
    __metadata("design:type", Object)
], Antibiotic.prototype, "antibioticClass", void 0);
__decorate([
    Column({ name: "description", type: "text", nullable: true }),
    __metadata("design:type", Object)
], Antibiotic.prototype, "description", void 0);
__decorate([
    Column({ name: "display_order", type: "integer", default: 0 }),
    __metadata("design:type", Number)
], Antibiotic.prototype, "displayOrder", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" }),
    __metadata("design:type", String)
], Antibiotic.prototype, "status", void 0);
Antibiotic = __decorate([
    Entity("antibiotics"),
    Index("uq_antibiotics_tenant_code", ["tenantId", "code"], { unique: true }),
    Index("ix_antibiotics_tenant", ["tenantId"])
], Antibiotic);
export { Antibiotic };
//# sourceMappingURL=antibiotic.entity.js.map