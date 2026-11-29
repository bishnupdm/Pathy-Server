var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Column, Entity, Index } from "typeorm";
import { BaseEntity } from "../../database/entities/columns.js";
let MembershipRole = class MembershipRole extends BaseEntity {
    tenantId;
    membershipId;
    roleId;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], MembershipRole.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "membership_id", type: "uuid" }),
    __metadata("design:type", String)
], MembershipRole.prototype, "membershipId", void 0);
__decorate([
    Column({ name: "role_id", type: "uuid" }),
    __metadata("design:type", String)
], MembershipRole.prototype, "roleId", void 0);
MembershipRole = __decorate([
    Entity("membership_roles"),
    Index("uq_membership_roles_membership_role", ["membershipId", "roleId"], { unique: true }),
    Index("ix_membership_roles_role", ["roleId"]),
    Index("ix_membership_roles_tenant", ["tenantId"])
], MembershipRole);
export { MembershipRole };
//# sourceMappingURL=membership-role.entity.js.map