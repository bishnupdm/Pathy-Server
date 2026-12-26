var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Column, Entity, Index } from "typeorm";
import { BaseEntity } from "../../database/entities/columns.js";
let Tenant = class Tenant extends BaseEntity {
    name;
    code;
    status;
    reportsIncluded;
    trialEndsAt;
};
__decorate([
    Column({ name: "name", type: "varchar", length: 200 }),
    __metadata("design:type", String)
], Tenant.prototype, "name", void 0);
__decorate([
    Column({ name: "code", type: "varchar", length: 50 }),
    __metadata("design:type", String)
], Tenant.prototype, "code", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" }),
    __metadata("design:type", String)
], Tenant.prototype, "status", void 0);
__decorate([
    Column({ name: "reports_included", type: "boolean", default: true }),
    __metadata("design:type", Boolean)
], Tenant.prototype, "reportsIncluded", void 0);
__decorate([
    Column({ name: "trial_ends_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], Tenant.prototype, "trialEndsAt", void 0);
Tenant = __decorate([
    Entity("tenants"),
    Index("uq_tenants_code", ["code"], { unique: true })
], Tenant);
export { Tenant };
//# sourceMappingURL=tenant.entity.js.map