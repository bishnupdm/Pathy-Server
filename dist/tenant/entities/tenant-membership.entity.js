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
import { Tenant } from "./tenant.entity.js";
let TenantMembership = class TenantMembership extends BaseEntity {
    tenantId;
    tenant;
    userId;
    user;
    status;
    isOwner;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], TenantMembership.prototype, "tenantId", void 0);
__decorate([
    ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "tenant_id" }),
    __metadata("design:type", Tenant)
], TenantMembership.prototype, "tenant", void 0);
__decorate([
    Column({ name: "user_id", type: "uuid" }),
    __metadata("design:type", String)
], TenantMembership.prototype, "userId", void 0);
__decorate([
    ManyToOne(() => User, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "user_id" }),
    __metadata("design:type", User)
], TenantMembership.prototype, "user", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" }),
    __metadata("design:type", String)
], TenantMembership.prototype, "status", void 0);
__decorate([
    Column({ name: "is_owner", type: "boolean", default: false }),
    __metadata("design:type", Boolean)
], TenantMembership.prototype, "isOwner", void 0);
TenantMembership = __decorate([
    Entity("tenant_memberships"),
    Index("uq_tenant_memberships_tenant_user", ["tenantId", "userId"], { unique: true }),
    Index("ix_tenant_memberships_user", ["userId"])
], TenantMembership);
export { TenantMembership };
//# sourceMappingURL=tenant-membership.entity.js.map