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
import { BaseEntity } from "../../database/entities/columns.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { User } from "../../users/entities/user.entity.js";
import { StoredFile } from "./file.entity.js";
let ReportSignatory = class ReportSignatory extends BaseEntity {
    tenantId;
    branchId;
    branch;
    userId;
    user;
    name;
    designation;
    registrationNumber;
    signatureFileId;
    signatureFile;
    displayOrder;
    status;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], ReportSignatory.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "branch_id", type: "uuid" }),
    __metadata("design:type", String)
], ReportSignatory.prototype, "branchId", void 0);
__decorate([
    ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "branch_id" }),
    __metadata("design:type", Branch)
], ReportSignatory.prototype, "branch", void 0);
__decorate([
    Column({ name: "user_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], ReportSignatory.prototype, "userId", void 0);
__decorate([
    ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "user_id" }),
    __metadata("design:type", Object)
], ReportSignatory.prototype, "user", void 0);
__decorate([
    Column({ name: "name", type: "varchar", length: 200 }),
    __metadata("design:type", String)
], ReportSignatory.prototype, "name", void 0);
__decorate([
    Column({ name: "designation", type: "varchar", length: 200, nullable: true }),
    __metadata("design:type", Object)
], ReportSignatory.prototype, "designation", void 0);
__decorate([
    Column({ name: "registration_number", type: "varchar", length: 100, nullable: true }),
    __metadata("design:type", Object)
], ReportSignatory.prototype, "registrationNumber", void 0);
__decorate([
    Column({ name: "signature_file_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], ReportSignatory.prototype, "signatureFileId", void 0);
__decorate([
    ManyToOne(() => StoredFile, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "signature_file_id" }),
    __metadata("design:type", Object)
], ReportSignatory.prototype, "signatureFile", void 0);
__decorate([
    Column({ name: "display_order", type: "integer", default: 0 }),
    __metadata("design:type", Number)
], ReportSignatory.prototype, "displayOrder", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" }),
    __metadata("design:type", String)
], ReportSignatory.prototype, "status", void 0);
ReportSignatory = __decorate([
    Entity("report_signatories"),
    Index("ix_report_signatories_branch", ["tenantId", "branchId", "displayOrder"])
], ReportSignatory);
export { ReportSignatory };
//# sourceMappingURL=report-signatory.entity.js.map