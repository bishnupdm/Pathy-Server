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
let Role = class Role extends BaseEntity {
    tenantId;
    tenant;
    name;
    description;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], Role.prototype, "tenantId", void 0);
__decorate([
    ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "tenant_id" }),
    __metadata("design:type", Tenant)
], Role.prototype, "tenant", void 0);
__decorate([
    Column({ name: "name", type: "varchar", length: 100 }),
    __metadata("design:type", String)
], Role.prototype, "name", void 0);
__decorate([
    Column({ name: "description", type: "text", nullable: true }),
    __metadata("design:type", Object)
], Role.prototype, "description", void 0);
Role = __decorate([
    Entity("roles"),
    Index("uq_roles_tenant_name", ["tenantId", "name"], { unique: true }),
    Index("ix_roles_tenant", ["tenantId"])
], Role);
export { Role };
//# sourceMappingURL=role.entity.js.map