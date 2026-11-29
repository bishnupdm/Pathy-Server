import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import type { Relation } from "typeorm";

import { OrderItem } from "../../orders/entities/order-item.entity.js";
import { Sample } from "./sample.entity.js";

/**
 * Which ordered test is riding on which sample.
 *
 * **Not in docs/DATABASE.md.** §23 ties a sample to an `order_id` and §25
 * ties a result to an `order_item_id`, which leaves "the sample this test
 * ran on" to be inferred by joining `tests.sample_type_id` — and that
 * inference is ambiguous the moment an order holds two samples of one type.
 * A rejection and recollection produces exactly that.
 *
 * The other candidate shape, `order_items.sample_id`, is a column rather
 * than a table and loses history: repointing it at the replacement sample
 * erases which tests the rejected one was carrying. Here the rejected sample
 * keeps its rows and the replacement gets new ones, so both halves of a
 * recollection stay answerable.
 *
 * "At most one live sample per ordered test" is not expressible as a partial
 * unique index — the predicate would have to read `samples.status` from
 * another table — so `SamplesService` enforces it inside the transaction
 * that plans a sample, under the order's row lock.
 *
 * No `updated_at` and no `version`: a link is written once and removed with
 * its sample. There is nothing here to edit.
 */
@Entity("sample_items")
@Index("uq_sample_items_sample_order_item", ["sampleId", "orderItemId"], { unique: true })
@Index("ix_sample_items_sample", ["sampleId"])
@Index("ix_sample_items_order_item", ["tenantId", "orderItemId"])
export class SampleItem {
  @PrimaryGeneratedColumn("uuid", { name: "id" })
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "sample_id", type: "uuid" })
  sampleId!: string;

  /**
   * Typed `Relation<Sample>` rather than `Sample` — see the note on
   * `OrderItem.order`. The two modules import each other, and a bare class
   * annotation emits an eager `design:type` reference that throws under ESM
   * for whichever of the pair loses the import race.
   */
  @ManyToOne(() => Sample, (sample) => sample.items, { onDelete: "CASCADE", nullable: false })
  @JoinColumn({ name: "sample_id" })
  sample!: Relation<Sample>;

  @Column({ name: "order_item_id", type: "uuid" })
  orderItemId!: string;

  @ManyToOne(() => OrderItem, { onDelete: "CASCADE", nullable: false })
  @JoinColumn({ name: "order_item_id" })
  orderItem!: Relation<OrderItem>;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;
}
