var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Transform, Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength, } from "class-validator";
import { RECORD_STATUSES } from "../../database/entities/status.js";
const trim = ({ value }) => (typeof value === "string" ? value.trim() : value);
const trimToNull = ({ value }) => {
    if (typeof value !== "string")
        return value;
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
};
export class UpdateReportIdentityDto {
    legalName;
    accreditationNumber;
    address;
    phone;
    email;
    reportFooter;
}
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(200),
    Transform(trimToNull),
    __metadata("design:type", Object)
], UpdateReportIdentityDto.prototype, "legalName", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(100),
    Transform(trimToNull),
    __metadata("design:type", Object)
], UpdateReportIdentityDto.prototype, "accreditationNumber", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], UpdateReportIdentityDto.prototype, "address", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(30),
    Transform(trimToNull),
    __metadata("design:type", Object)
], UpdateReportIdentityDto.prototype, "phone", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(255),
    Transform(trimToNull),
    __metadata("design:type", Object)
], UpdateReportIdentityDto.prototype, "email", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(4000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], UpdateReportIdentityDto.prototype, "reportFooter", void 0);
export class CreateSignatoryDto {
    name;
    designation;
    registrationNumber;
    userId;
    displayOrder;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], CreateSignatoryDto.prototype, "name", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(200),
    Transform(trimToNull),
    __metadata("design:type", Object)
], CreateSignatoryDto.prototype, "designation", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(100),
    Transform(trimToNull),
    __metadata("design:type", Object)
], CreateSignatoryDto.prototype, "registrationNumber", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", Object)
], CreateSignatoryDto.prototype, "userId", void 0);
__decorate([
    IsOptional(),
    Type(() => Number),
    IsInt(),
    Min(0),
    __metadata("design:type", Number)
], CreateSignatoryDto.prototype, "displayOrder", void 0);
export class UpdateSignatoryDto extends CreateSignatoryDto {
    status;
}
__decorate([
    IsOptional(),
    IsIn([...RECORD_STATUSES]),
    __metadata("design:type", String)
], UpdateSignatoryDto.prototype, "status", void 0);
//# sourceMappingURL=report-identity.dto.js.map