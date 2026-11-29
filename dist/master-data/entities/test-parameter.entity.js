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
import { BaseEntity } from "../../database/entities/columns.js";
let TestParameter = class TestParameter extends BaseEntity {
    tenantId;
    testId;
    name;
    code;
    dataType;
    unit;
    isCalculated;
    formula;
    displayOrder;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], TestParameter.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "test_id", type: "uuid" }),
    __metadata("design:type", String)
], TestParameter.prototype, "testId", void 0);
__decorate([
    Column({ name: "name", type: "varchar", length: 200 }),
    __metadata("design:type", String)
], TestParameter.prototype, "name", void 0);
__decorate([
    Column({ name: "code", type: "varchar", length: 50 }),
    __metadata("design:type", String)
], TestParameter.prototype, "code", void 0);
__decorate([
    Column({ name: "data_type", type: "varchar", length: 20, default: "NUMERIC" }),
    __metadata("design:type", String)
], TestParameter.prototype, "dataType", void 0);
__decorate([
    Column({ name: "unit", type: "varchar", length: 50, nullable: true }),
    __metadata("design:type", Object)
], TestParameter.prototype, "unit", void 0);
__decorate([
    Column({ name: "is_calculated", type: "boolean", default: false }),
    __metadata("design:type", Boolean)
], TestParameter.prototype, "isCalculated", void 0);
__decorate([
    Column({ name: "formula", type: "text", nullable: true }),
    __metadata("design:type", Object)
], TestParameter.prototype, "formula", void 0);
__decorate([
    Column({ name: "display_order", type: "integer", default: 0 }),
    __metadata("design:type", Number)
], TestParameter.prototype, "displayOrder", void 0);
TestParameter = __decorate([
    Entity("test_parameters"),
    Index("uq_test_parameters_test_code", ["testId", "code"], { unique: true }),
    Index("ix_test_parameters_test", ["testId"]),
    Index("ix_test_parameters_tenant", ["tenantId"])
], TestParameter);
export { TestParameter };
//# sourceMappingURL=test-parameter.entity.js.map