import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import { User } from "../../users/entities/user.entity.js";

/**
 * One refresh-token lifetime for one signed-in device.
 *
 * Access tokens are stateless and short-lived; this table is what makes the
 * server the final authority on a session (docs/PRD.md §15). Revoking a row
 * ends the session on the next refresh, which is how an administrator removes
 * access without waiting for a token to expire (docs/MULTI_TENANCY.md §19).
 *
 * The token itself is never stored — only its SHA-256 digest. A leaked
 * database backup therefore yields no usable refresh tokens. The digest is
 * unsalted on purpose: these are 256-bit random values, not passwords, so
 * there is no dictionary to defend against and the lookup must stay indexable.
 *
 * `replaced_by_id` records rotation. Each refresh mints a new row and closes
 * the old one. Presenting an already-rotated token means either that the
 * answer carrying its replacement was lost or that the token was captured, and
 * `used_at` on the replacement tells which — see `AuthService.refresh`.
 */
@Entity("sessions")
@Index("uq_sessions_token_hash", ["tokenHash"], { unique: true })
@Index("ix_sessions_user", ["userId"])
@Index("ix_sessions_expires_at", ["expiresAt"])
export class Session extends BaseEntity {
  @Column({ name: "user_id", type: "uuid" })
  userId!: string;

  /**
   * The tenant membership this session is operating under — the active
   * tenant, held as server-side state rather than sent by the client
   * (docs/MULTI_TENANCY.md §7).
   *
   * Null until a tenant is chosen. A user belonging to exactly one
   * laboratory has it bound at login; anyone with several picks explicitly.
   *
   * A composite foreign key on `(membership_id, user_id)` makes PostgreSQL
   * guarantee the membership belongs to this session's user.
   */
  @Column({ name: "membership_id", type: "uuid", nullable: true })
  membershipId!: string | null;

  @ManyToOne(() => User, { onDelete: "CASCADE", nullable: false })
  @JoinColumn({ name: "user_id" })
  user!: User;

  /** SHA-256 of the refresh token, hex encoded. */
  @Column({ name: "token_hash", type: "varchar", length: 64 })
  tokenHash!: string;

  @Column({ name: "expires_at", type: "timestamptz" })
  expiresAt!: Date;

  /** Set when the session ends early — logout, rotation, or revocation. */
  @Column({ name: "revoked_at", type: "timestamptz", nullable: true })
  revokedAt!: Date | null;

  /** The session this one was rotated into, if any. */
  @Column({ name: "replaced_by_id", type: "uuid", nullable: true })
  replacedById!: string | null;

  /** When a request was first made with this session. Null until one is. */
  @Column({ name: "used_at", type: "timestamptz", nullable: true })
  usedAt!: Date | null;

  /**
   * Device metadata for security review (docs/PRD.md §19).
   * Descriptive only — never used to make an authorisation decision.
   */
  @Column({ name: "user_agent", type: "varchar", length: 400, nullable: true })
  userAgent!: string | null;

  @Column({ name: "ip_address", type: "varchar", length: 45, nullable: true })
  ipAddress!: string | null;

  isUsable(now: Date = new Date()): boolean {
    return this.revokedAt === null && this.expiresAt > now;
  }
}
