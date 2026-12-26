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
import { User } from "../../users/entities/user.entity.js";
let Session = class Session extends BaseEntity {
    userId;
    membershipId;
    user;
    tokenHash;
    expiresAt;
    revokedAt;
    replacedById;
    usedAt;
    userAgent;
    ipAddress;
    isUsable(now = new Date()) {
        return this.revokedAt === null && this.expiresAt > now;
    }
};
__decorate([
    Column({ name: "user_id", type: "uuid" }),
    __metadata("design:type", String)
], Session.prototype, "userId", void 0);
__decorate([
    Column({ name: "membership_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Session.prototype, "membershipId", void 0);
__decorate([
    ManyToOne(() => User, { onDelete: "CASCADE", nullable: false }),
    JoinColumn({ name: "user_id" }),
    __metadata("design:type", User)
], Session.prototype, "user", void 0);
__decorate([
    Column({ name: "token_hash", type: "varchar", length: 64 }),
    __metadata("design:type", String)
], Session.prototype, "tokenHash", void 0);
__decorate([
    Column({ name: "expires_at", type: "timestamptz" }),
    __metadata("design:type", Date)
], Session.prototype, "expiresAt", void 0);
__decorate([
    Column({ name: "revoked_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], Session.prototype, "revokedAt", void 0);
__decorate([
    Column({ name: "replaced_by_id", type: "uuid", nullable: true }),
    __metadata("design:type", Object)
], Session.prototype, "replacedById", void 0);
__decorate([
    Column({ name: "used_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], Session.prototype, "usedAt", void 0);
__decorate([
    Column({ name: "user_agent", type: "varchar", length: 400, nullable: true }),
    __metadata("design:type", Object)
], Session.prototype, "userAgent", void 0);
__decorate([
    Column({ name: "ip_address", type: "varchar", length: 45, nullable: true }),
    __metadata("design:type", Object)
], Session.prototype, "ipAddress", void 0);
Session = __decorate([
    Entity("sessions"),
    Index("uq_sessions_token_hash", ["tokenHash"], { unique: true }),
    Index("ix_sessions_user", ["userId"]),
    Index("ix_sessions_expires_at", ["expiresAt"])
], Session);
export { Session };
//# sourceMappingURL=session.entity.js.map