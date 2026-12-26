import { ConflictException, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { IsNull, LessThan, Repository } from "typeorm";

import { AuditService } from "../audit/audit.service.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { TenantContextService } from "../tenant/tenant-context.service.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { User } from "../users/entities/user.entity.js";
import { CredentialsService } from "./credentials.service.js";
import { Session } from "./entities/session.entity.js";
import { PasswordService } from "./password.service.js";
import { SignInThrottleService, tooManyAttempts } from "./sign-in-throttle.service.js";
import { TokenService } from "./token.service.js";
import type { AuthenticatedUser } from "./types/authenticated-user.js";

export interface SignInContext {
  readonly userAgent: string | null;
  readonly ipAddress: string | null;
}

/** Everything a request needs to know about its caller and their tenancy. */
export interface ResolvedRequestContext {
  readonly user: AuthenticatedUser;
  readonly tenantContext: TenantContext | null;
}

export interface AuthTokens {
  readonly accessToken: string;
  readonly expiresIn: number;
  readonly expiresAt: Date;
  readonly refreshToken: string;
  readonly refreshExpiresAt: Date;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly tenantContexts: TenantContextService,
    private readonly credentials: CredentialsService,
    private readonly throttle: SignInThrottleService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Exchange credentials for a session.
   *
   * Every failure — unknown address, wrong password, disabled account —
   * returns the same message after the same amount of work, so the response
   * reveals nothing about which accounts exist (docs/PRD.md §21).
   *
   * The one exception is a missing two-step code, and it is said only to
   * somebody who already has the password.
   */
  async login(
    email: string,
    password: string,
    context: SignInContext,
    code?: string,
  ): Promise<AuthTokens> {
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

    // Checked only after the password, so a wrong password and a disabled
    // account are indistinguishable to someone guessing.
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

    // Transparently upgrade a hash made under weaker parameters. This is the
    // only moment the plaintext is available to do it.
    if (this.passwords.needsRehash(user.passwordHash)) {
      user.passwordHash = await this.passwords.hash(password);
      await this.users.save(user);
      this.logger.log(`Upgraded password hash parameters for user ${user.id}`);
    }

    // A user belonging to exactly one laboratory starts work in it. With
    // none or several the session begins without a tenant, and the client
    // chooses — picking for them would silently decide whose data they are
    // about to open.
    const sole = await this.tenantContexts.soleMembership(user.id);
    await this.audit.recordAccount(user, "sign-in", context);

    return this.startSession(user, context, sole?.membershipId ?? null);
  }

  /**
   * Bind a session to a laboratory the user belongs to.
   *
   * The submitted `tenantId` is a request to select, not authority: it is
   * resolved against the user's memberships and refused if there is no active
   * one (docs/MULTI_TENANCY.md §7).
   *
   * The session is rotated rather than edited, so any access token already in
   * flight for the previous context stops working immediately. Without that
   * there would be a window in which a token issued while working in one
   * laboratory kept operating in another.
   */
  async selectTenant(
    userId: string,
    sessionId: string,
    tenantId: string,
    context: SignInContext,
  ): Promise<AuthTokens> {
    const membership = await this.tenantContexts.membershipForTenant(userId, tenantId);

    const user = await this.users.findOne({ where: { id: userId } });
    if (!user || user.status !== "ACTIVE") throw this.invalidSession();

    const issued = await this.startSession(user, context, membership.id);

    await this.sessions.update(
      { id: sessionId, revokedAt: IsNull() },
      { revokedAt: new Date(), replacedById: await this.sessionIdFor(issued.refreshToken) },
    );

    return issued;
  }

  /**
   * Rotate a refresh token.
   *
   * Each refresh mints a new session row and closes the old one. A token that
   * was already rotated comes back for one of two reasons.
   *
   * **The answer was lost.** The connection dropped after the server renewed
   * and before the browser heard, so the browser still holds the old token
   * and nobody has ever used the new one. That replacement is closed and a
   * fresh one issued. There is no time limit: the connection may be down for
   * an hour.
   *
   * **It was captured.** The replacement has been used, so two parties hold
   * this chain, and every session for that user is revoked.
   */
  async refresh(refreshToken: string, context: SignInContext): Promise<AuthTokens> {
    const tokenHash = this.tokens.hashRefreshToken(refreshToken);
    const session = await this.sessions.findOne({ where: { tokenHash } });

    if (!session) throw this.invalidSession();

    if (!session.isUsable() && !(await this.withdrawUnused(session))) {
      if (session.replacedById !== null) {
        this.logger.error(
          `Refresh token reuse detected for user ${session.userId}; revoking all sessions`,
        );
        await this.revokeAllForUser(session.userId);
      }
      throw this.invalidSession();
    }

    const user = await this.users.findOne({ where: { id: session.userId } });
    if (!user || user.status !== "ACTIVE") {
      await this.revokeAllForUser(session.userId);
      throw this.invalidSession();
    }

    // Carry the active tenant across the rotation: refreshing a token is not
    // a reason to make the user choose their laboratory again.
    // One that never had a laboratory is given one as a sign-in would be: it
    // may have been approved since.
    const membershipId =
      session.membershipId ??
      (await this.tenantContexts.soleMembership(user.id))?.membershipId ??
      null;
    const issued = await this.startSession(user, context, membershipId);

    session.revokedAt = new Date();
    session.replacedById = await this.sessionIdFor(issued.refreshToken);
    await this.sessions.save(session);

    return issued;
  }

  /**
   * Close the replacement of a renewed session, if nobody ever used it.
   *
   * One conditional statement, so a request arriving with the replacement at
   * the same moment either counts as its first use or finds it closed. A
   * replacement that was signed out, or itself renewed, is already closed and
   * does not match.
   */
  private async withdrawUnused(session: Session): Promise<boolean> {
    if (session.replacedById === null || session.expiresAt <= new Date()) return false;

    const { affected } = await this.sessions.update(
      { id: session.replacedById, usedAt: IsNull(), revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    return affected === 1;
  }

  /**
   * End a session.
   *
   * Idempotent: logging out with a token that is already gone is a success,
   * not an error. The client's intent — no longer being signed in — holds
   * either way.
   */
  async logout(refreshToken: string | null): Promise<void> {
    if (!refreshToken) return;

    const tokenHash = this.tokens.hashRefreshToken(refreshToken);
    await this.sessions.update({ tokenHash, revokedAt: IsNull() }, { revokedAt: new Date() });
  }

  /**
   * Resolve the caller behind a verified access token.
   *
   * The token's signature proves it was issued; this check proves the session
   * behind it still stands. Without it a revoked session would keep working
   * until its access token expired.
   */
  async resolveAuthenticatedUser(
    userId: string,
    sessionId: string,
  ): Promise<ResolvedRequestContext | null> {
    const session = await this.sessions.findOne({ where: { id: sessionId, userId } });
    if (!session?.isUsable()) return null;

    const user = await this.users.findOne({ where: { id: userId } });
    if (!user || user.status !== "ACTIVE") return null;

    // Once per session, and before anything is answered: this is the proof
    // the browser received it (see `refresh`).
    if (session.usedAt === null) {
      const { affected } = await this.sessions.update(
        { id: session.id, revokedAt: IsNull() },
        { usedAt: new Date() },
      );
      if (affected === 0) return null;
    }

    // Resolved here, where the session row is already loaded: one round trip,
    // and no dependence on the order Nest happens to run two global guards.
    //
    // Re-read every request rather than trusted from login, because a
    // membership can be revoked and a tenant suspended while a session is
    // open (docs/MULTI_TENANCY.md §19, §28).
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

  /**
   * What a person may change about their own account (docs/API.md §10).
   *
   * Self-service, so it declares no permission code: the resource is the
   * caller's own `users` row, the same carve-out `GET /auth/me` and
   * `RolesService.namesForMembership` already make. Before this there was no
   * such route at all — a technician with a misspelled name had to ask an
   * administrator, who was in turn refused if that person also worked for a
   * second laboratory (`MembersService.assertSoleTenant`).
   *
   * **`assertSoleTenant` does not apply here, and must not be added.** It
   * protects a *shared* identity from a tenant administrator who only has
   * authority in one of the laboratories it belongs to. This caller is that
   * identity: their name is theirs to spell in every laboratory at once.
   *
   * Three things this deliberately cannot change: their **roles** and
   * branches, which an administrator grants; their **status**, for the same
   * reason; and their **password**, which `CredentialsService` changes and
   * which asks for the current one first.
   */
  async updateProfile(
    userId: string,
    changes: { name?: string; email?: string; phone?: string },
    context: SignInContext,
  ): Promise<User> {
    const user = await this.users.findOne({ where: { id: userId } });
    // Unreachable through the guard, which resolved this row a moment ago.
    if (!user) throw new UnauthorizedException({ code: ApiErrorCode.UNAUTHENTICATED });

    if (changes.email !== undefined && changes.email !== user.email) {
      // Checked rather than left to `uq_users_email`, so the caller is told
      // which field is wrong instead of meeting a 500 from the driver. The
      // index is still the authority — two people renaming to the same
      // address at once reach it, and one of them loses.
      const taken = await this.users.findOne({ where: { email: changes.email } });
      if (taken) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message: "That email address already belongs to another account.",
        });
      }
      user.email = changes.email;
    }

    if (changes.name !== undefined) user.name = changes.name;
    // `""` clears it, exactly as `MembersService.update` reads a blank.
    if (changes.phone !== undefined) user.phone = changes.phone === "" ? null : changes.phone;

    // The session is **not** invalidated by any of this, and that is
    // deliberate: sessions are keyed on the user id (`claims.sub` plus
    // `sid`), so a changed address never silently signs somebody out of the
    // work they are in the middle of. The new address is what they sign in
    // with next time.
    const saved = await this.users.save(user);
    await this.audit.recordAccount(saved, "profile.update", context);
    return saved;
  }

  /** Housekeeping for expired rows. Scheduled properly in a later phase. */
  async purgeExpiredSessions(): Promise<number> {
    const result = await this.sessions.delete({ expiresAt: LessThan(new Date()) });
    return result.affected ?? 0;
  }

  private async startSession(
    user: User,
    context: SignInContext,
    membershipId: string | null,
  ): Promise<AuthTokens> {
    const refresh = this.tokens.createRefreshToken();

    const session = await this.sessions.save(
      this.sessions.create({
        userId: user.id,
        membershipId,
        tokenHash: refresh.tokenHash,
        expiresAt: refresh.expiresAt,
        revokedAt: null,
        replacedById: null,
        usedAt: null,
        userAgent: context.userAgent?.slice(0, 400) ?? null,
        ipAddress: context.ipAddress,
      }),
    );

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

  private async sessionIdFor(refreshToken: string): Promise<string | null> {
    const session = await this.sessions.findOne({
      where: { tokenHash: this.tokens.hashRefreshToken(refreshToken) },
      select: { id: true },
    });
    return session?.id ?? null;
  }

  private async revokeAllForUser(userId: string): Promise<void> {
    await this.sessions.update({ userId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }

  private invalidCredentials(): UnauthorizedException {
    return new UnauthorizedException({
      code: ApiErrorCode.UNAUTHENTICATED,
      message: "Invalid email or password.",
    });
  }

  private invalidSession(): UnauthorizedException {
    return new UnauthorizedException({
      code: ApiErrorCode.UNAUTHENTICATED,
      message: "Session is no longer valid. Sign in again.",
    });
  }
}
