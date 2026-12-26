var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Transform } from "class-transformer";
import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";
const trim = ({ value }) => (typeof value === "string" ? value.trim() : value);
const trimToNull = ({ value }) => {
    if (typeof value !== "string")
        return value;
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
};
export class SaveNarrativeResultDto {
    grossDescription;
    microscopy;
    impression;
    note;
    expectedRevision;
}
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(20000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], SaveNarrativeResultDto.prototype, "grossDescription", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(20000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], SaveNarrativeResultDto.prototype, "microscopy", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(20000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], SaveNarrativeResultDto.prototype, "impression", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(20000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], SaveNarrativeResultDto.prototype, "note", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(64),
    __metadata("design:type", String)
], SaveNarrativeResultDto.prototype, "expectedRevision", void 0);
export class SubmitNarrativeResultDto extends SaveNarrativeResultDto {
}
export class AmendNarrativeResultDto extends SaveNarrativeResultDto {
    reason;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], AmendNarrativeResultDto.prototype, "reason", void 0);
export class ApplyNarrativeTemplateDto {
    narrativeTemplateId;
}
__decorate([
    IsUUID("4"),
    __metadata("design:type", String)
], ApplyNarrativeTemplateDto.prototype, "narrativeTemplateId", void 0);
//# sourceMappingURL=narrative.dto.js.map