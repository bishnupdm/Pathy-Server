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
import { StoredFile } from "../../files/entities/file.entity.js";
import { User } from "../../users/entities/user.entity.js";
import { Report } from "./report.entity.js";
let ReportVersion = class ReportVersion {
    id;
    tenantId;
    reportId;
    report;
    versionNumber;
    content;
    fileId;
    file;
    generatedAt;
    releasedAt;
    createdBy;
    author;
    releaseReason;
    createdAt;
};
__decorate([
    PrimaryGeneratedColumn("uuid", { name: "id" }),
    __metadata("design:type", String)
], ReportVersion.prototype, "id", void 0);
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], ReportVersion.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "report_id", type: "uuid" }),
    __metadata("design:type", String)
], ReportVersion.prototype, "reportId", void 0);
__decorate([
    ManyToOne(() => Report, (report) => report.versions, {
        onDelete: "RESTRICT",
        nullable: false,
    }),
    JoinColumn({ name: "report_id" }),
    __metadata("design:type", Object)
], ReportVersion.prototype, "report", void 0);
__decorate([
    Column({ name: "version_number", type: "integer" }),
    __metadata("design:type", Number)
], ReportVersion.prototype, "versionNumber", void 0);
__decorate([
    Column({ name: "content", type: "jsonb", nullable: true, select: false }),
    __metadata("design:type", Object)
], ReportVersion.prototype, "content", void 0);
__decorate([
    Column({ name: "file_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], ReportVersion.prototype, "fileId", void 0);
__decorate([
    ManyToOne(() => StoredFile, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "file_id" }),
    __metadata("design:type", Object)
], ReportVersion.prototype, "file", void 0);
__decorate([
    Column({ name: "generated_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], ReportVersion.prototype, "generatedAt", void 0);
__decorate([
    Column({ name: "released_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], ReportVersion.prototype, "releasedAt", void 0);
__decorate([
    Column({ name: "created_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], ReportVersion.prototype, "createdBy", void 0);
__decorate([
    ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "created_by" }),
    __metadata("design:type", Object)
], ReportVersion.prototype, "author", void 0);
__decorate([
    Column({ name: "release_reason", type: "text", nullable: true }),
    __metadata("design:type", Object)
], ReportVersion.prototype, "releaseReason", void 0);
__decorate([
    CreateDateColumn({ name: "created_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], ReportVersion.prototype, "createdAt", void 0);
ReportVersion = __decorate([
    Entity("report_versions"),
    Index("uq_report_versions_report_number", ["reportId", "versionNumber"], { unique: true }),
    Index("ix_report_versions_tenant", ["tenantId"])
], ReportVersion);
export { ReportVersion };
//# sourceMappingURL=report-version.entity.js.map