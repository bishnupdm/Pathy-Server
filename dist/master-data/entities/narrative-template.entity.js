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
let NarrativeTemplate = class NarrativeTemplate extends BaseEntity {
    tenantId;
    tenant;
    sampleTypeId;
    name;
    code;
    grossDescription;
    microscopy;
    impression;
    note;
    description;
    status;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], NarrativeTemplate.prototype, "tenantId", void 0);
__decorate([
    ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "tenant_id" }),
    __metadata("design:type", Tenant)
], NarrativeTemplate.prototype, "tenant", void 0);
__decorate([
    Column({ name: "sample_type_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], NarrativeTemplate.prototype, "sampleTypeId", void 0);
__decorate([
    Column({ name: "name", type: "varchar", length: 200 }),
    __metadata("design:type", String)
], NarrativeTemplate.prototype, "name", void 0);
__decorate([
    Column({ name: "code", type: "varchar", length: 50 }),
    __metadata("design:type", String)
], NarrativeTemplate.prototype, "code", void 0);
__decorate([
    Column({ name: "gross_description", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeTemplate.prototype, "grossDescription", void 0);
__decorate([
    Column({ name: "microscopy", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeTemplate.prototype, "microscopy", void 0);
__decorate([
    Column({ name: "impression", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeTemplate.prototype, "impression", void 0);
__decorate([
    Column({ name: "note", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeTemplate.prototype, "note", void 0);
__decorate([
    Column({ name: "description", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeTemplate.prototype, "description", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" }),
    __metadata("design:type", String)
], NarrativeTemplate.prototype, "status", void 0);
NarrativeTemplate = __decorate([
    Entity("narrative_templates"),
    Index("uq_narrative_templates_tenant_code", ["tenantId", "code"], { unique: true }),
    Index("ix_narrative_templates_tenant", ["tenantId"]),
    Index("ix_narrative_templates_sample_type", ["tenantId", "sampleTypeId"])
], NarrativeTemplate);
export { NarrativeTemplate };
//# sourceMappingURL=narrative-template.entity.js.map