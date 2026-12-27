var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { IsBoolean, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, MinLength, } from "class-validator";
import { Transform, Type } from "class-transformer";
import { RESULT_TYPES } from "../../database/entities/status.js";
import { CatalogueQueryDto, CODE_MESSAGE, CODE_PATTERN, bool, trim, upper, } from "./catalogue.dto.js";
export class TestQueryDto extends CatalogueQueryDto {
    departmentId;
    sampleTypeId;
    resultType;
    attention;
}
__decorate([
    IsOptional(),
    IsUUID(),
    __metadata("design:type", String)
], TestQueryDto.prototype, "departmentId", void 0);
__decorate([
    IsOptional(),
    IsUUID(),
    __metadata("design:type", String)
], TestQueryDto.prototype, "sampleTypeId", void 0);
__decorate([
    IsOptional(),
    IsIn(RESULT_TYPES),
    __metadata("design:type", String)
], TestQueryDto.prototype, "resultType", void 0);
__decorate([
    IsOptional(),
    IsBoolean(),
    Transform(bool),
    __metadata("design:type", Boolean)
], TestQueryDto.prototype, "attention", void 0);
export class CreateTestDto {
    name;
    code;
    description;
    departmentId;
    requiresSpecimen;
    sampleTypeId;
    containerId;
    price;
    turnaroundTime;
    resultType;
    method;
    status;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], CreateTestDto.prototype, "name", void 0);
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(50),
    Matches(CODE_PATTERN, { message: CODE_MESSAGE }),
    Transform(upper),
    __metadata("design:type", String)
], CreateTestDto.prototype, "code", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], CreateTestDto.prototype, "description", void 0);
__decorate([
    IsOptional(),
    IsUUID(),
    __metadata("design:type", String)
], CreateTestDto.prototype, "departmentId", void 0);
__decorate([
    IsOptional(),
    IsBoolean(),
    Transform(bool),
    __metadata("design:type", Boolean)
], CreateTestDto.prototype, "requiresSpecimen", void 0);
__decorate([
    IsOptional(),
    IsUUID(),
    __metadata("design:type", String)
], CreateTestDto.prototype, "sampleTypeId", void 0);
__decorate([
    IsOptional(),
    IsUUID(),
    __metadata("design:type", String)
], CreateTestDto.prototype, "containerId", void 0);
__decorate([
    IsOptional(),
    IsNumberString({ no_symbols: false }, { message: "price must be a decimal amount" }),
    __metadata("design:type", String)
], CreateTestDto.prototype, "price", void 0);
__decorate([
    IsOptional(),
    Type(() => Number),
    IsInt(),
    Min(1),
    __metadata("design:type", Number)
], CreateTestDto.prototype, "turnaroundTime", void 0);
__decorate([
    IsOptional(),
    IsIn(RESULT_TYPES),
    __metadata("design:type", String)
], CreateTestDto.prototype, "resultType", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], CreateTestDto.prototype, "method", void 0);
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], CreateTestDto.prototype, "status", void 0);
export class UpdateTestDto {
    name;
    code;
    description;
    departmentId;
    requiresSpecimen;
    sampleTypeId;
    containerId;
    price;
    turnaroundTime;
    resultType;
    method;
    status;
}
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], UpdateTestDto.prototype, "name", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(50),
    Matches(CODE_PATTERN, { message: CODE_MESSAGE }),
    Transform(upper),
    __metadata("design:type", String)
], UpdateTestDto.prototype, "code", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", Object)
], UpdateTestDto.prototype, "description", void 0);
__decorate([
    IsOptional(),
    IsUUID(),
    __metadata("design:type", Object)
], UpdateTestDto.prototype, "departmentId", void 0);
__decorate([
    IsOptional(),
    IsBoolean(),
    Transform(bool),
    __metadata("design:type", Boolean)
], UpdateTestDto.prototype, "requiresSpecimen", void 0);
__decorate([
    IsOptional(),
    IsUUID(),
    __metadata("design:type", Object)
], UpdateTestDto.prototype, "sampleTypeId", void 0);
__decorate([
    IsOptional(),
    IsUUID(),
    __metadata("design:type", Object)
], UpdateTestDto.prototype, "containerId", void 0);
__decorate([
    IsOptional(),
    IsNumberString({}, { message: "price must be a decimal amount" }),
    __metadata("design:type", String)
], UpdateTestDto.prototype, "price", void 0);
__decorate([
    IsOptional(),
    Type(() => Number),
    IsInt(),
    Min(1),
    __metadata("design:type", Object)
], UpdateTestDto.prototype, "turnaroundTime", void 0);
__decorate([
    IsOptional(),
    IsIn(RESULT_TYPES),
    __metadata("design:type", String)
], UpdateTestDto.prototype, "resultType", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", Object)
], UpdateTestDto.prototype, "method", void 0);
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], UpdateTestDto.prototype, "status", void 0);
export class CreateTestParameterDto {
    name;
    code;
    dataType;
    unit;
    displayOrder;
    isCalculated;
    formula;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], CreateTestParameterDto.prototype, "name", void 0);
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(50),
    Matches(CODE_PATTERN, { message: CODE_MESSAGE }),
    Transform(upper),
    __metadata("design:type", String)
], CreateTestParameterDto.prototype, "code", void 0);
__decorate([
    IsOptional(),
    IsIn(["NUMERIC", "TEXT", "OPTION", "BOOLEAN"]),
    __metadata("design:type", String)
], CreateTestParameterDto.prototype, "dataType", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(50),
    Transform(trim),
    __metadata("design:type", String)
], CreateTestParameterDto.prototype, "unit", void 0);
__decorate([
    IsOptional(),
    IsInt(),
    Min(0),
    __metadata("design:type", Number)
], CreateTestParameterDto.prototype, "displayOrder", void 0);
__decorate([
    IsOptional(),
    IsBoolean(),
    __metadata("design:type", Boolean)
], CreateTestParameterDto.prototype, "isCalculated", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(1000),
    Transform(trim),
    __metadata("design:type", String)
], CreateTestParameterDto.prototype, "formula", void 0);
export class UpdateTestParameterDto {
    name;
    dataType;
    unit;
    displayOrder;
    isCalculated;
    formula;
}
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], UpdateTestParameterDto.prototype, "name", void 0);
__decorate([
    IsOptional(),
    IsIn(["NUMERIC", "TEXT", "OPTION", "BOOLEAN"]),
    __metadata("design:type", String)
], UpdateTestParameterDto.prototype, "dataType", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(50),
    Transform(trim),
    __metadata("design:type", String)
], UpdateTestParameterDto.prototype, "unit", void 0);
__decorate([
    IsOptional(),
    IsInt(),
    Min(0),
    __metadata("design:type", Number)
], UpdateTestParameterDto.prototype, "displayOrder", void 0);
__decorate([
    IsOptional(),
    IsBoolean(),
    __metadata("design:type", Boolean)
], UpdateTestParameterDto.prototype, "isCalculated", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(1000),
    Transform(trim),
    __metadata("design:type", String)
], UpdateTestParameterDto.prototype, "formula", void 0);
export class CreateParameterOptionDto {
    value;
    label;
    displayOrder;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(100),
    Transform(trim),
    __metadata("design:type", String)
], CreateParameterOptionDto.prototype, "value", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], CreateParameterOptionDto.prototype, "label", void 0);
__decorate([
    IsOptional(),
    IsInt(),
    Min(0),
    __metadata("design:type", Number)
], CreateParameterOptionDto.prototype, "displayOrder", void 0);
//# sourceMappingURL=test.dto.js.map