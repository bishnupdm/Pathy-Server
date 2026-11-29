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
import { Antibiotic } from "../../master-data/entities/antibiotic.entity.js";
import { MicroIsolate } from "./micro-isolate.entity.js";
let MicroSusceptibility = class MicroSusceptibility extends BaseEntity {
    tenantId;
    microIsolateId;
    isolate;
    antibioticId;
    antibiotic;
    interpretation;
    mic;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], MicroSusceptibility.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "micro_isolate_id", type: "uuid" }),
    __metadata("design:type", String)
], MicroSusceptibility.prototype, "microIsolateId", void 0);
__decorate([
    ManyToOne(() => MicroIsolate, (isolate) => isolate.susceptibilities, {
        onDelete: "CASCADE",
        nullable: false,
    }),
    JoinColumn({ name: "micro_isolate_id" }),
    __metadata("design:type", Object)
], MicroSusceptibility.prototype, "isolate", void 0);
__decorate([
    Column({ name: "antibiotic_id", type: "uuid" }),
    __metadata("design:type", String)
], MicroSusceptibility.prototype, "antibioticId", void 0);
__decorate([
    ManyToOne(() => Antibiotic, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "antibiotic_id" }),
    __metadata("design:type", Antibiotic)
], MicroSusceptibility.prototype, "antibiotic", void 0);
__decorate([
    Column({ name: "interpretation", type: "varchar", length: 20 }),
    __metadata("design:type", String)
], MicroSusceptibility.prototype, "interpretation", void 0);
__decorate([
    Column({ name: "mic", type: "varchar", length: 50, nullable: true }),
    __metadata("design:type", Object)
], MicroSusceptibility.prototype, "mic", void 0);
MicroSusceptibility = __decorate([
    Entity("micro_susceptibilities"),
    Index("uq_micro_susceptibilities_isolate_antibiotic", ["microIsolateId", "antibioticId"], {
        unique: true,
    }),
    Index("ix_micro_susceptibilities_tenant", ["tenantId"])
], MicroSusceptibility);
export { MicroSusceptibility };
//# sourceMappingURL=micro-susceptibility.entity.js.map