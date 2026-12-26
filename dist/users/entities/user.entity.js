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
let User = class User extends BaseEntity {
    email;
    phone;
    passwordHash;
    name;
    status;
    otpSecret;
    otpEnabledAt;
    otpLastStep;
    otpRecoveryHashes;
};
__decorate([
    Column({ name: "email", type: "varchar", length: 255 }),
    __metadata("design:type", String)
], User.prototype, "email", void 0);
__decorate([
    Column({ name: "phone", type: "varchar", length: 30, nullable: true }),
    __metadata("design:type", Object)
], User.prototype, "phone", void 0);
__decorate([
    Column({ name: "password_hash", type: "varchar", length: 255 }),
    __metadata("design:type", String)
], User.prototype, "passwordHash", void 0);
__decorate([
    Column({ name: "name", type: "varchar", length: 200 }),
    __metadata("design:type", String)
], User.prototype, "name", void 0);
__decorate([
    Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" }),
    __metadata("design:type", String)
], User.prototype, "status", void 0);
__decorate([
    Column({ name: "otp_secret", type: "varchar", length: 200, nullable: true }),
    __metadata("design:type", Object)
], User.prototype, "otpSecret", void 0);
__decorate([
    Column({ name: "otp_enabled_at", type: "timestamptz", nullable: true }),
    __metadata("design:type", Object)
], User.prototype, "otpEnabledAt", void 0);
__decorate([
    Column({ name: "otp_last_step", type: "bigint", nullable: true }),
    __metadata("design:type", Object)
], User.prototype, "otpLastStep", void 0);
__decorate([
    Column({ name: "otp_recovery_hashes", type: "text", array: true, default: () => "'{}'" }),
    __metadata("design:type", Array)
], User.prototype, "otpRecoveryHashes", void 0);
User = __decorate([
    Entity("users"),
    Index("uq_users_email", ["email"], { unique: true })
], User);
export { User };
//# sourceMappingURL=user.entity.js.map