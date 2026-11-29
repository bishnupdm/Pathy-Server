var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength, } from "class-validator";
import { Transform } from "class-transformer";
import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { SAMPLE_STATUSES } from "../../database/entities/status.js";
const trim = ({ value }) => (typeof value === "string" ? value.trim() : value);
const trimToNull = ({ value }) => {
    if (typeof value !== "string")
        return value;
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
};
class SampleEventFieldsDto {
    id;
    eventTime;
    notes;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], SampleEventFieldsDto.prototype, "id", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], SampleEventFieldsDto.prototype, "eventTime", void 0);
__decorate([
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Transform(trimToNull),
    __metadata("design:type", Object)
], SampleEventFieldsDto.prototype, "notes", void 0);
export class CollectSampleDto extends SampleEventFieldsDto {
}
export class ReceiveSampleDto extends SampleEventFieldsDto {
}
export class RejectSampleDto extends SampleEventFieldsDto {
    reason;
    recollect;
}
__decorate([
    IsString(),
    MinLength(1),
    MaxLength(500),
    Transform(trim),
    __metadata("design:type", String)
], RejectSampleDto.prototype, "reason", void 0);
__decorate([
    IsOptional(),
    IsBoolean(),
    __metadata("design:type", Boolean)
], RejectSampleDto.prototype, "recollect", void 0);
export class SampleQueryDto extends PaginationQueryDto {
    orderId;
    patientId;
    branchId;
    sampleTypeId;
    status;
    from;
    to;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], SampleQueryDto.prototype, "orderId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], SampleQueryDto.prototype, "patientId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], SampleQueryDto.prototype, "branchId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], SampleQueryDto.prototype, "sampleTypeId", void 0);
__decorate([
    IsOptional(),
    IsIn([...SAMPLE_STATUSES, "ALL", "OUTSTANDING"]),
    __metadata("design:type", String)
], SampleQueryDto.prototype, "status", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], SampleQueryDto.prototype, "from", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], SampleQueryDto.prototype, "to", void 0);
//# sourceMappingURL=sample.dto.js.map