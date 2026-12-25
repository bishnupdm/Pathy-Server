var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { ArrayUnique, IsArray, IsEmail, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength, } from "class-validator";
import { Transform } from "class-transformer";
import { ACCOUNT_STATUSES } from "../../database/entities/status.js";
import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
const trim = ({ value }) => (typeof value === "string" ? value.trim() : value);
const normalizeEmail = ({ value }) => typeof value === "string" ? value.trim().toLowerCase() : value;
export class MemberQueryDto extends PaginationQueryDto {
    status;
    branchId;
}
__decorate([
    IsOptional(),
    IsIn([...ACCOUNT_STATUSES, "ALL"]),
    __metadata("design:type", String)
], MemberQueryDto.prototype, "status", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], MemberQueryDto.prototype, "branchId", void 0);
export class InviteMemberDto {
    email;
    name;
    phone;
    password;
    permissions;
    branchIds;
}
__decorate([
    IsEmail(),
    MaxLength(255),
    Transform(normalizeEmail),
    __metadata("design:type", String)
], InviteMemberDto.prototype, "email", void 0);
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], InviteMemberDto.prototype, "name", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(30),
    Transform(trim),
    __metadata("design:type", String)
], InviteMemberDto.prototype, "phone", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MinLength(8),
    MaxLength(256),
    __metadata("design:type", String)
], InviteMemberDto.prototype, "password", void 0);
__decorate([
    IsOptional(),
    IsArray(),
    ArrayUnique(),
    IsString({ each: true }),
    MaxLength(100, { each: true }),
    __metadata("design:type", Array)
], InviteMemberDto.prototype, "permissions", void 0);
__decorate([
    IsOptional(),
    IsArray(),
    ArrayUnique(),
    IsUUID("4", { each: true }),
    __metadata("design:type", Array)
], InviteMemberDto.prototype, "branchIds", void 0);
export class UpdateMemberDto {
    name;
    phone;
}
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], UpdateMemberDto.prototype, "name", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(30),
    Transform(trim),
    __metadata("design:type", String)
], UpdateMemberDto.prototype, "phone", void 0);
export class SetMemberStatusDto {
    status;
}
__decorate([
    IsIn(ACCOUNT_STATUSES),
    __metadata("design:type", String)
], SetMemberStatusDto.prototype, "status", void 0);
export class SetMemberPermissionsDto {
    permissions;
}
__decorate([
    IsArray(),
    ArrayUnique(),
    IsString({ each: true }),
    MaxLength(100, { each: true }),
    __metadata("design:type", Array)
], SetMemberPermissionsDto.prototype, "permissions", void 0);
export class SetMemberBranchesDto {
    branchIds;
}
__decorate([
    IsArray(),
    ArrayUnique(),
    IsUUID("4", { each: true }),
    __metadata("design:type", Array)
], SetMemberBranchesDto.prototype, "branchIds", void 0);
//# sourceMappingURL=member.dto.js.map