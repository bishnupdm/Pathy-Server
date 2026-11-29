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
import { Sample } from "./sample.entity.js";
let SampleEvent = class SampleEvent {
    id;
    tenantId;
    sampleId;
    sample;
    eventType;
    eventTime;
    performedBy;
    performer;
    notes;
    createdAt;
};
__decorate([
    PrimaryGeneratedColumn("uuid", { name: "id" }),
    __metadata("design:type", String)
], SampleEvent.prototype, "id", void 0);
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], SampleEvent.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "sample_id", type: "uuid" }),
    __metadata("design:type", String)
], SampleEvent.prototype, "sampleId", void 0);
__decorate([
    ManyToOne(() => Sample, { onDelete: "CASCADE", nullable: false }),
    JoinColumn({ name: "sample_id" }),
    __metadata("design:type", Object)
], SampleEvent.prototype, "sample", void 0);
__decorate([
    Column({ name: "event_type", type: "varchar", length: 30 }),
    __metadata("design:type", String)
], SampleEvent.prototype, "eventType", void 0);
__decorate([
    Column({ name: "event_time", type: "timestamptz" }),
    __metadata("design:type", Date)
], SampleEvent.prototype, "eventTime", void 0);
__decorate([
    Column({ name: "performed_by", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], SampleEvent.prototype, "performedBy", void 0);
__decorate([
    ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true }),
    JoinColumn({ name: "performed_by" }),
    __metadata("design:type", Object)
], SampleEvent.prototype, "performer", void 0);
__decorate([
    Column({ name: "notes", type: "text", nullable: true }),
    __metadata("design:type", Object)
], SampleEvent.prototype, "notes", void 0);
__decorate([
    CreateDateColumn({ name: "created_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], SampleEvent.prototype, "createdAt", void 0);
SampleEvent = __decorate([
    Entity("sample_events"),
    Index("ix_sample_events_sample", ["sampleId", "eventTime"]),
    Index("ix_sample_events_tenant", ["tenantId"])
], SampleEvent);
export { SampleEvent };
//# sourceMappingURL=sample-event.entity.js.map