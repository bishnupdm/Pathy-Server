import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * One "forgot password" link (docs/API.md §9.1).
 *
 * Stored as a digest, like a refresh token: a leaked backup resets nothing.
 */
@Entity("password_resets")
@Index("ix_password_resets_user", ["userId"])
export class PasswordReset {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "user_id", type: "uuid" })
  userId!: string;

  @Column({ name: "token_hash", type: "varchar", length: 64, unique: true })
  tokenHash!: string;

  @Column({ name: "expires_at", type: "timestamptz" })
  expiresAt!: Date;

  @Column({ name: "used_at", type: "timestamptz", nullable: true })
  usedAt!: Date | null;

  @Column({ name: "created_at", type: "timestamptz", default: () => "now()" })
  createdAt!: Date;
}
