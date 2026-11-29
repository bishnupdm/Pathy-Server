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
import { Branch } from "../../branch/entities/branch.entity.js";
import { OrderItem } from "../../orders/entities/order-item.entity.js";
import { Sample } from "../../samples/entities/sample.entity.js";
import { MicroIsolate } from "./micro-isolate.entity.js";
let MicroResult = class MicroResult extends BaseEntity {
    tenantId;
    branchId;
    branch;
    orderItemId;
    orderItem;
    sampleId;
    sample;
    cultureResult;
    colonyCount;
    note;
    status;
    isolates;
    enteredBy;
    verifiedBy;
    verifiedAt;
    version;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], MicroResult.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "branch_id", type: "uuid" }),
    __metadata("design:type", String)
], MicroResult.prototype, "branchId", void 0);
__decorate([
    ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "branch_id" }),
    __metadata("design:type", Branch)
], MicroResult.prototype, "branch", void 0);
__decorate([
    Column({ name: "order_item_id", type: "uuid" }),
    __metadata("design:type", String)
], MicroResult.prototype, "orderItemId", void 0);
__decorate([
    ManyToOne(() => OrderItem, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "order_item_id" }),
    __metadata("design:type", Object)
], MicroResult.prototype, "orderItem", void 0);
__decorate([
    Column({ name: "sample_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], MicroResult.prototype, "sampleId", void 0);
__decorate([
    ManyToOne(() => Sample, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "sample_id" }),
    __metadata("design:type", Object)
], MicroResult.prototype, "sample", void 0);
__decorate([
    Column({ name: "culture_result", type: "varchar", length: 20, nullable: true }),
    __metadata("design:type", Object)
], MicroResult.prototype, "cultureResult", void 0);
__decorate([
    Column({ name: "colony_count", type: "varchar", length: 100, nullable: true }),
    __metadata("design:type", Object)
], MicroResult.prototype, "colonyCount", void 0);
__decorate([
    Column({ name: "note", type: "text", nullable: true }),
    __metadata("design:type", Object)
], MicroResult.prototype, "note", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "DRAFT" }),
    __metadata("design:type", String)
], MicroResult.prototype, "status", void 0);
__decorate([
    OneToMany(() => MicroIsolate, (isolate) => isolate.microResult),
    __metadata("design:type", Array)
], MicroResult.prototype, "isolates", void 0);
__decorate([
    Column({ name: "entered_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], MicroResult.prototype, "enteredBy", void 0);
__decorate([
    Column({ name: "verified_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], MicroResult.prototype, "verifiedBy", void 0);
__decorate([
    Column({ name: "verified_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], MicroResult.prototype, "verifiedAt", void 0);
__decorate([
    Column(VERSION_COLUMN),
    __metadata("design:type", Number)
], MicroResult.prototype, "version", void 0);
MicroResult = __decorate([
    Entity("micro_results"),
    Index("uq_micro_results_order_item", ["orderItemId"], { unique: true }),
    Index("ix_micro_results_tenant", ["tenantId"])
], MicroResult);
export { MicroResult };
//# sourceMappingURL=micro-result.entity.js.map