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
import { BaseEntity, MEASUREMENT_COLUMN, VERSION_COLUMN } from "../../database/entities/columns.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { ReferenceRange } from "../../master-data/entities/reference-range.entity.js";
import { TestParameter } from "../../master-data/entities/test-parameter.entity.js";
import { OrderItem } from "../../orders/entities/order-item.entity.js";
import { Sample } from "../../samples/entities/sample.entity.js";
let Result = class Result extends BaseEntity {
    tenantId;
    branchId;
    branch;
    orderItemId;
    orderItem;
    testParameterId;
    testParameter;
    sampleId;
    sample;
    valueNumeric;
    valueText;
    unit;
    flag;
    status;
    referenceRangeId;
    referenceRange;
    previousResultId;
    previousResult;
    deltaPercent;
    enteredBy;
    verifiedBy;
    verifiedAt;
    version;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], Result.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "branch_id", type: "uuid" }),
    __metadata("design:type", String)
], Result.prototype, "branchId", void 0);
__decorate([
    ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "branch_id" }),
    __metadata("design:type", Branch)
], Result.prototype, "branch", void 0);
__decorate([
    Column({ name: "order_item_id", type: "uuid" }),
    __metadata("design:type", String)
], Result.prototype, "orderItemId", void 0);
__decorate([
    ManyToOne(() => OrderItem, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "order_item_id" }),
    __metadata("design:type", Object)
], Result.prototype, "orderItem", void 0);
__decorate([
    Column({ name: "test_parameter_id", type: "uuid" }),
    __metadata("design:type", String)
], Result.prototype, "testParameterId", void 0);
__decorate([
    ManyToOne(() => TestParameter, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "test_parameter_id" }),
    __metadata("design:type", TestParameter)
], Result.prototype, "testParameter", void 0);
__decorate([
    Column({ name: "sample_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Result.prototype, "sampleId", void 0);
__decorate([
    ManyToOne(() => Sample, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "sample_id" }),
    __metadata("design:type", Object)
], Result.prototype, "sample", void 0);
__decorate([
    Column({ name: "value_numeric", ...MEASUREMENT_COLUMN, nullable: true }),
    __metadata("design:type", Object)
], Result.prototype, "valueNumeric", void 0);
__decorate([
    Column({ name: "value_text", type: "text", nullable: true }),
    __metadata("design:type", Object)
], Result.prototype, "valueText", void 0);
__decorate([
    Column({ name: "unit", type: "varchar", length: 50, nullable: true }),
    __metadata("design:type", Object)
], Result.prototype, "unit", void 0);
__decorate([
    Column({ name: "flag", type: "varchar", length: 20, nullable: true }),
    __metadata("design:type", Object)
], Result.prototype, "flag", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "DRAFT" }),
    __metadata("design:type", String)
], Result.prototype, "status", void 0);
__decorate([
    Column({ name: "reference_range_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Result.prototype, "referenceRangeId", void 0);
__decorate([
    ManyToOne(() => ReferenceRange, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "reference_range_id" }),
    __metadata("design:type", Object)
], Result.prototype, "referenceRange", void 0);
__decorate([
    Column({ name: "previous_result_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Result.prototype, "previousResultId", void 0);
__decorate([
    ManyToOne(() => Result, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "previous_result_id" }),
    __metadata("design:type", Object)
], Result.prototype, "previousResult", void 0);
__decorate([
    Column({ name: "delta_percent", type: "numeric", nullable: true }),
    __metadata("design:type", Object)
], Result.prototype, "deltaPercent", void 0);
__decorate([
    Column({ name: "entered_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Result.prototype, "enteredBy", void 0);
__decorate([
    Column({ name: "verified_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Result.prototype, "verifiedBy", void 0);
__decorate([
    Column({ name: "verified_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], Result.prototype, "verifiedAt", void 0);
__decorate([
    Column(VERSION_COLUMN),
    __metadata("design:type", Number)
], Result.prototype, "version", void 0);
Result = __decorate([
    Entity("results"),
    Index("uq_results_order_item_parameter", ["orderItemId", "testParameterId"], { unique: true }),
    Index("ix_results_tenant", ["tenantId"]),
    Index("ix_results_order_item", ["tenantId", "orderItemId"])
], Result);
export { Result };
//# sourceMappingURL=result.entity.js.map