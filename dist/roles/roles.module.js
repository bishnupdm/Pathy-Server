var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Global, Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { MembershipPermission } from "./entities/membership-permission.entity.js";
import { MembershipRole } from "./entities/membership-role.entity.js";
import { Permission } from "./entities/permission.entity.js";
import { Role } from "./entities/role.entity.js";
import { RolePermission } from "./entities/role-permission.entity.js";
import { PermissionGuard } from "./guards/permission.guard.js";
import { PermissionService } from "./permission.service.js";
import { PermissionsController } from "./permissions.controller.js";
import { RolesController } from "./roles.controller.js";
import { RolesService } from "./roles.service.js";
import { TenantMembership } from "../tenant/entities/tenant-membership.entity.js";
let RolesModule = class RolesModule {
};
RolesModule = __decorate([
    Global(),
    Module({
        imports: [
            TypeOrmModule.forFeature([
                Role,
                Permission,
                RolePermission,
                MembershipRole,
                MembershipPermission,
                TenantMembership,
            ]),
        ],
        controllers: [RolesController, PermissionsController],
        providers: [PermissionService, RolesService, PermissionGuard],
        exports: [PermissionService, RolesService, PermissionGuard],
    })
], RolesModule);
export { RolesModule };
//# sourceMappingURL=roles.module.js.map