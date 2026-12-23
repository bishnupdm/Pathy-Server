var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from "typeorm";
import { BaseEntity, MONEY_COLUMN, VERSION_COLUMN } from "../../database/entities/columns.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { Order } from "../../orders/entities/order.entity.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";
import { Payment } from "./payment.entity.js";
let Invoice = class Invoice extends BaseEntity {
    tenantId;
    tenant;
    branchId;
    branch;
    orderId;
    order;
    invoiceNumber;
    subtotal;
    discount;
    tax;
    total;
    paidAmount;
    balanceAmount;
    status;
    version;
    templateVersionId;
    payments;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], Invoice.prototype, "tenantId", void 0);
__decorate([
    ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "tenant_id" }),
    __metadata("design:type", Tenant)
], Invoice.prototype, "tenant", void 0);
__decorate([
    Column({ name: "branch_id", type: "uuid" }),
    __metadata("design:type", String)
], Invoice.prototype, "branchId", void 0);
__decorate([
    ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "branch_id" }),
    __metadata("design:type", Branch)
], Invoice.prototype, "branch", void 0);
__decorate([
    Column({ name: "order_id", type: "uuid" }),
    __metadata("design:type", String)
], Invoice.prototype, "orderId", void 0);
__decorate([
    ManyToOne(() => Order, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "order_id" }),
    __metadata("design:type", Object)
], Invoice.prototype, "order", void 0);
__decorate([
    Column({ name: "invoice_number", type: "varchar", length: 50 }),
    __metadata("design:type", String)
], Invoice.prototype, "invoiceNumber", void 0);
__decorate([
    Column({ name: "subtotal", ...MONEY_COLUMN, default: 0 }),
    __metadata("design:type", String)
], Invoice.prototype, "subtotal", void 0);
__decorate([
    Column({ name: "discount", ...MONEY_COLUMN, default: 0 }),
    __metadata("design:type", String)
], Invoice.prototype, "discount", void 0);
__decorate([
    Column({ name: "tax", ...MONEY_COLUMN, default: 0 }),
    __metadata("design:type", String)
], Invoice.prototype, "tax", void 0);
__decorate([
    Column({ name: "total", ...MONEY_COLUMN, insert: false, update: false }),
    __metadata("design:type", String)
], Invoice.prototype, "total", void 0);
__decorate([
    Column({ name: "paid_amount", ...MONEY_COLUMN, default: 0 }),
    __metadata("design:type", String)
], Invoice.prototype, "paidAmount", void 0);
__decorate([
    Column({ name: "balance_amount", ...MONEY_COLUMN, insert: false, update: false }),
    __metadata("design:type", String)
], Invoice.prototype, "balanceAmount", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "ISSUED" }),
    __metadata("design:type", String)
], Invoice.prototype, "status", void 0);
__decorate([
    Column(VERSION_COLUMN),
    __metadata("design:type", Number)
], Invoice.prototype, "version", void 0);
__decorate([
    Column({ name: "template_version_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Invoice.prototype, "templateVersionId", void 0);
__decorate([
    OneToMany(() => Payment, (payment) => payment.invoice),
    __metadata("design:type", Array)
], Invoice.prototype, "payments", void 0);
Invoice = __decorate([
    Entity("invoices"),
    Index("uq_invoices_tenant_branch_number", ["tenantId", "branchId", "invoiceNumber"], {
        unique: true,
    }),
    Index("ix_invoices_tenant", ["tenantId"]),
    Index("ix_invoices_branch_created", ["tenantId", "branchId", "createdAt"])
], Invoice);
export { Invoice };
//# sourceMappingURL=invoice.entity.js.map