var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from "typeorm";
import { BaseEntity } from "../../database/entities/columns.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { Order } from "../../orders/entities/order.entity.js";
import { Patient } from "../../patients/entities/patient.entity.js";
import { ReportVersion } from "./report-version.entity.js";
let Report = class Report extends BaseEntity {
    tenantId;
    branchId;
    branch;
    patientId;
    patient;
    orderId;
    order;
    reportNumber;
    status;
    currentVersionId;
    currentVersion;
    releasedAt;
    versions;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], Report.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "branch_id", type: "uuid" }),
    __metadata("design:type", String)
], Report.prototype, "branchId", void 0);
__decorate([
    ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "branch_id" }),
    __metadata("design:type", Branch)
], Report.prototype, "branch", void 0);
__decorate([
    Column({ name: "patient_id", type: "uuid" }),
    __metadata("design:type", String)
], Report.prototype, "patientId", void 0);
__decorate([
    ManyToOne(() => Patient, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "patient_id" }),
    __metadata("design:type", Patient)
], Report.prototype, "patient", void 0);
__decorate([
    Column({ name: "order_id", type: "uuid" }),
    __metadata("design:type", String)
], Report.prototype, "orderId", void 0);
__decorate([
    ManyToOne(() => Order, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "order_id" }),
    __metadata("design:type", Object)
], Report.prototype, "order", void 0);
__decorate([
    Column({ name: "report_number", type: "varchar", length: 50 }),
    __metadata("design:type", String)
], Report.prototype, "reportNumber", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "GENERATED" }),
    __metadata("design:type", String)
], Report.prototype, "status", void 0);
__decorate([
    Column({ name: "current_version_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Report.prototype, "currentVersionId", void 0);
__decorate([
    ManyToOne(() => ReportVersion, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "current_version_id" }),
    __metadata("design:type", Object)
], Report.prototype, "currentVersion", void 0);
__decorate([
    Column({ name: "released_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], Report.prototype, "releasedAt", void 0);
__decorate([
    OneToMany(() => ReportVersion, (version) => version.report),
    __metadata("design:type", Array)
], Report.prototype, "versions", void 0);
Report = __decorate([
    Entity("reports"),
    Index("uq_reports_order", ["orderId"], { unique: true }),
    Index("uq_reports_tenant_branch_number", ["tenantId", "branchId", "reportNumber"], {
        unique: true,
    }),
    Index("ix_reports_tenant", ["tenantId"])
], Report);
export { Report };
//# sourceMappingURL=report.entity.js.map