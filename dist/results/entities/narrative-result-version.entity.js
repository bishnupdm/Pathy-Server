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
import { NarrativeResult } from "./narrative-result.entity.js";
let NarrativeResultVersion = class NarrativeResultVersion {
    id;
    tenantId;
    narrativeResultId;
    narrativeResult;
    versionNumber;
    grossDescription;
    microscopy;
    impression;
    note;
    status;
    reason;
    createdBy;
    author;
    createdAt;
};
__decorate([
    PrimaryGeneratedColumn("uuid", { name: "id" }),
    __metadata("design:type", String)
], NarrativeResultVersion.prototype, "id", void 0);
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], NarrativeResultVersion.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "narrative_result_id", type: "uuid" }),
    __metadata("design:type", String)
], NarrativeResultVersion.prototype, "narrativeResultId", void 0);
__decorate([
    ManyToOne(() => NarrativeResult, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "narrative_result_id" }),
    __metadata("design:type", Object)
], NarrativeResultVersion.prototype, "narrativeResult", void 0);
__decorate([
    Column({ name: "version_number", type: "integer" }),
    __metadata("design:type", Number)
], NarrativeResultVersion.prototype, "versionNumber", void 0);
__decorate([
    Column({ name: "gross_description", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResultVersion.prototype, "grossDescription", void 0);
__decorate([
    Column({ name: "microscopy", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResultVersion.prototype, "microscopy", void 0);
__decorate([
    Column({ name: "impression", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResultVersion.prototype, "impression", void 0);
__decorate([
    Column({ name: "note", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResultVersion.prototype, "note", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20 }),
    __metadata("design:type", String)
], NarrativeResultVersion.prototype, "status", void 0);
__decorate([
    Column({ name: "reason", type: "text", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResultVersion.prototype, "reason", void 0);
__decorate([
    Column({ name: "created_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], NarrativeResultVersion.prototype, "createdBy", void 0);
__decorate([
    ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "created_by" }),
    __metadata("design:type", Object)
], NarrativeResultVersion.prototype, "author", void 0);
__decorate([
    CreateDateColumn({ name: "created_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], NarrativeResultVersion.prototype, "createdAt", void 0);
NarrativeResultVersion = __decorate([
    Entity("narrative_result_versions"),
    Index("uq_narrative_result_versions_result_number", ["narrativeResultId", "versionNumber"], {
        unique: true,
    }),
    Index("ix_narrative_result_versions_tenant", ["tenantId"])
], NarrativeResultVersion);
export { NarrativeResultVersion };
//# sourceMappingURL=narrative-result-version.entity.js.map