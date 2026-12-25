var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AuthModule } from "../auth/auth.module.js";
import { Permission } from "../roles/entities/permission.entity.js";
import { TenantMembership } from "../tenant/entities/tenant-membership.entity.js";
import { User } from "../users/entities/user.entity.js";
import { MembersController } from "./members.controller.js";
import { MembersService } from "./members.service.js";
let MembersModule = class MembersModule {
};
MembersModule = __decorate([
    Module({
        imports: [AuthModule, TypeOrmModule.forFeature([User, TenantMembership, Permission])],
        controllers: [MembersController],
        providers: [MembersService],
    })
], MembersModule);
export { MembersModule };
//# sourceMappingURL=members.module.js.map