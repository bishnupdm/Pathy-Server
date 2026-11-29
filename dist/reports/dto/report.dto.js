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
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";
import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { REPORT_STATUSES } from "../../database/entities/status.js";
const trim = ({ value }) => (typeof value === "string" ? value.trim() : value);
export class AmendReportDto {
    reason;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(2000),
    Transform(trim),
    __metadata("design:type", String)
], AmendReportDto.prototype, "reason", void 0);
export class ReportQueryDto extends PaginationQueryDto {
    branchId;
    patientId;
    status;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], ReportQueryDto.prototype, "branchId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], ReportQueryDto.prototype, "patientId", void 0);
__decorate([
    IsOptional(),
    IsIn([...REPORT_STATUSES, "AWAITING_RELEASE", "ALL"]),
    __metadata("design:type", String)
], ReportQueryDto.prototype, "status", void 0);
//# sourceMappingURL=report.dto.js.map