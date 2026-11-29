var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, } from "@nestjs/common";
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { Transform } from "class-transformer";
import { withMeta } from "../../common/http/api-response.js";
import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import { CatalogueService } from "../catalogue.service.js";
import { CatalogueQueryDto, SetStatusDto, trim } from "../dto/catalogue.dto.js";
import { Doctor } from "../../doctors/entities/doctor.entity.js";
class DoctorFieldsDto {
    registrationNumber;
    specialization;
    phone;
    email;
    status;
}
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(100),
    Transform(trim),
    __metadata("design:type", String)
], DoctorFieldsDto.prototype, "registrationNumber", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(150),
    Transform(trim),
    __metadata("design:type", String)
], DoctorFieldsDto.prototype, "specialization", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(30),
    Transform(trim),
    __metadata("design:type", String)
], DoctorFieldsDto.prototype, "phone", void 0);
__decorate([
    IsOptional(),
    IsEmail(),
    MaxLength(255),
    Transform(trim),
    __metadata("design:type", String)
], DoctorFieldsDto.prototype, "email", void 0);
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], DoctorFieldsDto.prototype, "status", void 0);
export class CreateDoctorDto extends DoctorFieldsDto {
    name;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], CreateDoctorDto.prototype, "name", void 0);
export class UpdateDoctorDto extends DoctorFieldsDto {
    name;
}
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], UpdateDoctorDto.prototype, "name", void 0);
let DoctorsController = class DoctorsController {
    catalogue;
    constructor(catalogue) {
        this.catalogue = catalogue;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.catalogue.list(Doctor, tenant, query, {
            searchFields: ["name", "registrationNumber"],
        });
        return withMeta(rows, meta);
    }
    findOne(tenant, id) {
        return this.catalogue.findOne(Doctor, tenant, id);
    }
    create(tenant, dto) {
        return this.catalogue.create(Doctor, tenant, { ...dto });
    }
    update(tenant, id, dto) {
        return this.catalogue.update(Doctor, tenant, id, { ...dto });
    }
    setStatus(tenant, id, dto) {
        return this.catalogue.setStatus(Doctor, tenant, id, dto.status);
    }
    async remove(tenant, id) {
        await this.catalogue.remove(Doctor, tenant, id);
        return { deleted: true };
    }
};
__decorate([
    RequirePermissions("doctor:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CatalogueQueryDto]),
    __metadata("design:returntype", Promise)
], DoctorsController.prototype, "list", null);
__decorate([
    RequirePermissions("doctor:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], DoctorsController.prototype, "findOne", null);
__decorate([
    RequirePermissions("doctor:manage"),
    Post(),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CreateDoctorDto]),
    __metadata("design:returntype", void 0)
], DoctorsController.prototype, "create", null);
__decorate([
    RequirePermissions("doctor:manage"),
    Patch(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, UpdateDoctorDto]),
    __metadata("design:returntype", void 0)
], DoctorsController.prototype, "update", null);
__decorate([
    RequirePermissions("doctor:manage"),
    Put(":id/status"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetStatusDto]),
    __metadata("design:returntype", void 0)
], DoctorsController.prototype, "setStatus", null);
__decorate([
    RequirePermissions("doctor:manage"),
    Delete(":id"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], DoctorsController.prototype, "remove", null);
DoctorsController = __decorate([
    Controller({ path: "doctors", version: "1" }),
    __metadata("design:paramtypes", [CatalogueService])
], DoctorsController);
export { DoctorsController };
//# sourceMappingURL=doctors.controller.js.map