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
let TestParameterOption = class TestParameterOption extends BaseEntity {
    tenantId;
    testParameterId;
    value;
    label;
    displayOrder;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], TestParameterOption.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "test_parameter_id", type: "uuid" }),
    __metadata("design:type", String)
], TestParameterOption.prototype, "testParameterId", void 0);
__decorate([
    Column({ name: "value", type: "varchar", length: 100 }),
    __metadata("design:type", String)
], TestParameterOption.prototype, "value", void 0);
__decorate([
    Column({ name: "label", type: "varchar", length: 200, nullable: true }),
    __metadata("design:type", Object)
], TestParameterOption.prototype, "label", void 0);
__decorate([
    Column({ name: "display_order", type: "integer", default: 0 }),
    __metadata("design:type", Number)
], TestParameterOption.prototype, "displayOrder", void 0);
TestParameterOption = __decorate([
    Entity("test_parameter_options"),
    Index("uq_test_parameter_options_parameter_value", ["testParameterId", "value"], { unique: true }),
    Index("ix_test_parameter_options_parameter", ["testParameterId"]),
    Index("ix_test_parameter_options_tenant", ["tenantId"])
], TestParameterOption);
export { TestParameterOption };
//# sourceMappingURL=test-parameter-option.entity.js.map