var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Column, Entity, PrimaryColumn, UpdateDateColumn } from "typeorm";
let NumberCounter = class NumberCounter {
    tenantId;
    scope;
    scopeKey;
    period;
    lastValue;
    updatedAt;
};
__decorate([
    PrimaryColumn({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], NumberCounter.prototype, "tenantId", void 0);
__decorate([
    PrimaryColumn({ name: "scope", type: "varchar", length: 30 }),
    __metadata("design:type", String)
], NumberCounter.prototype, "scope", void 0);
__decorate([
    PrimaryColumn({ name: "scope_key", type: "varchar", length: 64 }),
    __metadata("design:type", String)
], NumberCounter.prototype, "scopeKey", void 0);
__decorate([
    PrimaryColumn({ name: "period", type: "varchar", length: 8 }),
    __metadata("design:type", String)
], NumberCounter.prototype, "period", void 0);
__decorate([
    Column({ name: "last_value", type: "bigint", default: 0 }),
    __metadata("design:type", String)
], NumberCounter.prototype, "lastValue", void 0);
__decorate([
    UpdateDateColumn({ name: "updated_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], NumberCounter.prototype, "updatedAt", void 0);
NumberCounter = __decorate([
    Entity("number_counters")
], NumberCounter);
export { NumberCounter };
//# sourceMappingURL=number-counter.entity.js.map