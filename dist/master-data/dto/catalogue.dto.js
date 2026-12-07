var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";
import { Transform } from "class-transformer";
import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
const trim = ({ value }) => (typeof value === "string" ? value.trim() : value);
const upper = ({ value }) => typeof value === "string" ? value.trim().toUpperCase() : value;
const bool = ({ value }) => {
    if (value === "true")
        return true;
    if (value === "false")
        return false;
    return value;
};
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]*$/;
const CODE_MESSAGE = "code must start with a letter or digit and contain only A-Z, 0-9, _ or -";
export class CreateCatalogueItemDto {
    name;
    code;
    description;
    status;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], CreateCatalogueItemDto.prototype, "name", void 0);
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(50),
    Matches(CODE_PATTERN, { message: CODE_MESSAGE }),
    Transform(upper),
    __metadata("design:type", String)
], CreateCatalogueItemDto.prototype, "code", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], CreateCatalogueItemDto.prototype, "description", void 0);
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], CreateCatalogueItemDto.prototype, "status", void 0);
export class UpdateCatalogueItemDto {
    name;
    code;
    description;
    status;
}
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], UpdateCatalogueItemDto.prototype, "name", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(50),
    Matches(CODE_PATTERN, { message: CODE_MESSAGE }),
    Transform(upper),
    __metadata("design:type", String)
], UpdateCatalogueItemDto.prototype, "code", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], UpdateCatalogueItemDto.prototype, "description", void 0);
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], UpdateCatalogueItemDto.prototype, "status", void 0);
export class SetStatusDto {
    status;
}
__decorate([
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], SetStatusDto.prototype, "status", void 0);
export { CODE_PATTERN, CODE_MESSAGE, bool, trim, upper };
export class CatalogueQueryDto extends PaginationQueryDto {
    status;
}
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE", "ALL"]),
    __metadata("design:type", String)
], CatalogueQueryDto.prototype, "status", void 0);
//# sourceMappingURL=catalogue.dto.js.map