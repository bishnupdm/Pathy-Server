var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { IsBoolean, IsIn, IsOptional, IsUUID } from "class-validator";
import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { DELIVERY_CHANNELS, DELIVERY_STATUSES } from "../../database/entities/status.js";
export class CreateDeliveryDto {
    channel;
}
__decorate([
    IsIn([...DELIVERY_CHANNELS]),
    __metadata("design:type", String)
], CreateDeliveryDto.prototype, "channel", void 0);
export class SetConsentDto {
    channel;
    granted;
}
__decorate([
    IsIn([...DELIVERY_CHANNELS]),
    __metadata("design:type", String)
], SetConsentDto.prototype, "channel", void 0);
__decorate([
    IsBoolean(),
    __metadata("design:type", Boolean)
], SetConsentDto.prototype, "granted", void 0);
export class DeliveryQueryDto extends PaginationQueryDto {
    branchId;
    status;
    channel;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], DeliveryQueryDto.prototype, "branchId", void 0);
__decorate([
    IsOptional(),
    IsIn([...DELIVERY_STATUSES, "ALL"]),
    __metadata("design:type", String)
], DeliveryQueryDto.prototype, "status", void 0);
__decorate([
    IsOptional(),
    IsIn([...DELIVERY_CHANNELS]),
    __metadata("design:type", String)
], DeliveryQueryDto.prototype, "channel", void 0);
//# sourceMappingURL=delivery.dto.js.map