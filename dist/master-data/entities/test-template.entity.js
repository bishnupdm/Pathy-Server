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
let TestTemplate = class TestTemplate extends BaseEntity {
    tenantId;
    testId;
    kind;
    title;
    body;
    displayOrder;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], TestTemplate.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "test_id", type: "uuid" }),
    __metadata("design:type", String)
], TestTemplate.prototype, "testId", void 0);
__decorate([
    Column({ name: "kind", type: "varchar", length: 20, default: "INTERPRETATION" }),
    __metadata("design:type", String)
], TestTemplate.prototype, "kind", void 0);
__decorate([
    Column({ name: "title", type: "varchar", length: 200 }),
    __metadata("design:type", String)
], TestTemplate.prototype, "title", void 0);
__decorate([
    Column({ name: "body", type: "text" }),
    __metadata("design:type", String)
], TestTemplate.prototype, "body", void 0);
__decorate([
    Column({ name: "display_order", type: "integer", default: 0 }),
    __metadata("design:type", Number)
], TestTemplate.prototype, "displayOrder", void 0);
TestTemplate = __decorate([
    Entity("test_templates"),
    Index("ix_test_templates_test", ["tenantId", "testId", "kind", "displayOrder"]),
    Index("ix_test_templates_tenant", ["tenantId"])
], TestTemplate);
export { TestTemplate };
//# sourceMappingURL=test-template.entity.js.map