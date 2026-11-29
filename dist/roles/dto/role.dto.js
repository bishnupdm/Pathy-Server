var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { ArrayUnique, IsArray, IsOptional, IsString, IsUUID, MaxLength, MinLength, } from "class-validator";
import { Transform } from "class-transformer";
const trim = ({ value }) => (typeof value === "string" ? value.trim() : value);
export class CreateRoleDto {
    name;
    description;
    permissions;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(100),
    Transform(trim),
    __metadata("design:type", String)
], CreateRoleDto.prototype, "name", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], CreateRoleDto.prototype, "description", void 0);
__decorate([
    IsOptional(),
    IsArray(),
    ArrayUnique(),
    IsString({ each: true }),
    __metadata("design:type", Array)
], CreateRoleDto.prototype, "permissions", void 0);
export class UpdateRoleDto {
    name;
    description;
}
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(100),
    Transform(trim),
    __metadata("design:type", String)
], UpdateRoleDto.prototype, "name", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], UpdateRoleDto.prototype, "description", void 0);
export class SetRolePermissionsDto {
    permissions;
}
__decorate([
    IsArray(),
    ArrayUnique(),
    IsString({ each: true }),
    __metadata("design:type", Array)
], SetRolePermissionsDto.prototype, "permissions", void 0);
export class SetMembershipRolesDto {
    roleIds;
}
__decorate([
    IsArray(),
    ArrayUnique(),
    IsUUID("4", { each: true }),
    __metadata("design:type", Array)
], SetMembershipRolesDto.prototype, "roleIds", void 0);
//# sourceMappingURL=role.dto.js.map