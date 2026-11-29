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
import { Patient } from "../../patients/entities/patient.entity.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";
import { Visit } from "../../visits/entities/visit.entity.js";
import { OrderItem } from "./order-item.entity.js";
let Order = class Order extends BaseEntity {
    tenantId;
    tenant;
    branchId;
    branch;
    patientId;
    patient;
    visitId;
    visit;
    orderNumber;
    status;
    priority;
    totalAmount;
    discountAmount;
    netAmount;
    createdBy;
    version;
    items;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], Order.prototype, "tenantId", void 0);
__decorate([
    ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "tenant_id" }),
    __metadata("design:type", Tenant)
], Order.prototype, "tenant", void 0);
__decorate([
    Column({ name: "branch_id", type: "uuid" }),
    __metadata("design:type", String)
], Order.prototype, "branchId", void 0);
__decorate([
    ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "branch_id" }),
    __metadata("design:type", Branch)
], Order.prototype, "branch", void 0);
__decorate([
    Column({ name: "patient_id", type: "uuid" }),
    __metadata("design:type", String)
], Order.prototype, "patientId", void 0);
__decorate([
    ManyToOne(() => Patient, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "patient_id" }),
    __metadata("design:type", Patient)
], Order.prototype, "patient", void 0);
__decorate([
    Column({ name: "visit_id", type: "uuid" }),
    __metadata("design:type", String)
], Order.prototype, "visitId", void 0);
__decorate([
    ManyToOne(() => Visit, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "visit_id" }),
    __metadata("design:type", Visit)
], Order.prototype, "visit", void 0);
__decorate([
    Column({ name: "order_number", type: "varchar", length: 50 }),
    __metadata("design:type", String)
], Order.prototype, "orderNumber", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "CONFIRMED" }),
    __metadata("design:type", String)
], Order.prototype, "status", void 0);
__decorate([
    Column({ name: "priority", type: "varchar", length: 20, default: "ROUTINE" }),
    __metadata("design:type", String)
], Order.prototype, "priority", void 0);
__decorate([
    Column({ name: "total_amount", ...MONEY_COLUMN, default: 0 }),
    __metadata("design:type", String)
], Order.prototype, "totalAmount", void 0);
__decorate([
    Column({ name: "discount_amount", ...MONEY_COLUMN, default: 0 }),
    __metadata("design:type", String)
], Order.prototype, "discountAmount", void 0);
__decorate([
    Column({ name: "net_amount", ...MONEY_COLUMN, default: 0 }),
    __metadata("design:type", String)
], Order.prototype, "netAmount", void 0);
__decorate([
    Column({ name: "created_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Order.prototype, "createdBy", void 0);
__decorate([
    Column(VERSION_COLUMN),
    __metadata("design:type", Number)
], Order.prototype, "version", void 0);
__decorate([
    OneToMany(() => OrderItem, (item) => item.order),
    __metadata("design:type", Array)
], Order.prototype, "items", void 0);
Order = __decorate([
    Entity("orders"),
    Index("uq_orders_tenant_branch_number", ["tenantId", "branchId", "orderNumber"], { unique: true }),
    Index("ix_orders_tenant", ["tenantId"]),
    Index("ix_orders_visit", ["tenantId", "visitId"]),
    Index("ix_orders_patient", ["tenantId", "patientId"]),
    Index("ix_orders_branch_created", ["tenantId", "branchId", "createdAt"])
], Order);
export { Order };
//# sourceMappingURL=order.entity.js.map