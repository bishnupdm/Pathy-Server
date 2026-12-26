var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { BaseEntity, MONEY_COLUMN } from "../../database/entities/columns.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";
import { User } from "../../users/entities/user.entity.js";
import { Invoice } from "./invoice.entity.js";
let Payment = class Payment extends BaseEntity {
    tenantId;
    tenant;
    branchId;
    branch;
    invoiceId;
    invoice;
    paymentNumber;
    amount;
    method;
    status;
    reference;
    paidAt;
    createdBy;
    createdByUser;
    voidReason;
    voidedAt;
    voidedBy;
    voidedByUser;
    templateVersionId;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], Payment.prototype, "tenantId", void 0);
__decorate([
    ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "tenant_id" }),
    __metadata("design:type", Tenant)
], Payment.prototype, "tenant", void 0);
__decorate([
    Column({ name: "branch_id", type: "uuid" }),
    __metadata("design:type", String)
], Payment.prototype, "branchId", void 0);
__decorate([
    ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "branch_id" }),
    __metadata("design:type", Branch)
], Payment.prototype, "branch", void 0);
__decorate([
    Column({ name: "invoice_id", type: "uuid" }),
    __metadata("design:type", String)
], Payment.prototype, "invoiceId", void 0);
__decorate([
    ManyToOne(() => Invoice, (invoice) => invoice.payments, {
        onDelete: "RESTRICT",
        nullable: false,
    }),
    JoinColumn({ name: "invoice_id" }),
    __metadata("design:type", Object)
], Payment.prototype, "invoice", void 0);
__decorate([
    Column({ name: "payment_number", type: "varchar", length: 50 }),
    __metadata("design:type", String)
], Payment.prototype, "paymentNumber", void 0);
__decorate([
    Column({ name: "amount", ...MONEY_COLUMN }),
    __metadata("design:type", String)
], Payment.prototype, "amount", void 0);
__decorate([
    Column({ name: "method", type: "varchar", length: 20 }),
    __metadata("design:type", String)
], Payment.prototype, "method", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "COMPLETED" }),
    __metadata("design:type", String)
], Payment.prototype, "status", void 0);
__decorate([
    Column({ name: "reference", type: "varchar", length: 100, nullable: true }),
    __metadata("design:type", Object)
], Payment.prototype, "reference", void 0);
__decorate([
    Column({ name: "paid_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], Payment.prototype, "paidAt", void 0);
__decorate([
    Column({ name: "created_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Payment.prototype, "createdBy", void 0);
__decorate([
    ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "created_by" }),
    __metadata("design:type", Object)
], Payment.prototype, "createdByUser", void 0);
__decorate([
    Column({ name: "void_reason", type: "varchar", length: 300, nullable: true }),
    __metadata("design:type", Object)
], Payment.prototype, "voidReason", void 0);
__decorate([
    Column({ name: "voided_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], Payment.prototype, "voidedAt", void 0);
__decorate([
    Column({ name: "voided_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Payment.prototype, "voidedBy", void 0);
__decorate([
    ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "voided_by" }),
    __metadata("design:type", Object)
], Payment.prototype, "voidedByUser", void 0);
__decorate([
    Column({ name: "template_version_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Payment.prototype, "templateVersionId", void 0);
Payment = __decorate([
    Entity("payments"),
    Index("uq_payments_tenant_branch_number", ["tenantId", "branchId", "paymentNumber"], {
        unique: true,
    }),
    Index("ix_payments_invoice", ["tenantId", "invoiceId"]),
    Index("ix_payments_tenant", ["tenantId"]),
    Index("ix_payments_branch_paid_at", ["tenantId", "branchId", "paidAt"])
], Payment);
export { Payment };
//# sourceMappingURL=payment.entity.js.map