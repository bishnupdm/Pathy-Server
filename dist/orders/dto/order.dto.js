var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsInt, IsOptional, IsUUID, Matches, Min, ValidateNested, } from "class-validator";
import { Type } from "class-transformer";
import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { ORDER_ITEM_STATUSES, ORDER_PRIORITIES, ORDER_STATUSES, } from "../../database/entities/status.js";
const AMOUNT_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;
const AMOUNT_MESSAGE = "must be a non-negative amount with at most two decimal places";
const MAX_LINES = 100;
export class OrderLineDto {
    testId;
    packageId;
    discount;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], OrderLineDto.prototype, "testId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], OrderLineDto.prototype, "packageId", void 0);
__decorate([
    IsOptional(),
    Matches(AMOUNT_PATTERN, { message: `discount ${AMOUNT_MESSAGE}` }),
    __metadata("design:type", String)
], OrderLineDto.prototype, "discount", void 0);
export class CreateOrderDto {
    id;
    visitId;
    priority;
    items;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], CreateOrderDto.prototype, "id", void 0);
__decorate([
    IsUUID("4"),
    __metadata("design:type", String)
], CreateOrderDto.prototype, "visitId", void 0);
__decorate([
    IsOptional(),
    IsIn(ORDER_PRIORITIES),
    __metadata("design:type", String)
], CreateOrderDto.prototype, "priority", void 0);
__decorate([
    IsArray(),
    ArrayMinSize(1, { message: "an order must contain at least one test or package" }),
    ArrayMaxSize(MAX_LINES),
    ValidateNested({ each: true }),
    Type(() => OrderLineDto),
    __metadata("design:type", Array)
], CreateOrderDto.prototype, "items", void 0);
export class AddOrderItemsDto {
    items;
}
__decorate([
    IsArray(),
    ArrayMinSize(1),
    ArrayMaxSize(MAX_LINES),
    ValidateNested({ each: true }),
    Type(() => OrderLineDto),
    __metadata("design:type", Array)
], AddOrderItemsDto.prototype, "items", void 0);
export class UpdateOrderDto {
    priority;
    expectedVersion;
}
__decorate([
    IsOptional(),
    IsIn(ORDER_PRIORITIES),
    __metadata("design:type", String)
], UpdateOrderDto.prototype, "priority", void 0);
__decorate([
    IsOptional(),
    IsInt(),
    Min(1),
    __metadata("design:type", Number)
], UpdateOrderDto.prototype, "expectedVersion", void 0);
export class SetOrderStatusDto {
    status;
}
__decorate([
    IsIn(ORDER_STATUSES.filter((status) => status !== "CANCELLED")),
    __metadata("design:type", Object)
], SetOrderStatusDto.prototype, "status", void 0);
export class SetOrderItemStatusDto {
    status;
}
__decorate([
    IsIn(ORDER_ITEM_STATUSES),
    __metadata("design:type", String)
], SetOrderItemStatusDto.prototype, "status", void 0);
export class UpdateOrderItemDto {
    discount;
}
__decorate([
    Matches(AMOUNT_PATTERN, { message: `discount ${AMOUNT_MESSAGE}` }),
    __metadata("design:type", String)
], UpdateOrderItemDto.prototype, "discount", void 0);
export const ORDER_SORTS = ["NEWEST", "OLDEST", "URGENT"];
export const ORDER_BILLS = ["NONE", "DUE", "PAID"];
export class OrderQueryDto extends PaginationQueryDto {
    patientId;
    visitId;
    branchId;
    status;
    priority;
    doctorId;
    bill;
    sort;
    from;
    to;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], OrderQueryDto.prototype, "patientId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], OrderQueryDto.prototype, "visitId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], OrderQueryDto.prototype, "branchId", void 0);
__decorate([
    IsOptional(),
    IsIn([...ORDER_STATUSES, "ALL", "LIVE"]),
    __metadata("design:type", String)
], OrderQueryDto.prototype, "status", void 0);
__decorate([
    IsOptional(),
    IsIn(ORDER_PRIORITIES),
    __metadata("design:type", String)
], OrderQueryDto.prototype, "priority", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], OrderQueryDto.prototype, "doctorId", void 0);
__decorate([
    IsOptional(),
    IsIn(ORDER_BILLS),
    __metadata("design:type", String)
], OrderQueryDto.prototype, "bill", void 0);
__decorate([
    IsOptional(),
    IsIn(ORDER_SORTS),
    __metadata("design:type", String)
], OrderQueryDto.prototype, "sort", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], OrderQueryDto.prototype, "from", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], OrderQueryDto.prototype, "to", void 0);
export { AMOUNT_PATTERN };
//# sourceMappingURL=order.dto.js.map