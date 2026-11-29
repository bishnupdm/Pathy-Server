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
let RolePermission = class RolePermission extends BaseEntity {
    roleId;
    permissionId;
};
__decorate([
    Column({ name: "role_id", type: "uuid" }),
    __metadata("design:type", String)
], RolePermission.prototype, "roleId", void 0);
__decorate([
    Column({ name: "permission_id", type: "uuid" }),
    __metadata("design:type", String)
], RolePermission.prototype, "permissionId", void 0);
RolePermission = __decorate([
    Entity("role_permissions"),
    Index("uq_role_permissions_role_permission", ["roleId", "permissionId"], { unique: true }),
    Index("ix_role_permissions_permission", ["permissionId"])
], RolePermission);
export { RolePermission };
//# sourceMappingURL=role-permission.entity.js.map