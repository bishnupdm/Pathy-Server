var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var AuthService_1;
import { ConflictException, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { IsNull, LessThan, Repository } from "typeorm";
import { AuditService } from "../audit/audit.service.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { TenantContextService } from "../tenant/tenant-context.service.js";
import { User } from "../users/entities/user.entity.js";
import { CredentialsService } from "./credentials.service.js";
import { Session } from "./entities/session.entity.js";
import { PasswordService } from "./password.service.js";
import { SignInThrottleService, tooManyAttempts } from "./sign-in-throttle.service.js";
import { TokenService } from "./token.service.js";
let AuthService = AuthService_1 = class AuthService {
    users;
    sessions;
    passwords;
    tokens;
    tenantContexts;
    credentials;
    throttle;
    audit;
    logger = new Logger(AuthService_1.name);
    constructor(users, sessions, passwords, tokens, tenantContexts, credentials, throttle, audit) {
        this.users = users;
        this.sessions = sessions;
        this.passwords = passwords;
        this.tokens = tokens;
        this.tenantContexts = tenantContexts;
        this.credentials = credentials;
        this.throttle = throttle;
        this.audit = audit;
    }
    async login(email, password, context, code) {
        const address = email.trim().toLowerCase();
        const attempt = await this.throttle.signIn(address, context.ipAddress);
        const user = await this.users.findOne({ where: { email: address } });
        if (!attempt.allowed) {
            if (attempt.justLocked && user) {
                await this.audit.recordAccount(user, "sign-in.locked", context);
            }
            throw tooManyAttempts(attempt.minutesLeft);
        }
        if (!user) {
            await this.passwords.burnTime(password);
            throw this.invalidCredentials();
        }
        const passwordMatches = await this.passwords.verify(password, user.passwordHash);
        if (!passwordMatches) {
            this.logger.warn(`Failed login for user ${user.id}`);
            await this.audit.recordAccount(user, "sign-in.failed", context);
            throw this.invalidCredentials();
        }
        if (user.status !== "ACTIVE") {
            this.logger.warn(`Login refused for ${user.status.toLowerCase()} user ${user.id}`);
            throw this.invalidCredentials();
        }
        if (user.otpEnabledAt !== null) {
            if (!code?.trim()) {
                await this.throttle.forgiveOne(address);
                throw new UnauthorizedException({
                    code: ApiErrorCode.CODE_REQUIRED,
                    message: "Enter the 6-digit code from your authenticator app.",
                });
            }
            if (!(await this.credentials.passesTwoStep(user, code, context))) {
                await this.audit.recordAccount(user, "sign-in.failed", context);
                throw new UnauthorizedException({
                    code: ApiErrorCode.CODE_REQUIRED,
                    message: "That code is not right, or was already used. Try the next one.",
                });
            }
        }
        await this.throttle.clear(address);
        if (this.passwords.needsRehash(user.passwordHash)) {
            user.passwordHash = await this.passwords.hash(password);
            await this.users.save(user);
            this.logger.log(`Upgraded password hash parameters for user ${user.id}`);
        }
        const sole = await this.tenantContexts.soleMembership(user.id);
        await this.audit.recordAccount(user, "sign-in", context);
        return this.startSession(user, context, sole?.membershipId ?? null);
    }
    async selectTenant(userId, sessionId, tenantId, context) {
        const membership = await this.tenantContexts.membershipForTenant(userId, tenantId);
        const user = await this.users.findOne({ where: { id: userId } });
        if (!user || user.status !== "ACTIVE")
            throw this.invalidSession();
        const issued = await this.startSession(user, context, membership.id);
        await this.sessions.update({ id: sessionId, revokedAt: IsNull() }, { revokedAt: new Date(), replacedById: await this.sessionIdFor(issued.refreshToken) });
        return issued;
    }
    async refresh(refreshToken, context) {
        const tokenHash = this.tokens.hashRefreshToken(refreshToken);
        const session = await this.sessions.findOne({ where: { tokenHash } });
        if (!session)
            throw this.invalidSession();
        if (!session.isUsable() && !(await this.withdrawUnused(session))) {
            if (session.replacedById !== null) {
                this.logger.error(`Refresh token reuse detected for user ${session.userId}; revoking all sessions`);
                await this.revokeAllForUser(session.userId);
            }
            throw this.invalidSession();
        }
        const user = await this.users.findOne({ where: { id: session.userId } });
        if (!user || user.status !== "ACTIVE") {
            await this.revokeAllForUser(session.userId);
            throw this.invalidSession();
        }
        const membershipId = session.membershipId ??
            (await this.tenantContexts.soleMembership(user.id))?.membershipId ??
            null;
        const issued = await this.startSession(user, context, membershipId);
        session.revokedAt = new Date();
        session.replacedById = await this.sessionIdFor(issued.refreshToken);
        await this.sessions.save(session);
        return issued;
    }
    async withdrawUnused(session) {
        if (session.replacedById === null || session.expiresAt <= new Date())
            return false;
        const { affected } = await this.sessions.update({ id: session.replacedById, usedAt: IsNull(), revokedAt: IsNull() }, { revokedAt: new Date() });
        return affected === 1;
    }
    async logout(refreshToken) {
        if (!refreshToken)
            return;
        const tokenHash = this.tokens.hashRefreshToken(refreshToken);
        await this.sessions.update({ tokenHash, revokedAt: IsNull() }, { revokedAt: new Date() });
    }
    async resolveAuthenticatedUser(userId, sessionId) {
        const session = await this.sessions.findOne({ where: { id: sessionId, userId } });
        if (!session?.isUsable())
            return null;
        const user = await this.users.findOne({ where: { id: userId } });
        if (!user || user.status !== "ACTIVE")
            return null;
        if (session.usedAt === null) {
            const { affected } = await this.sessions.update({ id: session.id, revokedAt: IsNull() }, { usedAt: new Date() });
            if (affected === 0)
                return null;
        }
        const tenantContext = session.membershipId
            ? await this.tenantContexts.resolve(session.membershipId, user.id)
            : null;
        return {
            user: {
                userId: user.id,
                email: user.email,
                name: user.name,
                phone: user.phone,
                sessionId,
            },
            tenantContext,
        };
    }
    async updateProfile(userId, changes, context) {
        const user = await this.users.findOne({ where: { id: userId } });
        if (!user)
            throw new UnauthorizedException({ code: ApiErrorCode.UNAUTHENTICATED });
        if (changes.email !== undefined && changes.email !== user.email) {
            const taken = await this.users.findOne({ where: { email: changes.email } });
            if (taken) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: "That email address already belongs to another account.",
                });
            }
            user.email = changes.email;
        }
        if (changes.name !== undefined)
            user.name = changes.name;
        if (changes.phone !== undefined)
            user.phone = changes.phone === "" ? null : changes.phone;
        const saved = await this.users.save(user);
        await this.audit.recordAccount(saved, "profile.update", context);
        return saved;
    }
    async purgeExpiredSessions() {
        const result = await this.sessions.delete({ expiresAt: LessThan(new Date()) });
        return result.affected ?? 0;
    }
    async startSession(user, context, membershipId) {
        const refresh = this.tokens.createRefreshToken();
        const session = await this.sessions.save(this.sessions.create({
            userId: user.id,
            membershipId,
            tokenHash: refresh.tokenHash,
            expiresAt: refresh.expiresAt,
            revokedAt: null,
            replacedById: null,
            usedAt: null,
            userAgent: context.userAgent?.slice(0, 400) ?? null,
            ipAddress: context.ipAddress,
        }));
        const access = await this.tokens.issueAccessToken({
            sub: user.id,
            sid: session.id,
            email: user.email,
        });
        return {
            accessToken: access.token,
            expiresIn: access.expiresIn,
            expiresAt: access.expiresAt,
            refreshToken: refresh.token,
            refreshExpiresAt: refresh.expiresAt,
        };
    }
    async sessionIdFor(refreshToken) {
        const session = await this.sessions.findOne({
            where: { tokenHash: this.tokens.hashRefreshToken(refreshToken) },
            select: { id: true },
        });
        return session?.id ?? null;
    }
    async revokeAllForUser(userId) {
        await this.sessions.update({ userId, revokedAt: IsNull() }, { revokedAt: new Date() });
    }
    invalidCredentials() {
        return new UnauthorizedException({
            code: ApiErrorCode.UNAUTHENTICATED,
            message: "Invalid email or password.",
        });
    }
    invalidSession() {
        return new UnauthorizedException({
            code: ApiErrorCode.UNAUTHENTICATED,
            message: "Session is no longer valid. Sign in again.",
        });
    }
};
AuthService = AuthService_1 = __decorate([
    Injectable(),
    __param(0, InjectRepository(User)),
    __param(1, InjectRepository(Session)),
    __metadata("design:paramtypes", [Repository,
        Repository,
        PasswordService,
        TokenService,
        TenantContextService,
        CredentialsService,
        SignInThrottleService,
        AuditService])
], AuthService);
export { AuthService };
//# sourceMappingURL=auth.service.js.map