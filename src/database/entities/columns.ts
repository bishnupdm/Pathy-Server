/**
 * Shared column conventions (docs/DATABASE.md §2, §3, §4).
 *
 * Every application entity uses a UUID primary key. The client can mint one
 * before it ever reaches the server, which is what makes an offline-created
 * record identifiable from the moment it exists (docs/DATABASE.md §3).
 *
 * Every timestamp is `TIMESTAMPTZ`. A laboratory that later opens a branch in
 * another timezone must not have to reinterpret history.
 */
import { CreateDateColumn, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

/** `id`, `created_at`, `updated_at` — the fields §4 requires of most entities. */
export abstract class BaseEntity {
  @PrimaryGeneratedColumn("uuid", { name: "id" })
  id!: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt!: Date;
}

/**
 * Money. NUMERIC only — never float (docs/DATABASE.md §2).
 *
 * TypeORM returns NUMERIC as a string so that no value is silently rounded
 * through a JavaScript double. Callers convert deliberately; financial
 * arithmetic is not done in JS number space.
 */
export const MONEY_COLUMN = {
  type: "numeric",
  precision: 12,
  scale: 2,
} as const;

/** A measured laboratory value or range boundary. */
export const MEASUREMENT_COLUMN = {
  type: "numeric",
  precision: 14,
  scale: 4,
} as const;

/**
 * Optimistic concurrency for synchronisable entities (docs/DATABASE.md §38,
 * docs/ARCHITECTURE.md §21).
 *
 * A client submitting an update for version 4 when the server holds 5 is a
 * conflict to surface, never an overwrite to apply.
 */
export const VERSION_COLUMN = {
  name: "version",
  type: "integer",
  default: 1,
} as const;
