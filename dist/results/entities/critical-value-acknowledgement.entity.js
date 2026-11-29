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
import { Result } from "./result.entity.js";
let CriticalValueAcknowledgement = class CriticalValueAcknowledgement {
    id;
    tenantId;
    resultId;
    result;
    resultVersion;
    notifiedPerson;
    notifiedAt;
    readBack;
    notifiedBy;
    caller;
    createdAt;
};
__decorate([
    PrimaryGeneratedColumn("uuid", { name: "id" }),
    __metadata("design:type", String)
], CriticalValueAcknowledgement.prototype, "id", void 0);
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], CriticalValueAcknowledgement.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "result_id", type: "uuid" }),
    __metadata("design:type", String)
], CriticalValueAcknowledgement.prototype, "resultId", void 0);
__decorate([
    ManyToOne(() => Result, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "result_id" }),
    __metadata("design:type", Object)
], CriticalValueAcknowledgement.prototype, "result", void 0);
__decorate([
    Column({ name: "result_version", type: "integer" }),
    __metadata("design:type", Number)
], CriticalValueAcknowledgement.prototype, "resultVersion", void 0);
__decorate([
    Column({ name: "notified_person", type: "varchar", length: 200 }),
    __metadata("design:type", String)
], CriticalValueAcknowledgement.prototype, "notifiedPerson", void 0);
__decorate([
    Column({ name: "notified_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], CriticalValueAcknowledgement.prototype, "notifiedAt", void 0);
__decorate([
    Column({ name: "read_back", type: "text" }),
    __metadata("design:type", String)
], CriticalValueAcknowledgement.prototype, "readBack", void 0);
__decorate([
    Column({ name: "notified_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], CriticalValueAcknowledgement.prototype, "notifiedBy", void 0);
__decorate([
    ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "notified_by" }),
    __metadata("design:type", Object)
], CriticalValueAcknowledgement.prototype, "caller", void 0);
__decorate([
    CreateDateColumn({ name: "created_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], CriticalValueAcknowledgement.prototype, "createdAt", void 0);
CriticalValueAcknowledgement = __decorate([
    Entity("critical_value_acknowledgements"),
    Index("ix_critical_acks_result", ["resultId", "resultVersion"]),
    Index("ix_critical_acks_tenant", ["tenantId"])
], CriticalValueAcknowledgement);
export { CriticalValueAcknowledgement };
//# sourceMappingURL=critical-value-acknowledgement.entity.js.map