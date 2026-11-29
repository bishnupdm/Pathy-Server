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
import { ReportVersion } from "./report-version.entity.js";
import { Report } from "./report.entity.js";
let ReportDelivery = class ReportDelivery extends BaseEntity {
    tenantId;
    branchId;
    branch;
    reportId;
    report;
    reportVersionId;
    reportVersion;
    channel;
    destination;
    status;
    attempts;
    nextAttemptAt;
    sentAt;
    failureReason;
    tokenHash;
    tokenExpiresAt;
    requestedBy;
    requester;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], ReportDelivery.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "branch_id", type: "uuid" }),
    __metadata("design:type", String)
], ReportDelivery.prototype, "branchId", void 0);
__decorate([
    ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "branch_id" }),
    __metadata("design:type", Branch)
], ReportDelivery.prototype, "branch", void 0);
__decorate([
    Column({ name: "report_id", type: "uuid" }),
    __metadata("design:type", String)
], ReportDelivery.prototype, "reportId", void 0);
__decorate([
    ManyToOne(() => Report, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "report_id" }),
    __metadata("design:type", Object)
], ReportDelivery.prototype, "report", void 0);
__decorate([
    Column({ name: "report_version_id", type: "uuid" }),
    __metadata("design:type", String)
], ReportDelivery.prototype, "reportVersionId", void 0);
__decorate([
    ManyToOne(() => ReportVersion, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "report_version_id" }),
    __metadata("design:type", Object)
], ReportDelivery.prototype, "reportVersion", void 0);
__decorate([
    Column({ name: "channel", type: "varchar", length: 20 }),
    __metadata("design:type", String)
], ReportDelivery.prototype, "channel", void 0);
__decorate([
    Column({ name: "destination", type: "varchar", length: 255, nullable: true }),
    __metadata("design:type", Object)
], ReportDelivery.prototype, "destination", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "PENDING" }),
    __metadata("design:type", String)
], ReportDelivery.prototype, "status", void 0);
__decorate([
    Column({ name: "attempts", type: "integer", default: 0 }),
    __metadata("design:type", Number)
], ReportDelivery.prototype, "attempts", void 0);
__decorate([
    Column({ name: "next_attempt_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], ReportDelivery.prototype, "nextAttemptAt", void 0);
__decorate([
    Column({ name: "sent_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], ReportDelivery.prototype, "sentAt", void 0);
__decorate([
    Column({ name: "failure_reason", type: "text", nullable: true }),
    __metadata("design:type", Object)
], ReportDelivery.prototype, "failureReason", void 0);
__decorate([
    Column({ name: "token_hash", type: "varchar", length: 64, nullable: true }),
    __metadata("design:type", Object)
], ReportDelivery.prototype, "tokenHash", void 0);
__decorate([
    Column({ name: "token_expires_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], ReportDelivery.prototype, "tokenExpiresAt", void 0);
__decorate([
    Column({ name: "requested_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], ReportDelivery.prototype, "requestedBy", void 0);
__decorate([
    ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "requested_by" }),
    __metadata("design:type", Object)
], ReportDelivery.prototype, "requester", void 0);
ReportDelivery = __decorate([
    Entity("report_deliveries"),
    Index("ix_report_deliveries_tenant", ["tenantId"]),
    Index("ix_report_deliveries_report", ["tenantId", "reportId"])
], ReportDelivery);
export { ReportDelivery };
//# sourceMappingURL=report-delivery.entity.js.map