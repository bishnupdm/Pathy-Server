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
let BranchMembership = class BranchMembership extends BaseEntity {
    tenantId;
    membershipId;
    branchId;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], BranchMembership.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "membership_id", type: "uuid" }),
    __metadata("design:type", String)
], BranchMembership.prototype, "membershipId", void 0);
__decorate([
    Column({ name: "branch_id", type: "uuid" }),
    __metadata("design:type", String)
], BranchMembership.prototype, "branchId", void 0);
BranchMembership = __decorate([
    Entity("branch_memberships"),
    Index("uq_branch_memberships_membership_branch", ["membershipId", "branchId"], { unique: true }),
    Index("ix_branch_memberships_branch", ["branchId"]),
    Index("ix_branch_memberships_tenant", ["tenantId"])
], BranchMembership);
export { BranchMembership };
//# sourceMappingURL=branch-membership.entity.js.map