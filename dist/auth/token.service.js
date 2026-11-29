var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { createHash, randomBytes } from "node:crypto";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
let TokenService = class TokenService {
    jwtService;
    auth;
    constructor(jwtService, configService) {
        this.jwtService = jwtService;
        this.auth = configService.getOrThrow(APP_CONFIG_KEY).auth;
    }
    async issueAccessToken(claims) {
        const expiresIn = this.auth.accessTokenTtlSeconds;
        return {
            token: await this.jwtService.signAsync(claims, { expiresIn }),
            expiresIn,
            expiresAt: new Date(Date.now() + expiresIn * 1000),
        };
    }
    async verifyAccessToken(token) {
        try {
            return await this.jwtService.verifyAsync(token);
        }
        catch {
            throw new UnauthorizedException({
                code: ApiErrorCode.UNAUTHENTICATED,
                message: "Invalid or expired access token.",
            });
        }
    }
    createRefreshToken() {
        const token = randomBytes(32).toString("base64url");
        return {
            token,
            tokenHash: this.hashRefreshToken(token),
            expiresAt: new Date(Date.now() + this.auth.refreshTokenTtlDays * 86_400_000),
        };
    }
    hashRefreshToken(token) {
        return createHash("sha256").update(token).digest("hex");
    }
};
TokenService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [JwtService,
        ConfigService])
], TokenService);
export { TokenService };
//# sourceMappingURL=token.service.js.map