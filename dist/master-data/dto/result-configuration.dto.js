var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, MinLength, } from "class-validator";
import { Transform, Type } from "class-transformer";
import { GRAM_STAINS, TEST_TEMPLATE_KINDS } from "../../database/entities/status.js";
import { CODE_MESSAGE, CODE_PATTERN, trim, upper } from "./catalogue.dto.js";
export class CreateOrganismDto {
    name;
    code;
    gramStain;
    description;
    status;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], CreateOrganismDto.prototype, "name", void 0);
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(50),
    Matches(CODE_PATTERN, { message: CODE_MESSAGE }),
    Transform(upper),
    __metadata("design:type", String)
], CreateOrganismDto.prototype, "code", void 0);
__decorate([
    IsOptional(),
    IsIn(GRAM_STAINS),
    __metadata("design:type", String)
], CreateOrganismDto.prototype, "gramStain", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], CreateOrganismDto.prototype, "description", void 0);
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], CreateOrganismDto.prototype, "status", void 0);
export class UpdateOrganismDto {
    name;
    code;
    gramStain;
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
], UpdateOrganismDto.prototype, "name", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(50),
    Matches(CODE_PATTERN, { message: CODE_MESSAGE }),
    Transform(upper),
    __metadata("design:type", String)
], UpdateOrganismDto.prototype, "code", void 0);
__decorate([
    IsOptional(),
    IsIn(GRAM_STAINS),
    __metadata("design:type", String)
], UpdateOrganismDto.prototype, "gramStain", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], UpdateOrganismDto.prototype, "description", void 0);
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], UpdateOrganismDto.prototype, "status", void 0);
export class CreateAntibioticDto {
    name;
    code;
    antibioticClass;
    description;
    displayOrder;
    status;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], CreateAntibioticDto.prototype, "name", void 0);
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(50),
    Matches(CODE_PATTERN, { message: CODE_MESSAGE }),
    Transform(upper),
    __metadata("design:type", String)
], CreateAntibioticDto.prototype, "code", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(100),
    Transform(trim),
    __metadata("design:type", String)
], CreateAntibioticDto.prototype, "antibioticClass", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], CreateAntibioticDto.prototype, "description", void 0);
__decorate([
    IsOptional(),
    Type(() => Number),
    IsInt(),
    Min(0),
    __metadata("design:type", Number)
], CreateAntibioticDto.prototype, "displayOrder", void 0);
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], CreateAntibioticDto.prototype, "status", void 0);
export class UpdateAntibioticDto {
    name;
    code;
    antibioticClass;
    description;
    displayOrder;
    status;
}
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], UpdateAntibioticDto.prototype, "name", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(50),
    Matches(CODE_PATTERN, { message: CODE_MESSAGE }),
    Transform(upper),
    __metadata("design:type", String)
], UpdateAntibioticDto.prototype, "code", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(100),
    Transform(trim),
    __metadata("design:type", String)
], UpdateAntibioticDto.prototype, "antibioticClass", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], UpdateAntibioticDto.prototype, "description", void 0);
__decorate([
    IsOptional(),
    Type(() => Number),
    IsInt(),
    Min(0),
    __metadata("design:type", Number)
], UpdateAntibioticDto.prototype, "displayOrder", void 0);
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], UpdateAntibioticDto.prototype, "status", void 0);
export class CreateTestTemplateDto {
    kind;
    title;
    body;
    displayOrder;
}
__decorate([
    IsOptional(),
    IsIn(TEST_TEMPLATE_KINDS),
    __metadata("design:type", String)
], CreateTestTemplateDto.prototype, "kind", void 0);
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], CreateTestTemplateDto.prototype, "title", void 0);
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(10000),
    Transform(trim),
    __metadata("design:type", String)
], CreateTestTemplateDto.prototype, "body", void 0);
__decorate([
    IsOptional(),
    IsInt(),
    Min(0),
    __metadata("design:type", Number)
], CreateTestTemplateDto.prototype, "displayOrder", void 0);
export class UpdateTestTemplateDto {
    kind;
    title;
    body;
    displayOrder;
}
__decorate([
    IsOptional(),
    IsIn(TEST_TEMPLATE_KINDS),
    __metadata("design:type", String)
], UpdateTestTemplateDto.prototype, "kind", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], UpdateTestTemplateDto.prototype, "title", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(10000),
    Transform(trim),
    __metadata("design:type", String)
], UpdateTestTemplateDto.prototype, "body", void 0);
__decorate([
    IsOptional(),
    IsInt(),
    Min(0),
    __metadata("design:type", Number)
], UpdateTestTemplateDto.prototype, "displayOrder", void 0);
export class CreateNarrativeTemplateDto {
    name;
    code;
    sampleTypeId;
    grossDescription;
    microscopy;
    impression;
    note;
    description;
    status;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(200),
    Transform(trim),
    __metadata("design:type", String)
], CreateNarrativeTemplateDto.prototype, "name", void 0);
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(50),
    Matches(CODE_PATTERN, { message: CODE_MESSAGE }),
    Transform(upper),
    __metadata("design:type", String)
], CreateNarrativeTemplateDto.prototype, "code", void 0);
__decorate([
    IsOptional(),
    IsUUID(),
    __metadata("design:type", String)
], CreateNarrativeTemplateDto.prototype, "sampleTypeId", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(10000),
    Transform(trim),
    __metadata("design:type", String)
], CreateNarrativeTemplateDto.prototype, "grossDescription", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(10000),
    Transform(trim),
    __metadata("design:type", String)
], CreateNarrativeTemplateDto.prototype, "microscopy", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(10000),
    Transform(trim),
    __metadata("design:type", String)
], CreateNarrativeTemplateDto.prototype, "impression", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(10000),
    Transform(trim),
    __metadata("design:type", String)
], CreateNarrativeTemplateDto.prototype, "note", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], CreateNarrativeTemplateDto.prototype, "description", void 0);
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], CreateNarrativeTemplateDto.prototype, "status", void 0);
export class UpdateNarrativeTemplateDto {
    name;
    code;
    sampleTypeId;
    grossDescription;
    microscopy;
    impression;
    note;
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
], UpdateNarrativeTemplateDto.prototype, "name", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(50),
    Matches(CODE_PATTERN, { message: CODE_MESSAGE }),
    Transform(upper),
    __metadata("design:type", String)
], UpdateNarrativeTemplateDto.prototype, "code", void 0);
__decorate([
    IsOptional(),
    IsUUID(),
    __metadata("design:type", String)
], UpdateNarrativeTemplateDto.prototype, "sampleTypeId", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(10000),
    Transform(trim),
    __metadata("design:type", String)
], UpdateNarrativeTemplateDto.prototype, "grossDescription", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(10000),
    Transform(trim),
    __metadata("design:type", String)
], UpdateNarrativeTemplateDto.prototype, "microscopy", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(10000),
    Transform(trim),
    __metadata("design:type", String)
], UpdateNarrativeTemplateDto.prototype, "impression", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(10000),
    Transform(trim),
    __metadata("design:type", String)
], UpdateNarrativeTemplateDto.prototype, "note", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], UpdateNarrativeTemplateDto.prototype, "description", void 0);
__decorate([
    IsOptional(),
    IsIn(["ACTIVE", "INACTIVE"]),
    __metadata("design:type", String)
], UpdateNarrativeTemplateDto.prototype, "status", void 0);
//# sourceMappingURL=result-configuration.dto.js.map