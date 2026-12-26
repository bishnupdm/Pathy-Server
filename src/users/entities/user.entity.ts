import { Column, Entity, Index } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { AccountStatus } from "../../database/entities/status.js";

/**
 * A global identity (docs/DATABASE.md §6, §39).
 *
 * Users are deliberately NOT tenant-scoped. One person may work for more than
 * one laboratory, and tenant access is expressed by `tenant_memberships`
 * rather than by duplicating the account (docs/MULTI_TENANCY.md §13).
 *
 * Holding an account therefore grants nothing on its own. Authentication
 * establishes identity; membership grants tenant access; roles grant
 * permissions.
 */
@Entity("users")
@Index("uq_users_email", ["email"], { unique: true })
export class User extends BaseEntity {
  @Column({ name: "email", type: "varchar", length: 255 })
  email!: string;

  @Column({ name: "phone", type: "varchar", length: 30, nullable: true })
  phone!: string | null;

  /**
   * Hash only — never a password, never a reversible encryption of one.
   * The hashing algorithm is chosen in Phase 3; this column stores whatever
   * encoded form that algorithm produces.
   */
  @Column({ name: "password_hash", type: "varchar", length: 255 })
  passwordHash!: string;

  @Column({ name: "name", type: "varchar", length: 200 })
  name!: string;

  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: AccountStatus;

  /** The authenticator secret, encrypted (`auth/one-time-code.ts`). */
  @Column({ name: "otp_secret", type: "varchar", length: 200, nullable: true })
  otpSecret!: string | null;

  /** Null until a first code proved the app was set up. */
  @Column({ name: "otp_enabled_at", type: "timestamptz", nullable: true })
  otpEnabledAt!: Date | null;

  /** The last code accepted, so none is accepted twice. */
  @Column({ name: "otp_last_step", type: "bigint", nullable: true })
  otpLastStep!: string | null;

  @Column({ name: "otp_recovery_hashes", type: "text", array: true, default: () => "'{}'" })
  otpRecoveryHashes!: string[];
}
