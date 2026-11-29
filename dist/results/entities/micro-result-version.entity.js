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
import { User } from "../../users/entities/user.entity.js";
import { MicroResult } from "./micro-result.entity.js";
let MicroResultVersion = class MicroResultVersion {
    id;
    tenantId;
    microResultId;
    microResult;
    versionNumber;
    cultureResult;
    colonyCount;
    note;
    isolates;
    status;
    reason;
    createdBy;
    author;
    createdAt;
};
__decorate([
    PrimaryGeneratedColumn("uuid", { name: "id" }),
    __metadata("design:type", String)
], MicroResultVersion.prototype, "id", void 0);
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], MicroResultVersion.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "micro_result_id", type: "uuid" }),
    __metadata("design:type", String)
], MicroResultVersion.prototype, "microResultId", void 0);
__decorate([
    ManyToOne(() => MicroResult, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "micro_result_id" }),
    __metadata("design:type", Object)
], MicroResultVersion.prototype, "microResult", void 0);
__decorate([
    Column({ name: "version_number", type: "integer" }),
    __metadata("design:type", Number)
], MicroResultVersion.prototype, "versionNumber", void 0);
__decorate([
    Column({ name: "culture_result", type: "varchar", length: 20, nullable: true }),
    __metadata("design:type", Object)
], MicroResultVersion.prototype, "cultureResult", void 0);
__decorate([
    Column({ name: "colony_count", type: "varchar", length: 100, nullable: true }),
    __metadata("design:type", Object)
], MicroResultVersion.prototype, "colonyCount", void 0);
__decorate([
    Column({ name: "note", type: "text", nullable: true }),
    __metadata("design:type", Object)
], MicroResultVersion.prototype, "note", void 0);
__decorate([
    Column({ name: "isolates", type: "jsonb", default: () => `'[]'::jsonb` }),
    __metadata("design:type", Array)
], MicroResultVersion.prototype, "isolates", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20 }),
    __metadata("design:type", String)
], MicroResultVersion.prototype, "status", void 0);
__decorate([
    Column({ name: "reason", type: "text", nullable: true }),
    __metadata("design:type", Object)
], MicroResultVersion.prototype, "reason", void 0);
__decorate([
    Column({ name: "created_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], MicroResultVersion.prototype, "createdBy", void 0);
__decorate([
    ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "created_by" }),
    __metadata("design:type", Object)
], MicroResultVersion.prototype, "author", void 0);
__decorate([
    CreateDateColumn({ name: "created_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], MicroResultVersion.prototype, "createdAt", void 0);
MicroResultVersion = __decorate([
    Entity("micro_result_versions"),
    Index("uq_micro_result_versions_result_number", ["microResultId", "versionNumber"], {
        unique: true,
    }),
    Index("ix_micro_result_versions_tenant", ["tenantId"])
], MicroResultVersion);
export { MicroResultVersion };
//# sourceMappingURL=micro-result-version.entity.js.map