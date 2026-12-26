var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Type } from "class-transformer";
import { Transform } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateNested, } from "class-validator";
const trim = ({ value }) => (typeof value === "string" ? value.trim() : value);
const trimToNull = ({ value }) => {
    if (typeof value !== "string")
        return value;
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
};
export class ResultValueDto {
    testParameterId;
    value;
    was;
}
__decorate([
    IsUUID("4"),
    __metadata("design:type", String)
], ResultValueDto.prototype, "testParameterId", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], ResultValueDto.prototype, "value", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], ResultValueDto.prototype, "was", void 0);
export class SaveResultsDto {
    values;
}
__decorate([
    IsArray(),
    ArrayMinSize(1),
    ArrayMaxSize(200),
    ValidateNested({ each: true }),
    Type(() => ResultValueDto),
    __metadata("design:type", Array)
], SaveResultsDto.prototype, "values", void 0);
export class SubmitResultsDto {
    values;
}
__decorate([
    IsOptional(),
    IsArray(),
    ArrayMaxSize(200),
    ValidateNested({ each: true }),
    Type(() => ResultValueDto),
    __metadata("design:type", Array)
], SubmitResultsDto.prototype, "values", void 0);
export class AcknowledgeCriticalValueDto {
    notifiedPerson;
    notifiedAt;
    readBack;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], AcknowledgeCriticalValueDto.prototype, "notifiedPerson", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], AcknowledgeCriticalValueDto.prototype, "notifiedAt", void 0);
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], AcknowledgeCriticalValueDto.prototype, "readBack", void 0);
export class RejectResultsDto {
    reason;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], RejectResultsDto.prototype, "reason", void 0);
export class AmendResultsDto {
    reason;
    values;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], AmendResultsDto.prototype, "reason", void 0);
__decorate([
    IsArray(),
    ArrayMinSize(1),
    ArrayMaxSize(200),
    ValidateNested({ each: true }),
    Type(() => ResultValueDto),
    __metadata("design:type", Array)
], AmendResultsDto.prototype, "values", void 0);
//# sourceMappingURL=result.dto.js.map