var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule } from "@nestjs/jwt";
import { TypeOrmModule } from "@nestjs/typeorm";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { User } from "../users/entities/user.entity.js";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { CredentialsService } from "./credentials.service.js";
import { PasswordReset } from "./entities/password-reset.entity.js";
import { Session } from "./entities/session.entity.js";
import { JwtAuthGuard } from "./guards/jwt-auth.guard.js";
import { RequestContextGuard } from "./guards/request-context.guard.js";
import { PasswordService } from "./password.service.js";
import { RequestLimitService } from "./request-limit.service.js";
import { SignInThrottleService } from "./sign-in-throttle.service.js";
import { TokenService } from "./token.service.js";
let AuthModule = class AuthModule {
};
AuthModule = __decorate([
    Module({
        imports: [
            TenantModule,
            TypeOrmModule.forFeature([User, Session, PasswordReset]),
            JwtModule.registerAsync({
                inject: [ConfigService],
                useFactory: (configService) => {
                    const { auth } = configService.getOrThrow(APP_CONFIG_KEY);
                    return {
                        secret: auth.jwtSecret,
                        signOptions: { algorithm: "HS256", issuer: auth.jwtIssuer },
                        verifyOptions: { algorithms: ["HS256"], issuer: auth.jwtIssuer },
                    };
                },
            }),
        ],
        controllers: [AuthController],
        providers: [
            AuthService,
            PasswordService,
            CredentialsService,
            SignInThrottleService,
            RequestLimitService,
            TokenService,
            JwtAuthGuard,
            { provide: APP_GUARD, useClass: RequestContextGuard },
        ],
        exports: [AuthService, PasswordService, CredentialsService, SignInThrottleService],
    })
], AuthModule);
export { AuthModule };
//# sourceMappingURL=auth.module.js.map