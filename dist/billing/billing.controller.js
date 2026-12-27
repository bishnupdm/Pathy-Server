var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, Res, } from "@nestjs/common";
import { HEAVY, RequestCost } from "../auth/decorators/request-cost.decorator.js";
import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import { BillingService } from "./billing.service.js";
import { ReceiptService } from "./document/receipt.service.js";
import { BillService } from "./document/bill.service.js";
import { BillRenderQueryDto, CreateInvoiceDto, CreatePaymentDto, InvoiceQueryDto, PaymentQueryDto, VoidPaymentDto, } from "./dto/billing.dto.js";
let InvoicesController = class InvoicesController {
    billing;
    bills;
    constructor(billing, bills) {
        this.billing = billing;
        this.bills = bills;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.billing.listInvoices(tenant, query);
        return withMeta(rows, meta);
    }
    summary(tenant, query) {
        return this.billing.summariseInvoices(tenant, query);
    }
    ageing(tenant, query) {
        return this.billing.ageing(tenant, query);
    }
    findOne(tenant, id) {
        return this.billing.findInvoice(tenant, id);
    }
    async payments(tenant, id, query) {
        const invoice = await this.billing.findInvoice(tenant, id);
        const { rows, meta } = await this.billing.listPayments(tenant, {
            ...query,
            invoiceId: invoice.id,
        });
        return withMeta(rows, meta);
    }
    create(tenant, dto) {
        return this.billing.createInvoice(tenant, dto);
    }
    cancel(tenant, id) {
        return this.billing.cancelInvoice(tenant, id);
    }
    bill(tenant, id) {
        return this.bills.document(tenant, id);
    }
    async billPdf(tenant, id, query, response) {
        const invoice = await this.billing.findInvoice(tenant, id);
        const pdf = await this.bills.pdfFor(tenant, id, query.pageSize);
        response
            .status(HttpStatus.OK)
            .setHeader("Content-Type", "application/pdf")
            .setHeader("Content-Length", String(pdf.length))
            .setHeader("Cache-Control", "no-store")
            .setHeader("Content-Disposition", `inline; filename="bill-${invoice.invoiceNumber}.pdf"`)
            .send(pdf);
    }
};
__decorate([
    RequirePermissions("billing:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, InvoiceQueryDto]),
    __metadata("design:returntype", Promise)
], InvoicesController.prototype, "list", null);
__decorate([
    RequirePermissions("billing:read"),
    Get("summary"),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, InvoiceQueryDto]),
    __metadata("design:returntype", void 0)
], InvoicesController.prototype, "summary", null);
__decorate([
    RequirePermissions("billing:read"),
    Get("ageing"),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, InvoiceQueryDto]),
    __metadata("design:returntype", void 0)
], InvoicesController.prototype, "ageing", null);
__decorate([
    RequirePermissions("billing:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InvoicesController.prototype, "findOne", null);
__decorate([
    RequirePermissions("payment:read"),
    Get(":id/payments"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, PaymentQueryDto]),
    __metadata("design:returntype", Promise)
], InvoicesController.prototype, "payments", null);
__decorate([
    RequirePermissions("billing:create"),
    Post(),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CreateInvoiceDto]),
    __metadata("design:returntype", void 0)
], InvoicesController.prototype, "create", null);
__decorate([
    RequirePermissions("billing:create"),
    Post(":id/cancel"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InvoicesController.prototype, "cancel", null);
__decorate([
    RequirePermissions("billing:read"),
    Get(":id/bill"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InvoicesController.prototype, "bill", null);
__decorate([
    RequirePermissions("billing:read"),
    RequestCost(HEAVY),
    Get(":id/bill.pdf"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Query()),
    __param(3, Res()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, BillRenderQueryDto, Object]),
    __metadata("design:returntype", Promise)
], InvoicesController.prototype, "billPdf", null);
InvoicesController = __decorate([
    Controller({ path: "invoices", version: "1" }),
    __metadata("design:paramtypes", [BillingService,
        BillService])
], InvoicesController);
export { InvoicesController };
let PaymentsController = class PaymentsController {
    billing;
    receipts;
    constructor(billing, receipts) {
        this.billing = billing;
        this.receipts = receipts;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.billing.listPayments(tenant, query);
        return withMeta(rows, meta);
    }
    findOne(tenant, id) {
        return this.billing.findPayment(tenant, id);
    }
    create(tenant, dto) {
        return this.billing.recordPayment(tenant, dto);
    }
    void(tenant, id, dto) {
        return this.billing.voidPayment(tenant, id, dto.reason);
    }
    receipt(tenant, id) {
        return this.receipts.document(tenant, id);
    }
    async receiptPdf(tenant, id, response) {
        const payment = await this.billing.findPayment(tenant, id);
        const pdf = await this.receipts.pdfFor(tenant, id);
        response
            .status(HttpStatus.OK)
            .setHeader("Content-Type", "application/pdf")
            .setHeader("Content-Length", String(pdf.length))
            .setHeader("Cache-Control", "no-store")
            .setHeader("Content-Disposition", `inline; filename="receipt-${payment.paymentNumber}.pdf"`)
            .send(pdf);
    }
};
__decorate([
    RequirePermissions("payment:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, PaymentQueryDto]),
    __metadata("design:returntype", Promise)
], PaymentsController.prototype, "list", null);
__decorate([
    RequirePermissions("payment:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PaymentsController.prototype, "findOne", null);
__decorate([
    RequirePermissions("payment:create"),
    Post(),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CreatePaymentDto]),
    __metadata("design:returntype", void 0)
], PaymentsController.prototype, "create", null);
__decorate([
    RequirePermissions("payment:refund"),
    Post(":id/void"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, VoidPaymentDto]),
    __metadata("design:returntype", void 0)
], PaymentsController.prototype, "void", null);
__decorate([
    RequirePermissions("payment:read"),
    Get(":id/receipt"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PaymentsController.prototype, "receipt", null);
__decorate([
    RequirePermissions("payment:read"),
    RequestCost(HEAVY),
    Get(":id/receipt.pdf"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Res()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", Promise)
], PaymentsController.prototype, "receiptPdf", null);
PaymentsController = __decorate([
    Controller({ path: "payments", version: "1" }),
    __metadata("design:paramtypes", [BillingService,
        ReceiptService])
], PaymentsController);
export { PaymentsController };
//# sourceMappingURL=billing.controller.js.map