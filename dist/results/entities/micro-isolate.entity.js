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
import { Organism } from "../../master-data/entities/organism.entity.js";
import { MicroResult } from "./micro-result.entity.js";
import { MicroSusceptibility } from "./micro-susceptibility.entity.js";
let MicroIsolate = class MicroIsolate extends BaseEntity {
    tenantId;
    microResultId;
    microResult;
    organismId;
    organism;
    colonyCount;
    note;
    displayOrder;
    susceptibilities;
};
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], MicroIsolate.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "micro_result_id", type: "uuid" }),
    __metadata("design:type", String)
], MicroIsolate.prototype, "microResultId", void 0);
__decorate([
    ManyToOne(() => MicroResult, (result) => result.isolates, {
        onDelete: "CASCADE",
        nullable: false,
    }),
    JoinColumn({ name: "micro_result_id" }),
    __metadata("design:type", Object)
], MicroIsolate.prototype, "microResult", void 0);
__decorate([
    Column({ name: "organism_id", type: "uuid" }),
    __metadata("design:type", String)
], MicroIsolate.prototype, "organismId", void 0);
__decorate([
    ManyToOne(() => Organism, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "organism_id" }),
    __metadata("design:type", Organism)
], MicroIsolate.prototype, "organism", void 0);
__decorate([
    Column({ name: "colony_count", type: "varchar", length: 100, nullable: true }),
    __metadata("design:type", Object)
], MicroIsolate.prototype, "colonyCount", void 0);
__decorate([
    Column({ name: "note", type: "text", nullable: true }),
    __metadata("design:type", Object)
], MicroIsolate.prototype, "note", void 0);
__decorate([
    Column({ name: "display_order", type: "integer", default: 0 }),
    __metadata("design:type", Number)
], MicroIsolate.prototype, "displayOrder", void 0);
__decorate([
    OneToMany(() => MicroSusceptibility, (susceptibility) => susceptibility.isolate),
    __metadata("design:type", Array)
], MicroIsolate.prototype, "susceptibilities", void 0);
MicroIsolate = __decorate([
    Entity("micro_isolates"),
    Index("uq_micro_isolates_result_organism", ["microResultId", "organismId"], { unique: true }),
    Index("ix_micro_isolates_tenant", ["tenantId"])
], MicroIsolate);
export { MicroIsolate };
//# sourceMappingURL=micro-isolate.entity.js.map