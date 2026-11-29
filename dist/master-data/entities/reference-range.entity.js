var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Column, Entity, Index } from "typeorm";
import { BaseEntity, MEASUREMENT_COLUMN, VERSION_COLUMN } from "../../database/entities/columns.js";
let ReferenceRange = class ReferenceRange extends BaseEntity {
    tenantId;
    testParameterId;
    gender;
    ageMin;
    ageMax;
    ageUnit;
    lowValue;
    highValue;
    criticalLow;
    criticalHigh;
    effectiveFrom;
    effectiveTo;
    version;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], ReferenceRange.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "test_parameter_id", type: "uuid" }),
    __metadata("design:type", String)
], ReferenceRange.prototype, "testParameterId", void 0);
__decorate([
    Column({ name: "gender", type: "varchar", length: 10, default: "ANY" }),
    __metadata("design:type", String)
], ReferenceRange.prototype, "gender", void 0);
__decorate([
    Column({ name: "age_min", type: "integer", nullable: true }),
    __metadata("design:type", Object)
], ReferenceRange.prototype, "ageMin", void 0);
__decorate([
    Column({ name: "age_max", type: "integer", nullable: true }),
    __metadata("design:type", Object)
], ReferenceRange.prototype, "ageMax", void 0);
__decorate([
    Column({ name: "age_unit", type: "varchar", length: 10, default: "YEAR" }),
    __metadata("design:type", String)
], ReferenceRange.prototype, "ageUnit", void 0);
__decorate([
    Column({ name: "low_value", ...MEASUREMENT_COLUMN, nullable: true }),
    __metadata("design:type", Object)
], ReferenceRange.prototype, "lowValue", void 0);
__decorate([
    Column({ name: "high_value", ...MEASUREMENT_COLUMN, nullable: true }),
    __metadata("design:type", Object)
], ReferenceRange.prototype, "highValue", void 0);
__decorate([
    Column({ name: "critical_low", ...MEASUREMENT_COLUMN, nullable: true }),
    __metadata("design:type", Object)
], ReferenceRange.prototype, "criticalLow", void 0);
__decorate([
    Column({ name: "critical_high", ...MEASUREMENT_COLUMN, nullable: true }),
    __metadata("design:type", Object)
], ReferenceRange.prototype, "criticalHigh", void 0);
__decorate([
    Column({ name: "effective_from", type: "timestamptz" }),
    __metadata("design:type", Date)
], ReferenceRange.prototype, "effectiveFrom", void 0);
__decorate([
    Column({ name: "effective_to", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], ReferenceRange.prototype, "effectiveTo", void 0);
__decorate([
    Column(VERSION_COLUMN),
    __metadata("design:type", Number)
], ReferenceRange.prototype, "version", void 0);
ReferenceRange = __decorate([
    Entity("reference_ranges"),
    Index("ix_reference_ranges_parameter", ["testParameterId"]),
    Index("ix_reference_ranges_tenant", ["tenantId"]),
    Index("ix_reference_ranges_effective", ["testParameterId", "effectiveFrom", "effectiveTo"])
], ReferenceRange);
export { ReferenceRange };
//# sourceMappingURL=reference-range.entity.js.map