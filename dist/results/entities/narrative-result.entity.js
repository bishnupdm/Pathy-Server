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
import { BaseEntity, VERSION_COLUMN } from "../../database/entities/columns.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { OrderItem } from "../../orders/entities/order-item.entity.js";
import { Sample } from "../../samples/entities/sample.entity.js";
let NarrativeResult = class NarrativeResult extends BaseEntity {
    tenantId;
    branchId;
    branch;
    orderItemId;
    orderItem;
    sampleId;
    sample;
    grossDescription;
    microscopy;
    impression;
    note;
    status;
    enteredBy;
    verifiedBy;
    verifiedAt;
    version;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], NarrativeResult.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "branch_id", type: "uuid" }),
    __metadata("design:type", String)
], NarrativeResult.prototype, "branchId", void 0);
__decorate([
    ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "branch_id" }),
    __metadata("design:type", Branch)
], NarrativeResult.prototype, "branch", void 0);
__decorate([
    Column({ name: "order_item_id", type: "uuid" }),
    __metadata("design:type", String)
], NarrativeResult.prototype, "orderItemId", void 0);
__decorate([
    ManyToOne(() => OrderItem, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "order_item_id" }),
    __metadata("design:type", Object)
], NarrativeResult.prototype, "orderItem", void 0);
__decorate([
    Column({ name: "sample_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResult.prototype, "sampleId", void 0);
__decorate([
    ManyToOne(() => Sample, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "sample_id" }),
    __metadata("design:type", Object)
], NarrativeResult.prototype, "sample", void 0);
__decorate([
    Column({ name: "gross_description", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResult.prototype, "grossDescription", void 0);
__decorate([
    Column({ name: "microscopy", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResult.prototype, "microscopy", void 0);
__decorate([
    Column({ name: "impression", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResult.prototype, "impression", void 0);
__decorate([
    Column({ name: "note", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResult.prototype, "note", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "DRAFT" }),
    __metadata("design:type", String)
], NarrativeResult.prototype, "status", void 0);
__decorate([
    Column({ name: "entered_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResult.prototype, "enteredBy", void 0);
__decorate([
    Column({ name: "verified_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResult.prototype, "verifiedBy", void 0);
__decorate([
    Column({ name: "verified_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResult.prototype, "verifiedAt", void 0);
__decorate([
    Column(VERSION_COLUMN),
    __metadata("design:type", Number)
], NarrativeResult.prototype, "version", void 0);
NarrativeResult = __decorate([
    Entity("narrative_results"),
    Index("uq_narrative_results_order_item", ["orderItemId"], { unique: true }),
    Index("ix_narrative_results_tenant", ["tenantId"])
], NarrativeResult);
export { NarrativeResult };
//# sourceMappingURL=narrative-result.entity.js.map