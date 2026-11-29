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
import { ReportDelivery } from "./report-delivery.entity.js";
let ReportLinkAccess = class ReportLinkAccess {
    id;
    tenantId;
    reportDeliveryId;
    delivery;
    outcome;
    ipAddress;
    userAgent;
    accessedAt;
};
__decorate([
    PrimaryGeneratedColumn("uuid", { name: "id" }),
    __metadata("design:type", String)
], ReportLinkAccess.prototype, "id", void 0);
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], ReportLinkAccess.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "report_delivery_id", type: "uuid" }),
    __metadata("design:type", String)
], ReportLinkAccess.prototype, "reportDeliveryId", void 0);
__decorate([
    ManyToOne(() => ReportDelivery, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "report_delivery_id" }),
    __metadata("design:type", Object)
], ReportLinkAccess.prototype, "delivery", void 0);
__decorate([
    Column({ name: "outcome", type: "varchar", length: 20 }),
    __metadata("design:type", String)
], ReportLinkAccess.prototype, "outcome", void 0);
__decorate([
    Column({ name: "ip_address", type: "varchar", length: 64, nullable: true }),
    __metadata("design:type", Object)
], ReportLinkAccess.prototype, "ipAddress", void 0);
__decorate([
    Column({ name: "user_agent", type: "varchar", length: 400, nullable: true }),
    __metadata("design:type", Object)
], ReportLinkAccess.prototype, "userAgent", void 0);
__decorate([
    CreateDateColumn({ name: "accessed_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], ReportLinkAccess.prototype, "accessedAt", void 0);
ReportLinkAccess = __decorate([
    Entity("report_link_accesses"),
    Index("ix_report_link_accesses_delivery", ["reportDeliveryId", "accessedAt"]),
    Index("ix_report_link_accesses_tenant", ["tenantId"])
], ReportLinkAccess);
export { ReportLinkAccess };
//# sourceMappingURL=report-link-access.entity.js.map