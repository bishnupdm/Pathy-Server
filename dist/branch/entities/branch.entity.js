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
import { Tenant } from "../../tenant/entities/tenant.entity.js";
let Branch = class Branch extends BaseEntity {
    tenantId;
    tenant;
    name;
    code;
    address;
    phone;
    email;
    status;
    legalName;
    accreditationNumber;
    letterheadFileId;
    reportFooter;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], Branch.prototype, "tenantId", void 0);
__decorate([
    ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "tenant_id" }),
    __metadata("design:type", Tenant)
], Branch.prototype, "tenant", void 0);
__decorate([
    Column({ name: "name", type: "varchar", length: 200 }),
    __metadata("design:type", String)
], Branch.prototype, "name", void 0);
__decorate([
    Column({ name: "code", type: "varchar", length: 50 }),
    __metadata("design:type", String)
], Branch.prototype, "code", void 0);
__decorate([
    Column({ name: "address", type: "text", nullable: true }),
    __metadata("design:type", Object)
], Branch.prototype, "address", void 0);
__decorate([
    Column({ name: "phone", type: "varchar", length: 30, nullable: true }),
    __metadata("design:type", Object)
], Branch.prototype, "phone", void 0);
__decorate([
    Column({ name: "email", type: "varchar", length: 255, nullable: true }),
    __metadata("design:type", Object)
], Branch.prototype, "email", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" }),
    __metadata("design:type", String)
], Branch.prototype, "status", void 0);
__decorate([
    Column({ name: "legal_name", type: "varchar", length: 200, nullable: true }),
    __metadata("design:type", Object)
], Branch.prototype, "legalName", void 0);
__decorate([
    Column({ name: "accreditation_number", type: "varchar", length: 100, nullable: true }),
    __metadata("design:type", Object)
], Branch.prototype, "accreditationNumber", void 0);
__decorate([
    Column({ name: "letterhead_file_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Branch.prototype, "letterheadFileId", void 0);
__decorate([
    Column({ name: "report_footer", type: "text", nullable: true }),
    __metadata("design:type", Object)
], Branch.prototype, "reportFooter", void 0);
Branch = __decorate([
    Entity("branches"),
    Index("uq_branches_tenant_code", ["tenantId", "code"], { unique: true }),
    Index("ix_branches_tenant", ["tenantId"])
], Branch);
export { Branch };
//# sourceMappingURL=branch.entity.js.map