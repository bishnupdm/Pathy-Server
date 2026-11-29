var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { IsIn, IsInt, IsNumberString, IsOptional, Min } from "class-validator";
import { Type } from "class-transformer";
export class CreateReferenceRangeDto {
    gender;
    ageMin;
    ageMax;
    ageUnit;
    lowValue;
    highValue;
    criticalLow;
    criticalHigh;
}
__decorate([
    IsOptional(),
    IsIn(["MALE", "FEMALE", "OTHER", "ANY"]),
    __metadata("design:type", String)
], CreateReferenceRangeDto.prototype, "gender", void 0);
__decorate([
    IsOptional(),
    Type(() => Number),
    IsInt(),
    Min(0),
    __metadata("design:type", Number)
], CreateReferenceRangeDto.prototype, "ageMin", void 0);
__decorate([
    IsOptional(),
    Type(() => Number),
    IsInt(),
    Min(0),
    __metadata("design:type", Number)
], CreateReferenceRangeDto.prototype, "ageMax", void 0);
__decorate([
    IsOptional(),
    IsIn(["DAY", "MONTH", "YEAR"]),
    __metadata("design:type", String)
], CreateReferenceRangeDto.prototype, "ageUnit", void 0);
__decorate([
    IsOptional(),
    IsNumberString({}, { message: "lowValue must be a decimal" }),
    __metadata("design:type", String)
], CreateReferenceRangeDto.prototype, "lowValue", void 0);
__decorate([
    IsOptional(),
    IsNumberString({}, { message: "highValue must be a decimal" }),
    __metadata("design:type", String)
], CreateReferenceRangeDto.prototype, "highValue", void 0);
__decorate([
    IsOptional(),
    IsNumberString({}, { message: "criticalLow must be a decimal" }),
    __metadata("design:type", String)
], CreateReferenceRangeDto.prototype, "criticalLow", void 0);
__decorate([
    IsOptional(),
    IsNumberString({}, { message: "criticalHigh must be a decimal" }),
    __metadata("design:type", String)
], CreateReferenceRangeDto.prototype, "criticalHigh", void 0);
//# sourceMappingURL=reference-range.dto.js.map