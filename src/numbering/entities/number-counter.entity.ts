import { Column, Entity, PrimaryColumn, UpdateDateColumn } from "typeorm";

/**
 * A per-tenant counter behind one family of business identifiers.
 *
 * Business identifiers must be assigned by the server (docs/DATABASE.md §37),
 * which means something has to hold "the next one" durably and hand it out
 * exactly once under concurrency. That is this table.
 *
 * It is internal machinery rather than laboratory data: no endpoint exposes
 * it, nothing references it, and it holds no history. Hence the composite
 * primary key and the absence of the usual `id` — the natural key *is* the
 * identity, and a surrogate one would only invite a second row for the same
 * counter.
 *
 * `scope_key` is what the counter is partitioned by within the tenant: a
 * branch id for visit numbers, whose uniqueness is per branch
 * (docs/DATABASE.md §18), and a single placeholder for patient codes, whose
 * uniqueness is per tenant (§17). `period` restarts the count each year so
 * the identifiers stay short and readable — except for patients, whose
 * count never restarts and whose `period` is the placeholder `-`.
 */
@Entity("number_counters")
export class NumberCounter {
  @PrimaryColumn({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  /** Which family of identifiers: `PATIENT`, `VISIT`. */
  @PrimaryColumn({ name: "scope", type: "varchar", length: 30 })
  scope!: string;

  /** Partition within the tenant — a branch id, or `-` when there is none. */
  @PrimaryColumn({ name: "scope_key", type: "varchar", length: 64 })
  scopeKey!: string;

  /** Calendar year the count belongs to, or `-` when it never restarts. */
  @PrimaryColumn({ name: "period", type: "varchar", length: 8 })
  period!: string;

  /**
   * The last value handed out. `bigint`, and TypeORM returns it as a string
   * so that a count beyond 2^53 could never be silently rounded through a
   * JavaScript double — the same reasoning that keeps money out of floats
   * (docs/DATABASE.md §2).
   */
  @Column({ name: "last_value", type: "bigint", default: 0 })
  lastValue!: string;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt!: Date;
}
