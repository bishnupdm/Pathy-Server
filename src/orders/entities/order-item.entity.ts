import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import type { Relation } from "typeorm";

import { BaseEntity, MONEY_COLUMN } from "../../database/entities/columns.js";
import type { OrderItemStatus } from "../../database/entities/status.js";
import { Package } from "../../master-data/entities/package.entity.js";
import { Test } from "../../master-data/entities/test.entity.js";
import { Order } from "./order.entity.js";

/**
 * One line of an order (docs/DATABASE.md §20).
 *
 * ## Why a package becomes several rows
 *
 * A package is a bundle of tests sold at one price, and both halves of that
 * have to survive into the future:
 *
 * - **The price** sits on a single row with `package_id` set and `test_id`
 *   null — the charge for the bundle.
 * - **The contents** are expanded at order time into one row per test, each
 *   carrying both `test_id` and the `package_id` it came from, priced at
 *   zero because the bundle line already carries the charge.
 *
 * Expanding at order time rather than resolving through `package_tests` on
 * read is what makes the order a snapshot. A package that gains a test next
 * month must not retroactively add it to an order placed today, and one that
 * loses a test must not make an already-collected sample unexplainable
 * (docs/PHASES.md §14).
 *
 * Phases 10 and 11 read the rows that have a `test_id`: those are the tests
 * to take samples for and enter results against.
 *
 * ## Money
 *
 * `price` is copied from the catalogue when the line is created and is never
 * read from master data again. `net_amount` is a **generated column** —
 * PostgreSQL computes `price - discount` and the application cannot write
 * it, so the three can never drift apart. All three are NUMERIC and arrive
 * as strings; nothing converts them to `number` (docs/DATABASE.md §2).
 */
@Entity("order_items")
@Index("ix_order_items_order", ["orderId"])
@Index("ix_order_items_tenant", ["tenantId"])
@Index("ix_order_items_test", ["tenantId", "testId"])
export class OrderItem extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "order_id", type: "uuid" })
  orderId!: string;

  /**
   * Typed `Relation<Order>` rather than `Order`.
   *
   * `Order` and `OrderItem` import each other, and under ESM one of the two
   * modules necessarily evaluates while the other is still in its temporal
   * dead zone. A property annotated as a bare class emits an **eager**
   * `design:type` reference to it, which throws "cannot access 'Order'
   * before initialization" for whichever module loses the race — and which
   * one that is depends on nothing more than the order of imports somewhere
   * else entirely.
   *
   * `Relation<T>` is `T`, erased to `Object` in the emitted metadata, so the
   * reference stays lazy and the cycle resolves whichever way it is entered
   * (TypeORM's `common/RelationType`).
   */
  @ManyToOne(() => Order, (order) => order.items, { onDelete: "CASCADE", nullable: false })
  @JoinColumn({ name: "order_id" })
  order!: Relation<Order>;

  /** Null on the row that carries a package's charge. */
  @Column({ name: "test_id", type: "uuid", nullable: true })
  testId!: string | null;

  @ManyToOne(() => Test, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "test_id" })
  test!: Test | null;

  /** Set on a package's charge row, and on every test expanded out of it. */
  @Column({ name: "package_id", type: "uuid", nullable: true })
  packageId!: string | null;

  @ManyToOne(() => Package, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "package_id" })
  package!: Package | null;

  /** Snapshotted from the catalogue at order time. Never re-read. */
  @Column({ name: "price", ...MONEY_COLUMN, default: 0 })
  price!: string;

  @Column({ name: "discount", ...MONEY_COLUMN, default: 0 })
  discount!: string;

  /**
   * `price - discount`, computed and stored by PostgreSQL.
   *
   * Declared un-writable so a stale value can never be sent: the database is
   * the only thing that sets it.
   */
  @Column({ name: "net_amount", ...MONEY_COLUMN, insert: false, update: false })
  netAmount!: string;

  @Column({ name: "status", type: "varchar", length: 20, default: "PENDING" })
  status!: OrderItemStatus;
}
