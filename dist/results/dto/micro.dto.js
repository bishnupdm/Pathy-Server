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
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength, ValidateNested, } from "class-validator";
import { CULTURE_RESULTS, SUSCEPTIBILITIES } from "../../database/entities/status.js";
const trim = ({ value }) => (typeof value === "string" ? value.trim() : value);
const trimToNull = ({ value }) => {
    if (typeof value !== "string")
        return value;
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
};
export class SusceptibilityDto {
    antibioticId;
    interpretation;
    mic;
}
__decorate([
    IsUUID("4"),
    __metadata("design:type", String)
], SusceptibilityDto.prototype, "antibioticId", void 0);
__decorate([
    IsIn([...SUSCEPTIBILITIES]),
    __metadata("design:type", String)
], SusceptibilityDto.prototype, "interpretation", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(50),
    Transform(trimToNull),
    __metadata("design:type", Object)
], SusceptibilityDto.prototype, "mic", void 0);
export class IsolateDto {
    organismId;
    colonyCount;
    note;
    displayOrder;
    susceptibilities;
}
__decorate([
    IsUUID("4"),
    __metadata("design:type", String)
], IsolateDto.prototype, "organismId", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(100),
    Transform(trimToNull),
    __metadata("design:type", Object)
], IsolateDto.prototype, "colonyCount", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], IsolateDto.prototype, "note", void 0);
__decorate([
    IsOptional(),
    IsInt(),
    Min(0),
    __metadata("design:type", Number)
], IsolateDto.prototype, "displayOrder", void 0);
__decorate([
    IsOptional(),
    IsArray(),
    ArrayMaxSize(60),
    ValidateNested({ each: true }),
    Type(() => SusceptibilityDto),
    __metadata("design:type", Array)
], IsolateDto.prototype, "susceptibilities", void 0);
export class SaveMicroResultDto {
    cultureResult;
    colonyCount;
    note;
    isolates;
    expectedRevision;
}
__decorate([
    IsOptional(),
    IsIn([...CULTURE_RESULTS]),
    __metadata("design:type", Object)
], SaveMicroResultDto.prototype, "cultureResult", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(100),
    Transform(trimToNull),
    __metadata("design:type", Object)
], SaveMicroResultDto.prototype, "colonyCount", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(4000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], SaveMicroResultDto.prototype, "note", void 0);
__decorate([
    IsOptional(),
    IsArray(),
    ArrayMaxSize(20),
    ValidateNested({ each: true }),
    Type(() => IsolateDto),
    __metadata("design:type", Array)
], SaveMicroResultDto.prototype, "isolates", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(64),
    __metadata("design:type", String)
], SaveMicroResultDto.prototype, "expectedRevision", void 0);
export class SubmitMicroResultDto extends SaveMicroResultDto {
}
export class AmendMicroResultDto extends SaveMicroResultDto {
    reason;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], AmendMicroResultDto.prototype, "reason", void 0);
//# sourceMappingURL=micro.dto.js.map