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
import { IsDateString, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, } from "class-validator";
import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { INVOICE_STATUSES, PAYMENT_METHODS, PAYMENT_STATUSES, } from "../../database/entities/status.js";
const AMOUNT_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;
const AMOUNT_MESSAGE = "must be a non-negative amount with at most two decimal places";
const POSITIVE_AMOUNT_PATTERN = /^(?!0+(\.0{1,2})?$)\d{1,10}(\.\d{1,2})?$/;
export class CreateInvoiceDto {
    id;
    orderId;
    additionalDiscount;
    tax;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], CreateInvoiceDto.prototype, "id", void 0);
__decorate([
    IsUUID("4"),
    __metadata("design:type", String)
], CreateInvoiceDto.prototype, "orderId", void 0);
__decorate([
    IsOptional(),
    Matches(AMOUNT_PATTERN, { message: `additionalDiscount ${AMOUNT_MESSAGE}` }),
    __metadata("design:type", String)
], CreateInvoiceDto.prototype, "additionalDiscount", void 0);
__decorate([
    IsOptional(),
    Matches(AMOUNT_PATTERN, { message: `tax ${AMOUNT_MESSAGE}` }),
    __metadata("design:type", String)
], CreateInvoiceDto.prototype, "tax", void 0);
export class CreatePaymentDto {
    id;
    invoiceId;
    amount;
    method;
    reference;
    paidAt;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], CreatePaymentDto.prototype, "id", void 0);
__decorate([
    IsUUID("4"),
    __metadata("design:type", String)
], CreatePaymentDto.prototype, "invoiceId", void 0);
__decorate([
    Matches(POSITIVE_AMOUNT_PATTERN, {
        message: "amount must be a positive value with at most two decimal places",
    }),
    __metadata("design:type", String)
], CreatePaymentDto.prototype, "amount", void 0);
__decorate([
    IsIn(PAYMENT_METHODS),
    __metadata("design:type", String)
], CreatePaymentDto.prototype, "method", void 0);
__decorate([
    IsOptional(),
    MaxLength(100),
    __metadata("design:type", String)
], CreatePaymentDto.prototype, "reference", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], CreatePaymentDto.prototype, "paidAt", void 0);
export class VoidPaymentDto {
    reason;
}
__decorate([
    Transform(({ value }) => (typeof value === "string" ? value.trim() : value)),
    IsString(),
    IsNotEmpty({ message: "Say why this payment is being cancelled." }),
    MaxLength(300),
    __metadata("design:type", String)
], VoidPaymentDto.prototype, "reason", void 0);
export const INVOICE_AGES = ["0_7", "8_30", "31_90", "OVER_90"];
export const INVOICE_SORTS = ["NEWEST", "OLDEST", "LARGEST_DUE"];
export class InvoiceQueryDto extends PaginationQueryDto {
    orderId;
    patientId;
    branchId;
    status;
    from;
    to;
    doctorId;
    age;
    sort;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], InvoiceQueryDto.prototype, "orderId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], InvoiceQueryDto.prototype, "patientId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], InvoiceQueryDto.prototype, "branchId", void 0);
__decorate([
    IsOptional(),
    IsIn([...INVOICE_STATUSES, "ALL", "OUTSTANDING"]),
    __metadata("design:type", String)
], InvoiceQueryDto.prototype, "status", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], InvoiceQueryDto.prototype, "from", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], InvoiceQueryDto.prototype, "to", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], InvoiceQueryDto.prototype, "doctorId", void 0);
__decorate([
    IsOptional(),
    IsIn(INVOICE_AGES),
    __metadata("design:type", String)
], InvoiceQueryDto.prototype, "age", void 0);
__decorate([
    IsOptional(),
    IsIn(INVOICE_SORTS),
    __metadata("design:type", Object)
], InvoiceQueryDto.prototype, "sort", void 0);
export class PaymentQueryDto extends PaginationQueryDto {
    invoiceId;
    branchId;
    method;
    status;
    from;
    to;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], PaymentQueryDto.prototype, "invoiceId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], PaymentQueryDto.prototype, "branchId", void 0);
__decorate([
    IsOptional(),
    IsIn(PAYMENT_METHODS),
    __metadata("design:type", String)
], PaymentQueryDto.prototype, "method", void 0);
__decorate([
    IsOptional(),
    IsIn([...PAYMENT_STATUSES, "ALL"]),
    __metadata("design:type", String)
], PaymentQueryDto.prototype, "status", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], PaymentQueryDto.prototype, "from", void 0);
__decorate([
    IsOptional(),
    IsDateString({ strict: true }),
    __metadata("design:type", String)
], PaymentQueryDto.prototype, "to", void 0);
export const BILL_PAGE_SIZES = ["A5", "A4"];
export class BillRenderQueryDto {
    pageSize;
}
__decorate([
    IsOptional(),
    IsIn([...BILL_PAGE_SIZES]),
    __metadata("design:type", String)
], BillRenderQueryDto.prototype, "pageSize", void 0);
//# sourceMappingURL=billing.dto.js.map