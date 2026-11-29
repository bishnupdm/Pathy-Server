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
import { OrderItem } from "../../orders/entities/order-item.entity.js";
import { Sample } from "./sample.entity.js";
let SampleItem = class SampleItem {
    id;
    tenantId;
    sampleId;
    sample;
    orderItemId;
    orderItem;
    createdAt;
};
__decorate([
    PrimaryGeneratedColumn("uuid", { name: "id" }),
    __metadata("design:type", String)
], SampleItem.prototype, "id", void 0);
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], SampleItem.prototype, "tenantId", void 0);
__decorate([
    Column({ name: "sample_id", type: "uuid" }),
    __metadata("design:type", String)
], SampleItem.prototype, "sampleId", void 0);
__decorate([
    ManyToOne(() => Sample, (sample) => sample.items, { onDelete: "CASCADE", nullable: false }),
    JoinColumn({ name: "sample_id" }),
    __metadata("design:type", Object)
], SampleItem.prototype, "sample", void 0);
__decorate([
    Column({ name: "order_item_id", type: "uuid" }),
    __metadata("design:type", String)
], SampleItem.prototype, "orderItemId", void 0);
__decorate([
    ManyToOne(() => OrderItem, { onDelete: "CASCADE", nullable: false }),
    JoinColumn({ name: "order_item_id" }),
    __metadata("design:type", Object)
], SampleItem.prototype, "orderItem", void 0);
__decorate([
    CreateDateColumn({ name: "created_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], SampleItem.prototype, "createdAt", void 0);
SampleItem = __decorate([
    Entity("sample_items"),
    Index("uq_sample_items_sample_order_item", ["sampleId", "orderItemId"], { unique: true }),
    Index("ix_sample_items_sample", ["sampleId"]),
    Index("ix_sample_items_order_item", ["tenantId", "orderItemId"])
], SampleItem);
export { SampleItem };
//# sourceMappingURL=sample-item.entity.js.map