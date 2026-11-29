var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { ArrayUnique, IsArray, IsNumberString, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, IsIn, } from "class-validator";
import { Transform } from "class-transformer";
import { CODE_MESSAGE, CODE_PATTERN, trim, upper } from "./catalogue.dto.js";
export class CreatePackageDto {
    name;
    code;
    description;
    price;
    status;
    testIds;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], CreatePackageDto.prototype, "name", void 0);
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(50),
    Matches(CODE_PATTERN, { message: CODE_MESSAGE }),
    Transform(upper),
    __metadata("design:type", String)
], CreatePackageDto.prototype, "code", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], CreatePackageDto.prototype, "description", void 0);
__decorate([
    IsOptional(),
    IsNumberString({}, { message: "price must be a decimal amount" }),
    __metadata("design:type", String)
], CreatePackageDto.prototype, "price", void 0);
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], CreatePackageDto.prototype, "status", void 0);
__decorate([
    IsOptional(),
    IsArray(),
    ArrayUnique(),
    IsUUID("4", { each: true }),
    __metadata("design:type", Array)
], CreatePackageDto.prototype, "testIds", void 0);
export class UpdatePackageDto {
    name;
    code;
    description;
    price;
    status;
}
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], UpdatePackageDto.prototype, "name", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(50),
    Matches(CODE_PATTERN, { message: CODE_MESSAGE }),
    Transform(upper),
    __metadata("design:type", String)
], UpdatePackageDto.prototype, "code", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], UpdatePackageDto.prototype, "description", void 0);
__decorate([
    IsOptional(),
    IsNumberString({}, { message: "price must be a decimal amount" }),
    __metadata("design:type", String)
], UpdatePackageDto.prototype, "price", void 0);
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], UpdatePackageDto.prototype, "status", void 0);
export class SetPackageTestsDto {
    testIds;
}
__decorate([
    IsArray(),
    ArrayUnique(),
    IsUUID("4", { each: true }),
    __metadata("design:type", Array)
], SetPackageTestsDto.prototype, "testIds", void 0);
//# sourceMappingURL=package.dto.js.map