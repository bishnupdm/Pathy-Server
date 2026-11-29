var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, } from "class-validator";
import { Transform } from "class-transformer";
import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { VISIT_STATUSES } from "../../database/entities/status.js";
const trimToNull = ({ value }) => {
    if (typeof value !== "string")
        return value;
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
};
export class CreateVisitDto {
    id;
    patientId;
    branchId;
    doctorId;
    visitDate;
    notes;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], CreateVisitDto.prototype, "id", void 0);
__decorate([
    IsUUID("4"),
    __metadata("design:type", String)
], CreateVisitDto.prototype, "patientId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], CreateVisitDto.prototype, "branchId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", Object)
], CreateVisitDto.prototype, "doctorId", void 0);
__decorate([
    IsOptional(),
    IsDateString(),
    __metadata("design:type", String)
], CreateVisitDto.prototype, "visitDate", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], CreateVisitDto.prototype, "notes", void 0);
export class UpdateVisitDto {
    doctorId;
    visitDate;
    notes;
    expectedVersion;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", Object)
], UpdateVisitDto.prototype, "doctorId", void 0);
__decorate([
    IsOptional(),
    IsDateString(),
    __metadata("design:type", String)
], UpdateVisitDto.prototype, "visitDate", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], UpdateVisitDto.prototype, "notes", void 0);
__decorate([
    IsOptional(),
    IsInt(),
    Min(1),
    __metadata("design:type", Number)
], UpdateVisitDto.prototype, "expectedVersion", void 0);
export class SetVisitStatusDto {
    status;
}
__decorate([
    IsIn(VISIT_STATUSES),
    __metadata("design:type", String)
], SetVisitStatusDto.prototype, "status", void 0);
export class VisitQueryDto extends PaginationQueryDto {
    patientId;
    branchId;
    status;
    from;
    to;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], VisitQueryDto.prototype, "patientId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], VisitQueryDto.prototype, "branchId", void 0);
__decorate([
    IsOptional(),
    IsIn([...VISIT_STATUSES, "ALL"]),
    __metadata("design:type", String)
], VisitQueryDto.prototype, "status", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], VisitQueryDto.prototype, "from", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], VisitQueryDto.prototype, "to", void 0);
//# sourceMappingURL=visit.dto.js.map