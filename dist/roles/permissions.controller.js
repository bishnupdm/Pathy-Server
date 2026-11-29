var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Controller, Get } from "@nestjs/common";
import { RequirePermissions } from "./decorators/require-permissions.decorator.js";
import { RolesService } from "./roles.service.js";
let PermissionsController = class PermissionsController {
    rolesService;
    constructor(rolesService) {
        this.rolesService = rolesService;
    }
    async list() {
        const permissions = await this.rolesService.catalogue();
        return {
            permissions: permissions.map((permission) => ({
                code: permission.code,
                description: permission.description,
            })),
        };
    }
};
__decorate([
    RequirePermissions("role:read"),
    Get(),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], PermissionsController.prototype, "list", null);
PermissionsController = __decorate([
    Controller({ path: "permissions", version: "1" }),
    __metadata("design:paramtypes", [RolesService])
], PermissionsController);
export { PermissionsController };
//# sourceMappingURL=permissions.controller.js.map