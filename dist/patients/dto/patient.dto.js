var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { IsBoolean, IsDateString, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested, } from "class-validator";
import { Transform, Type } from "class-transformer";
import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { AGE_UNITS, BLOOD_GROUPS, PATIENT_GENDERS } from "../../database/entities/status.js";
const trim = ({ value }) => (typeof value === "string" ? value.trim() : value);
const trimToNull = ({ value }) => {
    if (typeof value !== "string")
        return value;
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
};
export const MAX_AGE = { DAY: 43800, MONTH: 1440, YEAR: 120 };
export class PatientAgeDto {
    value;
    unit;
}
__decorate([
    IsInt(),
    Min(0),
    Max(MAX_AGE.DAY),
    __metadata("design:type", Number)
], PatientAgeDto.prototype, "value", void 0);
__decorate([
    IsIn(AGE_UNITS),
    __metadata("design:type", String)
], PatientAgeDto.prototype, "unit", void 0);
class PatientFieldsDto {
    lastName;
    dateOfBirth;
    age;
    phone;
    email;
    address;
    bloodGroup;
}
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(100),
    Transform(trimToNull),
    __metadata("design:type", Object)
], PatientFieldsDto.prototype, "lastName", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", Object)
], PatientFieldsDto.prototype, "dateOfBirth", void 0);
__decorate([
    IsOptional(),
    ValidateNested(),
    Type(() => PatientAgeDto),
    __metadata("design:type", PatientAgeDto)
], PatientFieldsDto.prototype, "age", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(30),
    Transform(trimToNull),
    __metadata("design:type", Object)
], PatientFieldsDto.prototype, "phone", void 0);
__decorate([
    IsOptional(),
    IsEmail(),
    MaxLength(255),
    Transform(trimToNull),
    __metadata("design:type", Object)
], PatientFieldsDto.prototype, "email", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], PatientFieldsDto.prototype, "address", void 0);
__decorate([
    IsOptional(),
    IsIn(BLOOD_GROUPS),
    __metadata("design:type", Object)
], PatientFieldsDto.prototype, "bloodGroup", void 0);
export class CreatePatientDto extends PatientFieldsDto {
    id;
    firstName;
    gender;
    allowDuplicate;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], CreatePatientDto.prototype, "id", void 0);
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(100),
    Transform(trim),
    __metadata("design:type", String)
], CreatePatientDto.prototype, "firstName", void 0);
__decorate([
    IsIn(PATIENT_GENDERS),
    __metadata("design:type", Object)
], CreatePatientDto.prototype, "gender", void 0);
__decorate([
    IsOptional(),
    IsBoolean(),
    __metadata("design:type", Boolean)
], CreatePatientDto.prototype, "allowDuplicate", void 0);
export class UpdatePatientDto extends PatientFieldsDto {
    firstName;
    gender;
    expectedVersion;
}
__decorate([
    IsOptional(),
    IsString(),
    MinLength(1),
    MaxLength(100),
    Transform(trim),
    __metadata("design:type", String)
], UpdatePatientDto.prototype, "firstName", void 0);
__decorate([
    IsOptional(),
    IsIn(PATIENT_GENDERS),
    __metadata("design:type", Object)
], UpdatePatientDto.prototype, "gender", void 0);
__decorate([
    IsOptional(),
    IsInt(),
    Min(1),
    __metadata("design:type", Number)
], UpdatePatientDto.prototype, "expectedVersion", void 0);
export class PatientQueryDto extends PaginationQueryDto {
    dateOfBirth;
}
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], PatientQueryDto.prototype, "dateOfBirth", void 0);
export const PATIENT_SORTS = ["NEWEST", "NAME", "LAST_VISIT"];
export const PATIENT_BALANCES = ["OUTSTANDING"];
export class PatientListQueryDto extends PatientQueryDto {
    registeredFrom;
    registeredTo;
    gender;
    balance;
    sort;
}
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], PatientListQueryDto.prototype, "registeredFrom", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], PatientListQueryDto.prototype, "registeredTo", void 0);
__decorate([
    IsOptional(),
    IsIn(PATIENT_GENDERS),
    __metadata("design:type", Object)
], PatientListQueryDto.prototype, "gender", void 0);
__decorate([
    IsOptional(),
    IsIn(PATIENT_BALANCES),
    __metadata("design:type", Object)
], PatientListQueryDto.prototype, "balance", void 0);
__decorate([
    IsOptional(),
    IsIn(PATIENT_SORTS),
    __metadata("design:type", String)
], PatientListQueryDto.prototype, "sort", void 0);
//# sourceMappingURL=patient.dto.js.map