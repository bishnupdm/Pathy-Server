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
import { BaseEntity, MONEY_COLUMN, VERSION_COLUMN } from "../../database/entities/columns.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";
let Test = class Test extends BaseEntity {
    tenantId;
    tenant;
    departmentId;
    name;
    code;
    description;
    resultType;
    method;
    requiresSpecimen;
    sampleTypeId;
    containerId;
    price;
    turnaroundTime;
    status;
    version;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], Test.prototype, "tenantId", void 0);
__decorate([
    ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "tenant_id" }),
    __metadata("design:type", Tenant)
], Test.prototype, "tenant", void 0);
__decorate([
    Column({ name: "department_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Test.prototype, "departmentId", void 0);
__decorate([
    Column({ name: "name", type: "varchar", length: 200 }),
    __metadata("design:type", String)
], Test.prototype, "name", void 0);
__decorate([
    Column({ name: "code", type: "varchar", length: 50 }),
    __metadata("design:type", String)
], Test.prototype, "code", void 0);
__decorate([
    Column({ name: "description", type: "text", nullable: true }),
    __metadata("design:type", Object)
], Test.prototype, "description", void 0);
__decorate([
    Column({ name: "result_type", type: "varchar", length: 20, default: "QUANTITATIVE" }),
    __metadata("design:type", String)
], Test.prototype, "resultType", void 0);
__decorate([
    Column({ name: "method", type: "varchar", length: 200, nullable: true }),
    __metadata("design:type", Object)
], Test.prototype, "method", void 0);
__decorate([
    Column({ name: "requires_specimen", type: "boolean", default: true }),
    __metadata("design:type", Boolean)
], Test.prototype, "requiresSpecimen", void 0);
__decorate([
    Column({ name: "sample_type_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Test.prototype, "sampleTypeId", void 0);
__decorate([
    Column({ name: "container_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Test.prototype, "containerId", void 0);
__decorate([
    Column({ name: "price", ...MONEY_COLUMN, default: 0 }),
    __metadata("design:type", String)
], Test.prototype, "price", void 0);
__decorate([
    Column({ name: "turnaround_time", type: "integer", nullable: true }),
    __metadata("design:type", Object)
], Test.prototype, "turnaroundTime", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" }),
    __metadata("design:type", String)
], Test.prototype, "status", void 0);
__decorate([
    Column(VERSION_COLUMN),
    __metadata("design:type", Number)
], Test.prototype, "version", void 0);
Test = __decorate([
    Entity("tests"),
    Index("uq_tests_tenant_code", ["tenantId", "code"], { unique: true }),
    Index("ix_tests_tenant", ["tenantId"]),
    Index("ix_tests_department", ["departmentId"]),
    Index("ix_tests_sample_type", ["sampleTypeId"]),
    Index("ix_tests_container", ["containerId"])
], Test);
export { Test };
//# sourceMappingURL=test.entity.js.map