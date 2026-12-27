import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule } from "@nestjs/jwt";
import { TypeOrmModule } from "@nestjs/typeorm";

import { APP_CONFIG_KEY } from "../config/configuration.js";
import { TenantModule } from "../tenant/tenant.module.js";
import type { AppEnvironment } from "../config/configuration.js";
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

/**
 * Authentication (docs/PHASES.md §9).
 *
 * ******
 * `RequestContextGuard` is bound with `APP_GUARD`, making the application
 * default-deny twice over: a route needs a valid session unless it declares
 * `@Public()`, and an active tenant unless it declares `@TenantOptional()`.
 */
@Module({
  imports: [
    TenantModule,
    TypeOrmModule.forFeature([User, Session, PasswordReset]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const { auth } = configService.getOrThrow<AppEnvironment>(APP_CONFIG_KEY);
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
export class AuthModule {}
