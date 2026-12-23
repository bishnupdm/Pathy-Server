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
import { Tenant } from "../../tenant/entities/tenant.entity.js";
export const FILE_ENTITY_TYPES = [
    "BRANCH_LETTERHEAD",
    "SIGNATORY_SIGNATURE",
    "REPORT",
    "TENANT_LOGO",
    "DOCUMENT_HEADER",
    "DOCUMENT_FOOTER",
    "DOCUMENT_PAGE",
];
let StoredFile = class StoredFile {
    id;
    tenantId;
    tenant;
    entityType;
    entityId;
    storageProvider;
    storageKey;
    mimeType;
    size;
    checksum;
    createdAt;
};
__decorate([
    PrimaryGeneratedColumn("uuid", { name: "id" }),
    __metadata("design:type", String)
], StoredFile.prototype, "id", void 0);
__decorate([
    Column({ name: "tenant_id", type: "uuid" }),
    __metadata("design:type", String)
], StoredFile.prototype, "tenantId", void 0);
__decorate([
    ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false }),
    JoinColumn({ name: "tenant_id" }),
    __metadata("design:type", Tenant)
], StoredFile.prototype, "tenant", void 0);
__decorate([
    Column({ name: "entity_type", type: "varchar", length: 40 }),
    __metadata("design:type", String)
], StoredFile.prototype, "entityType", void 0);
__decorate([
    Column({ name: "entity_id", type: "uuid" }),
    __metadata("design:type", String)
], StoredFile.prototype, "entityId", void 0);
__decorate([
    Column({ name: "storage_provider", type: "varchar", length: 30 }),
    __metadata("design:type", String)
], StoredFile.prototype, "storageProvider", void 0);
__decorate([
    Column({ name: "storage_key", type: "text" }),
    __metadata("design:type", String)
], StoredFile.prototype, "storageKey", void 0);
__decorate([
    Column({ name: "mime_type", type: "varchar", length: 120 }),
    __metadata("design:type", String)
], StoredFile.prototype, "mimeType", void 0);
__decorate([
    Column({ name: "size", type: "bigint" }),
    __metadata("design:type", String)
], StoredFile.prototype, "size", void 0);
__decorate([
    Column({ name: "checksum", type: "varchar", length: 64 }),
    __metadata("design:type", String)
], StoredFile.prototype, "checksum", void 0);
__decorate([
    CreateDateColumn({ name: "created_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], StoredFile.prototype, "createdAt", void 0);
StoredFile = __decorate([
    Entity("files"),
    Index("ix_files_tenant", ["tenantId"]),
    Index("ix_files_entity", ["tenantId", "entityType", "entityId"])
], StoredFile);
export { StoredFile };
//# sourceMappingURL=file.entity.js.map