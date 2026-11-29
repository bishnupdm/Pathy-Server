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
import { Package } from "../../master-data/entities/package.entity.js";
import { Test } from "../../master-data/entities/test.entity.js";
import { Order } from "./order.entity.js";
let OrderItem = class OrderItem extends BaseEntity {
    tenantId;
    orderId;
    order;
    testId;
    test;
    packageId;
    package;
    price;
    discount;
    netAmount;
    status;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], OrderItem.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "order_id", type: "uuid" }),
    __metadata("design:type", String)
], OrderItem.prototype, "orderId", void 0);
__decorate([
    ManyToOne(() => Order, (order) => order.items, { onDelete: "CASCADE", nullable: false }),
    JoinColumn({ name: "order_id" }),
    __metadata("design:type", Object)
], OrderItem.prototype, "order", void 0);
__decorate([
    Column({ name: "test_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], OrderItem.prototype, "testId", void 0);
__decorate([
    ManyToOne(() => Test, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "test_id" }),
    __metadata("design:type", Object)
], OrderItem.prototype, "test", void 0);
__decorate([
    Column({ name: "package_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], OrderItem.prototype, "packageId", void 0);
__decorate([
    ManyToOne(() => Package, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "package_id" }),
    __metadata("design:type", Object)
], OrderItem.prototype, "package", void 0);
__decorate([
    Column({ name: "price", ...MONEY_COLUMN, default: 0 }),
    __metadata("design:type", String)
], OrderItem.prototype, "price", void 0);
__decorate([
    Column({ name: "discount", ...MONEY_COLUMN, default: 0 }),
    __metadata("design:type", String)
], OrderItem.prototype, "discount", void 0);
__decorate([
    Column({ name: "net_amount", ...MONEY_COLUMN, insert: false, update: false }),
    __metadata("design:type", String)
], OrderItem.prototype, "netAmount", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "PENDING" }),
    __metadata("design:type", String)
], OrderItem.prototype, "status", void 0);
OrderItem = __decorate([
    Entity("order_items"),
    Index("ix_order_items_order", ["orderId"]),
    Index("ix_order_items_tenant", ["tenantId"]),
    Index("ix_order_items_test", ["tenantId", "testId"])
], OrderItem);
export { OrderItem };
//# sourceMappingURL=order-item.entity.js.map