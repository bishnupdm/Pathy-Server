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
let PackageTest = class PackageTest extends BaseEntity {
    tenantId;
    packageId;
    testId;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], PackageTest.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "package_id", type: "uuid" }),
    __metadata("design:type", String)
], PackageTest.prototype, "packageId", void 0);
__decorate([
    Column({ name: "test_id", type: "uuid" }),
    __metadata("design:type", String)
], PackageTest.prototype, "testId", void 0);
PackageTest = __decorate([
    Entity("package_tests"),
    Index("uq_package_tests_package_test", ["packageId", "testId"], { unique: true }),
    Index("ix_package_tests_test", ["testId"]),
    Index("ix_package_tests_tenant", ["tenantId"])
], PackageTest);
export { PackageTest };
//# sourceMappingURL=package-test.entity.js.map