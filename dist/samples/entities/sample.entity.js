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
import { BaseEntity, VERSION_COLUMN } from "../../database/entities/columns.js";
import { Container } from "../../master-data/entities/container.entity.js";
import { SampleType } from "../../master-data/entities/sample-type.entity.js";
import { Order } from "../../orders/entities/order.entity.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { SampleItem } from "./sample-item.entity.js";
let Sample = class Sample extends BaseEntity {
    tenantId;
    branchId;
    branch;
    orderId;
    order;
    sampleTypeId;
    sampleType;
    containerId;
    container;
    barcode;
    status;
    collectedAt;
    receivedAt;
    rejectedAt;
    rejectionReason;
    replacesSampleId;
    replaces;
    createdBy;
    version;
    items;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], Sample.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "branch_id", type: "uuid" }),
    __metadata("design:type", String)
], Sample.prototype, "branchId", void 0);
__decorate([
    ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "branch_id" }),
    __metadata("design:type", Branch)
], Sample.prototype, "branch", void 0);
__decorate([
    Column({ name: "order_id", type: "uuid" }),
    __metadata("design:type", String)
], Sample.prototype, "orderId", void 0);
__decorate([
    ManyToOne(() => Order, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "order_id" }),
    __metadata("design:type", Object)
], Sample.prototype, "order", void 0);
__decorate([
    Column({ name: "sample_type_id", type: "uuid" }),
    __metadata("design:type", String)
], Sample.prototype, "sampleTypeId", void 0);
__decorate([
    ManyToOne(() => SampleType, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "sample_type_id" }),
    __metadata("design:type", SampleType)
], Sample.prototype, "sampleType", void 0);
__decorate([
    Column({ name: "container_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Sample.prototype, "containerId", void 0);
__decorate([
    ManyToOne(() => Container, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "container_id" }),
    __metadata("design:type", Object)
], Sample.prototype, "container", void 0);
__decorate([
    Column({ name: "barcode", type: "varchar", length: 50 }),
    __metadata("design:type", String)
], Sample.prototype, "barcode", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "PENDING" }),
    __metadata("design:type", String)
], Sample.prototype, "status", void 0);
__decorate([
    Column({ name: "collected_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], Sample.prototype, "collectedAt", void 0);
__decorate([
    Column({ name: "received_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], Sample.prototype, "receivedAt", void 0);
__decorate([
    Column({ name: "rejected_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], Sample.prototype, "rejectedAt", void 0);
__decorate([
    Column({ name: "rejection_reason", type: "text", nullable: true }),
    __metadata("design:type", Object)
], Sample.prototype, "rejectionReason", void 0);
__decorate([
    Column({ name: "replaces_sample_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Sample.prototype, "replacesSampleId", void 0);
__decorate([
    ManyToOne(() => Sample, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "replaces_sample_id" }),
    __metadata("design:type", Object)
], Sample.prototype, "replaces", void 0);
__decorate([
    Column({ name: "created_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Sample.prototype, "createdBy", void 0);
__decorate([
    Column(VERSION_COLUMN),
    __metadata("design:type", Number)
], Sample.prototype, "version", void 0);
__decorate([
    OneToMany(() => SampleItem, (item) => item.sample),
    __metadata("design:type", Array)
], Sample.prototype, "items", void 0);
Sample = __decorate([
    Entity("samples"),
    Index("uq_samples_tenant_barcode", ["tenantId", "barcode"], { unique: true }),
    Index("ix_samples_tenant", ["tenantId"]),
    Index("ix_samples_order", ["tenantId", "orderId"])
], Sample);
export { Sample };
//# sourceMappingURL=sample.entity.js.map