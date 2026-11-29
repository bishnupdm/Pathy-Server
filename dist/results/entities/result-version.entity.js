var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, } from "typeorm";
import { MEASUREMENT_COLUMN } from "../../database/entities/columns.js";
import { User } from "../../users/entities/user.entity.js";
import { Result } from "./result.entity.js";
let ResultVersion = class ResultVersion {
    id;
    tenantId;
    resultId;
    result;
    versionNumber;
    valueNumeric;
    valueText;
    unit;
    flag;
    status;
    reason;
    createdBy;
    author;
    createdAt;
};
__decorate([
    PrimaryGeneratedColumn("uuid", { name: "id" }),
    __metadata("design:type", String)
], ResultVersion.prototype, "id", void 0);
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], ResultVersion.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "result_id", type: "uuid" }),
    __metadata("design:type", String)
], ResultVersion.prototype, "resultId", void 0);
__decorate([
    ManyToOne(() => Result, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "result_id" }),
    __metadata("design:type", Object)
], ResultVersion.prototype, "result", void 0);
__decorate([
    Column({ name: "version_number", type: "integer" }),
    __metadata("design:type", Number)
], ResultVersion.prototype, "versionNumber", void 0);
__decorate([
    Column({ name: "value_numeric", ...MEASUREMENT_COLUMN, nullable: true }),
    __metadata("design:type", Object)
], ResultVersion.prototype, "valueNumeric", void 0);
__decorate([
    Column({ name: "value_text", type: "text", nullable: true }),
    __metadata("design:type", Object)
], ResultVersion.prototype, "valueText", void 0);
__decorate([
    Column({ name: "unit", type: "varchar", length: 50, nullable: true }),
    __metadata("design:type", Object)
], ResultVersion.prototype, "unit", void 0);
__decorate([
    Column({ name: "flag", type: "varchar", length: 20, nullable: true }),
    __metadata("design:type", Object)
], ResultVersion.prototype, "flag", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20 }),
    __metadata("design:type", String)
], ResultVersion.prototype, "status", void 0);
__decorate([
    Column({ name: "reason", type: "text", nullable: true }),
    __metadata("design:type", Object)
], ResultVersion.prototype, "reason", void 0);
__decorate([
    Column({ name: "created_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], ResultVersion.prototype, "createdBy", void 0);
__decorate([
    ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "created_by" }),
    __metadata("design:type", Object)
], ResultVersion.prototype, "author", void 0);
__decorate([
    CreateDateColumn({ name: "created_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], ResultVersion.prototype, "createdAt", void 0);
ResultVersion = __decorate([
    Entity("result_versions"),
    Index("uq_result_versions_result_number", ["resultId", "versionNumber"], { unique: true }),
    Index("ix_result_versions_tenant", ["tenantId"])
], ResultVersion);
export { ResultVersion };
//# sourceMappingURL=result-version.entity.js.map