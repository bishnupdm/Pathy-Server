import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, In, Not } from "typeorm";
import type { EntityManager, SelectQueryBuilder } from "typeorm";

import { Invoice } from "../billing/entities/invoice.entity.js";
import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { PlanLimitsService } from "../common/features/plan-limits.service.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { phoneDigits } from "../common/http/phone-digits.js";
import type { InvoiceStatus, OrderItemStatus, OrderStatus } from "../database/entities/status.js";
import { PackageTest } from "../master-data/entities/package-test.entity.js";
import { Package } from "../master-data/entities/package.entity.js";
import { Test } from "../master-data/entities/test.entity.js";
import {
  assertSpecimenConfigured,
  needsSpecimenConfiguration,
} from "../master-data/specimen-configuration.js";
import { NumberScope, NumberingService } from "../numbering/numbering.service.js";
import { SamplesService } from "../samples/samples.service.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { Visit } from "../visits/entities/visit.entity.js";
import { OrderItem } from "./entities/order-item.entity.js";
import { Order } from "./entities/order.entity.js";
import type {
  AddOrderItemsDto,
  CreateOrderDto,
  OrderLineDto,
  OrderQueryDto,
  UpdateOrderDto,
} from "./dto/order.dto.js";

/** A line ready to be written, with its price already taken from the catalogue. */
interface ResolvedLine {
  testId: string | null;
  packageId: string | null;
  price: string;
  discount: string;
}

/**
 * Which statuses an order may move to from the one it holds.
 *
 * `COMPLETED` and `CANCELLED` are both terminal. A completed order has had
 * its results reported; a cancelled one was withdrawn. Neither is something
 * to reopen — the honest action is a new order, which says what actually
 * happened.
 */
const ALLOWED_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  CONFIRMED: ["IN_PROGRESS", "COMPLETED", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

/** A cancelled bill does not hold its order: another may be raised. */
const liveBill = (extra = ""): string => `EXISTS (
  SELECT 1 FROM "invoices" i
   WHERE i."order_id" = "order"."id" AND i."tenant_id" = "order"."tenant_id"
     AND i."status" <> 'CANCELLED' ${extra}
)`;

const URGENCY = `
  CASE
    WHEN "order"."status" IN ('COMPLETED', 'CANCELLED') THEN 2
    WHEN "order"."priority" = 'STAT' THEN 0
    WHEN "order"."priority" = 'URGENT' THEN 1
    ELSE 2
  END
`;

export type OrderListBill = Pick<
  Invoice,
  "id" | "invoiceNumber" | "discount" | "total" | "paidAmount" | "balanceAmount"
> & { status: InvoiceStatus };

/** An order as the list states it: itself, plus what a row has to say. */
export type OrderListRow = Order & {
  tests: { name: string }[];
  /** Tests still standing, and how many of them are reported. */
  lines: { total: number; reported: number };
  /** Null when nothing is billed; absent without `billing:read`. */
  bill?: OrderListBill | null;
};

/** What the listed orders are worth. Cancelled ones are worth nothing. */
export interface OrderMoney {
  cases: number;
  /** Before any discount. */
  price: string;
  discount: string;
  /** The bill's total, or the order's own where it is not billed yet. */
  value: string;
  received: string;
  due: string;
  notBilled: { cases: number; value: string };
}

export interface OrderSummary {
  total: number;
  counts: Record<OrderStatus, number>;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly numbering: NumberingService,
    private readonly samples: SamplesService,
    private readonly dataSource: DataSource,
    private readonly plan: PlanLimitsService,
  ) {}

  /**
   * A page of orders, never wider than the caller's branch access.
   *
   * Orders are branch-owned (docs/MULTI_TENANCY.md §12), so the list is
   * confined to `authorizedBranchIds` before any filter the caller asked
   * for. An empty grant means no orders — never all of them.
   */
  async list(context: TenantContext, query: OrderQueryDto): Promise<Paginated<OrderListRow>> {
    const { page, pageSize, skip, take } = paginationOf(query);

    if (context.authorizedBranchIds.length === 0) {
      return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
    }

    const builder = this.listQuery(context, query);
    const direction = query.sort === "OLDEST" || query.sort === "URGENT" ? "ASC" : "DESC";
    if (query.sort === "URGENT") builder.orderBy(URGENCY, "ASC");

    const [orders, total] = await builder
      .addOrderBy("order.createdAt", direction)
      // Breaks a tie, so that no row appears on two pages.
      .addOrderBy("order.id", direction)
      // Every join is to one row, so a plain window counts orders.
      .offset(skip)
      .limit(take)
      .getManyAndCount();

    const [tests, bills] = await Promise.all([
      this.testsFor(context, orders),
      this.billsFor(context, orders),
    ]);

    return {
      rows: orders.map((order) => ({
        ...order,
        ...(tests.get(order.id) ?? { tests: [], lines: { total: 0, reported: 0 } }),
        // Absent without `billing:read`, never null: null says "not billed".
        ...(bills === null ? {} : { bill: bills.get(order.id) ?? null }),
      })),
      meta: paginatedMeta(page, pageSize, total),
    };
  }

  /**
   * How many of the listed orders are at each status.
   *
   * The list's own filters **except the status**, which is what is being
   * counted — the reporting register's rule, for the same tab row.
   */
  async summary(context: TenantContext, query: OrderQueryDto): Promise<OrderSummary> {
    const counts: OrderSummary["counts"] = {
      CONFIRMED: 0,
      IN_PROGRESS: 0,
      COMPLETED: 0,
      CANCELLED: 0,
    };
    if (context.authorizedBranchIds.length === 0) return { total: 0, counts };

    const raw = await this.listQuery(context, { ...query, status: "ALL" })
      .select("order.status", "status")
      .addSelect("count(*)", "count")
      .groupBy("order.status")
      .getRawMany<{ status: OrderStatus; count: string }>();

    for (const row of raw) counts[row.status] = Number(row.count);
    return { total: raw.reduce((sum, row) => sum + Number(row.count), 0), counts };
  }

  /** The listed orders added up, over the list's own filters. Summed in SQL. */
  async money(context: TenantContext, query: OrderQueryDto): Promise<OrderMoney> {
    const zero = "0.00";
    const empty: OrderMoney = {
      cases: 0,
      price: zero,
      discount: zero,
      value: zero,
      received: zero,
      due: zero,
      notBilled: { cases: 0, value: zero },
    };
    if (context.authorizedBranchIds.length === 0) return empty;

    const sum = (expression: string, only = ""): string =>
      `round(coalesce(sum(${expression})${only}, 0), 2)`;
    const row = await this.listQuery(context, query)
      .leftJoin(
        Invoice,
        "bill",
        "bill.orderId = order.id AND bill.tenantId = order.tenantId AND bill.status <> 'CANCELLED'",
      )
      .andWhere("order.status <> 'CANCELLED'")
      .select("count(*)", "cases")
      .addSelect(sum("coalesce(bill.subtotal, order.totalAmount)"), "price")
      .addSelect(sum("coalesce(bill.discount, order.discountAmount)"), "discount")
      .addSelect(sum("coalesce(bill.total, order.netAmount)"), "value")
      .addSelect(sum("bill.paidAmount"), "received")
      .addSelect(sum("bill.balanceAmount"), "due")
      .addSelect("count(*) FILTER (WHERE bill.id IS NULL)", "unbilled")
      .addSelect(sum("order.netAmount", " FILTER (WHERE bill.id IS NULL)"), "unbilledValue")
      .getRawOne<
        Record<"cases" | "price" | "discount" | "value" | "received" | "due", string> &
          Record<"unbilled" | "unbilledValue", string>
      >();

    if (!row) return empty;
    const { cases, unbilled, unbilledValue, ...amounts } = row;
    return {
      cases: Number(cases),
      ...amounts,
      notBilled: { cases: Number(unbilled), value: unbilledValue },
    };
  }

  /**
   * The orders a list is about, before it is sorted, paged or counted.
   *
   * Public for `BusinessService`, whose figures are about these same orders.
   */
  listQuery(context: TenantContext, query: Partial<OrderQueryDto>): SelectQueryBuilder<Order> {
    const builder = this.repositories
      .for(Order, context)
      .createQueryBuilder("order")
      .leftJoinAndSelect("order.patient", "patient")
      .leftJoinAndSelect("order.visit", "visit")
      .leftJoinAndSelect("visit.doctor", "doctor")
      .leftJoinAndSelect("order.branch", "branch")
      .andWhere("order.branchId IN (:...authorizedBranches)", {
        authorizedBranches: context.authorizedBranchIds,
      });

    // Asking for a branch outside the grant narrows the result to nothing
    // rather than widening it: the predicate above still stands.
    if (query.branchId)
      builder.andWhere("order.branchId = :branchId", { branchId: query.branchId });
    if (query.patientId) {
      builder.andWhere("order.patientId = :patientId", { patientId: query.patientId });
    }
    if (query.visitId) builder.andWhere("order.visitId = :visitId", { visitId: query.visitId });
    if (query.status === "LIVE") builder.andWhere("order.status <> 'CANCELLED'");
    else if (query.status && query.status !== "ALL") {
      builder.andWhere("order.status = :status", { status: query.status });
    }
    if (query.priority)
      builder.andWhere("order.priority = :priority", { priority: query.priority });
    if (query.doctorId)
      builder.andWhere("visit.doctorId = :doctorId", { doctorId: query.doctorId });
    if (query.from) builder.andWhere("order.createdAt >= :from", { from: query.from });
    if (query.to) {
      // Inclusive of the whole closing day: `to` is a calendar date and the
      // column is an instant, so a plain `<=` would exclude that morning.
      builder.andWhere("order.createdAt < (CAST(:to AS date) + interval '1 day')", {
        to: query.to,
      });
    }
    if (query.bill) {
      if (!context.permissions.has("billing:read")) {
        throw new ForbiddenException({
          code: ApiErrorCode.FORBIDDEN,
          message: "Filtering by bill needs billing:read.",
        });
      }
      // A withdrawn order is not waiting to be billed.
      builder.andWhere(
        query.bill !== "NONE"
          ? liveBill(`AND i."balance_amount" ${query.bill === "DUE" ? ">" : "="} 0`)
          : `NOT ${liveBill()} AND "order"."status" <> 'CANCELLED'`,
      );
    }
    if (query.search) {
      const phone = phoneDigits(query.search);
      builder.andWhere(
        `("order"."order_number" ILIKE :search` +
          ` OR "patient"."patient_code" ILIKE :search` +
          ` OR "patient"."first_name" ILIKE :search` +
          ` OR "patient"."last_name" ILIKE :search` +
          ` OR ("patient"."first_name" || ' ' || coalesce("patient"."last_name", '')) ILIKE :search` +
          (phone ? ` OR regexp_replace("patient"."phone", '\\D', '', 'g') LIKE :phone` : "") +
          `)`,
        {
          search: `%${query.search.trim().replace(/\s+/g, " ")}%`,
          ...(phone ? { phone: `%${phone}%` } : {}),
        },
      );
    }

    return builder;
  }

  /**
   * What each listed order asked for, and how much of it is reported.
   *
   * A second query: joining the lines into a paged statement multiplies its
   * rows. A withdrawn test is neither named nor counted, and a package is a
   * charge rather than a test.
   */
  private async testsFor(
    context: TenantContext,
    orders: readonly Order[],
  ): Promise<Map<string, Pick<OrderListRow, "tests" | "lines">>> {
    const grouped = new Map<string, Pick<OrderListRow, "tests" | "lines">>();
    if (orders.length === 0) return grouped;

    const items = await this.repositories
      .for(OrderItem, context)
      .createQueryBuilder("item")
      .innerJoinAndSelect("item.test", "test")
      .andWhere("item.orderId IN (:...orderIds)", { orderIds: orders.map((order) => order.id) })
      .andWhere("item.status <> 'CANCELLED'")
      .orderBy("test.name", "ASC")
      .addOrderBy("item.id", "ASC")
      .getMany();

    for (const item of items) {
      const entry = grouped.get(item.orderId) ?? { tests: [], lines: { total: 0, reported: 0 } };
      entry.tests.push({ name: item.test?.name ?? "" });
      entry.lines.total += 1;
      if (item.status === "COMPLETED") entry.lines.reported += 1;
      grouped.set(item.orderId, entry);
    }
    return grouped;
  }

  /** Each order's standing bill, or `null` when this caller may not read bills. */
  private async billsFor(
    context: TenantContext,
    orders: readonly Order[],
  ): Promise<Map<string, OrderListBill> | null> {
    if (!context.permissions.has("billing:read")) return null;
    if (orders.length === 0) return new Map();

    const invoices = await this.repositories
      .for(Invoice, context)
      .createQueryBuilder("invoice")
      .andWhere("invoice.orderId IN (:...orderIds)", { orderIds: orders.map((order) => order.id) })
      .andWhere("invoice.status <> 'CANCELLED'")
      .getMany();

    return new Map(
      invoices.map((invoice) => [
        invoice.orderId,
        {
          id: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          status: invoice.status,
          discount: invoice.discount,
          total: invoice.total,
          paidAmount: invoice.paidAmount,
          balanceAmount: invoice.balanceAmount,
        },
      ]),
    );
  }

  /**
   * One order with its lines, or 404.
   *
   * An order in a branch this membership may not act in reads as not found
   * rather than forbidden: a 403 would confirm it exists, turning an
   * authorisation error into a way to probe for valid identifiers.
   */
  async findOne(context: TenantContext, id: string): Promise<Order> {
    const order = await this.itemsQuery(context).andWhere("order.id = :id", { id }).getOne();

    if (!order) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
    }

    this.assertVisibleBranch(context, order);

    return order;
  }

  /**
   * Place an order.
   *
   * The patient and branch come from the visit, never from the request
   * (docs/MULTI_TENANCY.md §7): an order happens wherever the attendance did
   * and for whoever attended, so there is no mismatched pair for a caller to
   * send. The visit must still be open — adding tests to a visit someone has
   * closed or cancelled is almost always a mistake about which visit.
   *
   * Everything after that is one transaction: allocating the order number,
   * writing the order, expanding and pricing its lines, and totalling them.
   * A failure at any point leaves no order, no orphan lines and no gap in
   * the numbering.
   */
  async create(context: TenantContext, dto: CreateOrderDto): Promise<Order> {
    if (dto.id) {
      const existing = await this.repositories
        .for(Order, context)
        .findOne({ where: { id: dto.id } });
      if (existing) return this.findOne(context, existing.id);
    }
    await this.plan.assertRoomForCase(context);

    const visit = await this.repositories.for(Visit, context).findByIdOrFail(dto.visitId);
    this.repositories.assertBranchAuthorized(context, visit.branchId);

    if (visit.status !== "OPEN") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: `This visit is ${visit.status.toLowerCase()} and cannot take new orders.`,
      });
    }

    const created = await this.insertOrder(context, dto, visit);

    return this.findOne(context, created);
  }

  private async insertOrder(
    context: TenantContext,
    dto: CreateOrderDto,
    visit: Visit,
  ): Promise<string> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const orders = this.repositories.inTransaction(Order, context, manager);
        const orderNumber = await this.numbering.next(
          manager,
          NumberScope.ORDER,
          context.tenantId,
          // Order numbers are unique per branch (docs/DATABASE.md §19).
          visit.branchId,
        );

        // `insert`, never `save`: with a client-supplied primary key `save`
        // would update whatever row already holds it, in any laboratory
        // (see `TenantScopedRepository.insert`).
        const order = await orders.insert({
          ...(dto.id ? { id: dto.id } : {}),
          branchId: visit.branchId,
          patientId: visit.patientId,
          visitId: visit.id,
          orderNumber,
          status: "CONFIRMED" as const,
          priority: dto.priority ?? "ROUTINE",
          totalAmount: "0",
          discountAmount: "0",
          netAmount: "0",
          createdBy: context.userId,
          version: 1,
        });

        await this.writeLines(context, manager, order.id, dto.items, new Set());
        await this.recalculateTotals(manager, context, order.id);

        // Placing the order is what decides which specimens are needed
        // (docs/PHASES.md §16). In the same transaction, so an order can
        // never exist with nobody knowing what to draw for it.
        await this.samples.planForOrder(manager, context, order.id);

        return order.id;
      });
    } catch (error) {
      if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) throw error;

      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "That order identifier is already in use. Generate a new one and retry.",
      });
    }
  }

  /** Add lines to an order that is still being worked. */
  async addItems(context: TenantContext, id: string, dto: AddOrderItemsDto): Promise<Order> {
    const order = await this.findOne(context, id);
    this.assertOpenForChanges(order);

    await this.dataSource.transaction(async (manager) => {
      await this.lockUninvoiced(manager, context, order.id);
      await this.changeTests(manager, context, order.id, { add: dto.items, remove: [] });
    });

    return this.findOne(context, id);
  }

  /**
   * Take tests off a case and add others to it, as one change.
   *
   * It runs inside the caller's transaction, which already holds the case's row
   * lock (`lock`), so what is read here is what is changed. Whether the case has
   * a bill is the caller's to settle: `CaseTestsService` replaces the bill in the
   * same transaction.
   *
   * What goes is taken off before anything is added, so a package can be swapped
   * for one of its own tests in a single change.
   */
  async changeTests(
    manager: EntityManager,
    context: TenantContext,
    orderId: string,
    change: { add: readonly OrderLineDto[]; remove: readonly string[] },
  ): Promise<void> {
    const items = this.repositories.inTransaction(OrderItem, context, manager);
    const lines = await items.find({ where: { orderId }, relations: { test: true } });
    const live = lines.filter((line) => line.status !== "CANCELLED");

    const going = new Set<string>();
    for (const id of change.remove) {
      const line = lines.find((candidate) => candidate.id === id);
      if (!line) {
        throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
      }
      // Somebody else took it off first, which is what was asked for.
      if (line.status === "CANCELLED") continue;

      if (line.packageId !== null && line.testId !== null) {
        throw new BadRequestException({
          code: ApiErrorCode.VALIDATION_FAILED,
          message: `"${line.test?.name ?? "This test"}" is part of a package. Remove the whole package instead.`,
        });
      }

      // A package goes with every test it paid for.
      for (const other of live) {
        if (other.id === id || (line.testId === null && other.packageId === line.packageId)) {
          going.add(other.id);
        }
      }
    }

    const staying = live.filter((line) => !going.has(line.id));
    if (staying.length === 0 && change.add.length === 0) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: "A case needs at least one test. To take them all off, cancel the case.",
      });
    }

    if (going.size > 0) {
      await this.assertRemovable(manager, context, [...going]);
      await items.update({ id: In([...going]) }, { status: "CANCELLED" as const });
    }

    await this.writeLines(
      context,
      manager,
      orderId,
      change.add,
      new Set(staying.flatMap((line) => (line.testId === null ? [] : [line.testId]))),
    );
    await this.recalculateTotals(manager, context, orderId);

    // Only the lines with no live sample are planned, so this adds a tube for a
    // new test and leaves the rest alone.
    await this.samples.planForOrder(manager, context, orderId);
    await this.closeIfReported(manager, context, orderId);
  }

  /**
   * Refuse to take off a test that work has been done for: its sample was
   * collected, it was sent to another laboratory, or somebody entered a result.
   *
   * A blank draft is not a result. Opening a sheet leaves one behind.
   */
  private async assertRemovable(
    manager: EntityManager,
    context: TenantContext,
    itemIds: readonly string[],
  ): Promise<void> {
    await this.samples.assertItemsNotDrawn(manager, context, itemIds);

    const [worked] = await manager.query<{ name: string; reported: boolean }[]>(
      `SELECT * FROM (
         SELECT t."name",
                EXISTS (SELECT 1 FROM "order_item_results" r
                         WHERE r."order_item_id" = i."id" AND r."tenant_id" = i."tenant_id"
                           AND r."has_value") AS "reported",
                EXISTS (SELECT 1 FROM "external_referrals" e
                         WHERE e."order_item_id" = i."id" AND e."tenant_id" = i."tenant_id"
                           AND e."status" NOT IN ('REJECTED', 'CANCELLED')) AS "sent"
           FROM "order_items" i
           JOIN "tests" t ON t."id" = i."test_id" AND t."tenant_id" = i."tenant_id"
          WHERE i."id" = ANY($1::uuid[]) AND i."tenant_id" = $2
       ) AS work
       WHERE "reported" OR "sent"
       ORDER BY "name"
       LIMIT 1`,
      [itemIds, context.tenantId],
    );
    if (!worked) return;

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message: worked.reported
        ? `A result has been entered for "${worked.name}", so it cannot be removed.`
        : `"${worked.name}" has been sent to another laboratory, so it cannot be removed.`,
    });
  }

  /**
   * Close a case whose only unfinished tests have just been taken off.
   *
   * Signing the last result is what closes a case otherwise
   * (`ResultLifecycleService.settleWork`), and here that signature came first.
   */
  private async closeIfReported(
    manager: EntityManager,
    context: TenantContext,
    orderId: string,
  ): Promise<void> {
    await manager.query(
      `UPDATE "orders" AS o
          SET "status" = 'COMPLETED', "version" = "version" + 1, "updated_at" = now()
        WHERE o."id" = $1 AND o."tenant_id" = $2
          AND o."status" IN ('CONFIRMED', 'IN_PROGRESS')
          AND (SELECT bool_and(i."status" = 'COMPLETED')
                 FROM "order_items" i
                WHERE i."order_id" = o."id" AND i."tenant_id" = o."tenant_id"
                  AND i."test_id" IS NOT NULL AND i."status" <> 'CANCELLED')`,
      [orderId, context.tenantId],
    );
  }

  /**
   * Price the requested lines and write them.
   *
   * `alreadyOrdered` carries the tests the order holds from an earlier
   * request, so duplicate detection spans the whole order and not just this
   * batch (docs/DESIGN.md §30).
   */
  private async writeLines(
    context: TenantContext,
    manager: EntityManager,
    orderId: string,
    lines: readonly OrderLineDto[],
    alreadyOrdered: Set<string>,
  ): Promise<void> {
    const resolved = await this.resolveLines(context, manager, lines, alreadyOrdered);
    const items = this.repositories.inTransaction(OrderItem, context, manager);

    for (const line of resolved) {
      await items.insert({
        orderId,
        testId: line.testId,
        packageId: line.packageId,
        price: line.price,
        discount: line.discount,
        status: "PENDING" as const,
      });
    }
  }

  /**
   * Turn what the caller asked for into priced lines.
   *
   * This is where the snapshot is taken (docs/PHASES.md §14): the catalogue
   * price is copied onto the line and never read again, so repricing a test
   * tomorrow cannot rewrite what this order cost.
   *
   * A package becomes several lines — one carrying its price, and one per
   * test it contains today, priced at zero. Expanding now rather than
   * resolving through `package_tests` on read is what makes the *contents* a
   * snapshot too: a package that gains a test next month must not
   * retroactively add it to an order placed today.
   */
  private async resolveLines(
    context: TenantContext,
    manager: EntityManager,
    lines: readonly OrderLineDto[],
    alreadyOrdered: Set<string>,
  ): Promise<ResolvedLine[]> {
    const tests = this.repositories.inTransaction(Test, context, manager);
    const packages = this.repositories.inTransaction(Package, context, manager);
    const resolved: ResolvedLine[] = [];
    const seen = new Set(alreadyOrdered);
    /**
     * Tests that need a tube and name none — collected rather than thrown on,
     * so one attempt reports every one of them.
     *
     * Same reasoning as the bulk import's validation pass: somebody fixing
     * twelve unconfigured tests should learn about all twelve from one
     * refusal, not discover them one order at a time.
     */
    const unconfigured: Test[] = [];

    for (const line of lines) {
      const hasTest = line.testId !== undefined;
      const hasPackage = line.packageId !== undefined;

      if (hasTest === hasPackage) {
        throw new BadRequestException({
          code: ApiErrorCode.VALIDATION_FAILED,
          message: "Each order line names either a test or a package, not both and not neither.",
        });
      }

      if (line.testId !== undefined) {
        const test = await tests.findByIdOrFail(line.testId);
        this.assertOrderable(test.status, "test", test.name);
        this.claim(seen, test.id, test.name);
        if (needsSpecimenConfiguration(test)) unconfigured.push(test);

        resolved.push({
          testId: test.id,
          packageId: null,
          price: test.price,
          discount: line.discount ?? "0",
        });
        continue;
      }

      const bundle = await packages.findByIdOrFail(line.packageId as string);
      this.assertOrderable(bundle.status, "package", bundle.name);

      const contents = await this.packageContents(context, manager, bundle.id);
      if (contents.length === 0) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message: `The package "${bundle.name}" has no tests in it and cannot be ordered.`,
        });
      }

      // The charge for the bundle. Its tests follow, priced at zero.
      resolved.push({
        testId: null,
        packageId: bundle.id,
        price: bundle.price,
        discount: line.discount ?? "0",
      });

      for (const test of contents) {
        this.claim(seen, test.id, test.name, bundle.name);
        if (needsSpecimenConfiguration(test)) unconfigured.push(test);
        resolved.push({ testId: test.id, packageId: bundle.id, price: "0", discount: "0" });
      }
    }

    assertSpecimenConfigured(unconfigured);

    return resolved;
  }

  /** The tests a package contains right now. */
  private async packageContents(
    context: TenantContext,
    manager: EntityManager,
    packageId: string,
  ): Promise<Test[]> {
    return this.repositories
      .inTransaction(Test, context, manager)
      .createQueryBuilder("test")
      .innerJoin(PackageTest, "link", "link.test_id = test.id AND link.tenant_id = test.tenant_id")
      .andWhere("link.package_id = :packageId", { packageId })
      .orderBy("test.name", "ASC")
      .getMany();
  }

  /**
   * Refuse a test that is already on the order.
   *
   * Duplicate prevention is listed among order creation's requirements
   * (docs/DESIGN.md §30), and the common way to trip it is not clicking
   * twice — it is ordering a package that happens to contain a test already
   * added on its own. Saying which package makes that fixable rather than
   * baffling.
   *
   * `uq_order_items_live_test` enforces the same rule in the database; this
   * check exists to make the refusal legible.
   */
  private claim(seen: Set<string>, testId: string, testName: string, viaPackage?: string): void {
    if (!seen.has(testId)) {
      seen.add(testId);
      return;
    }

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message: viaPackage
        ? `"${testName}" is already on this case, and the package "${viaPackage}" contains it too.`
        : `"${testName}" is already on this case.`,
    });
  }

  /** Retirement exists precisely so that retired configuration stops being orderable. */
  private assertOrderable(status: string, kind: string, name: string): void {
    if (status === "ACTIVE") return;

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message: `The ${kind} "${name}" has been retired and can no longer be ordered.`,
    });
  }

  /**
   * Re-total an order from its lines, in the database.
   *
   * Every figure here is NUMERIC and every sum is computed by PostgreSQL.
   * Nothing is added up in JavaScript, because JavaScript has one numeric
   * type and it is a double — which cannot represent 0.1, let alone total a
   * column of prices without drift (docs/DATABASE.md §2).
   *
   * Cancelled lines are excluded: an order with a withdrawn test is owed
   * less. The order's own cancellation is different and deliberately does
   * *not* touch the lines, so a cancelled order still records what it was
   * worth.
   *
   * `version` is untouched. It exists so that a client cannot overwrite an
   * edit it never saw (docs/DATABASE.md §38), and these three columns are
   * server-derived — no client ever sends them, so none can clobber them.
   * Bumping it here would only invalidate the caller's token for edits it is
   * genuinely entitled to make.
   *
   * Raw SQL is a deliberate exception to routing everything through
   * `TenantScopedRepository`: `UPDATE … FROM (subquery)` is not something
   * that wrapper expresses. The tenant is not thereby unscoped — it is bound
   * into both the inner and outer predicates, from the request's
   * server-derived context.
   */
  private async recalculateTotals(
    manager: EntityManager,
    context: TenantContext,
    orderId: string,
  ): Promise<void> {
    await manager.query(
      `UPDATE "orders" AS o
          SET "total_amount"    = t.total,
              "discount_amount" = t.discount,
              "net_amount"      = t.net,
              "updated_at"      = now()
         FROM (
           SELECT coalesce(sum("price"), 0)      AS total,
                  coalesce(sum("discount"), 0)   AS discount,
                  coalesce(sum("net_amount"), 0) AS net
             FROM "order_items"
            WHERE "order_id" = $1
              AND "tenant_id" = $2
              AND "status" <> 'CANCELLED'
         ) AS t
        WHERE o."id" = $1
          AND o."tenant_id" = $2`,
      [orderId, context.tenantId],
    );
  }

  /** Change an order's own fields, refusing a stale write (docs/DATABASE.md §38). */
  async update(context: TenantContext, id: string, dto: UpdateOrderDto): Promise<Order> {
    const { expectedVersion, ...changes } = dto;
    const order = await this.findOne(context, id);
    this.assertOpenForChanges(order);

    const defined = Object.fromEntries(
      Object.entries(changes).filter(([, value]) => value !== undefined),
    );

    const result = await this.repositories.for(Order, context).update(
      { id, version: expectedVersion ?? order.version },
      {
        ...defined,
        version: order.version + 1,
      },
    );

    if (result.affected === 0) {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          "This order has been changed by someone else since you loaded it. " +
          "Reload it and reapply your changes.",
      });
    }

    return this.findOne(context, id);
  }

  /** Move an order along its lifecycle. Cancellation has its own method. */
  async setStatus(
    context: TenantContext,
    id: string,
    status: Exclude<OrderStatus, "CANCELLED">,
  ): Promise<Order> {
    return this.transition(context, id, status);
  }

  /**
   * Withdraw an order.
   *
   * Separate from `setStatus` because it is a separate grant:
   * `order:cancel` is its own permission in the catalogue, and one route
   * cannot demand different permissions for different bodies.
   *
   * The lines are deliberately left alone. Cancelling them would re-total
   * the order to zero and erase what it was worth, and a cancelled order is
   * still a record of something that was asked for.
   */
  async cancel(context: TenantContext, id: string): Promise<Order> {
    const order = await this.findOne(context, id);

    if (order.status === "CANCELLED") return order;
    this.assertTransitionAllowed(order.status, "CANCELLED");

    // The lock and the invoice check are in one transaction with the write,
    // so an invoice cannot be raised against this order while it is being
    // withdrawn (see `lockUninvoiced`).
    await this.dataSource.transaction(async (manager) => {
      await this.lockUninvoiced(manager, context, id);

      await this.repositories
        .inTransaction(Order, context, manager)
        .update({ id }, { status: "CANCELLED" as const, version: order.version + 1 });
    });

    return this.findOne(context, id);
  }

  private async transition(
    context: TenantContext,
    id: string,
    status: OrderStatus,
  ): Promise<Order> {
    const order = await this.findOne(context, id);

    if (order.status === status) return order;

    this.assertTransitionAllowed(order.status, status);

    await this.repositories
      .for(Order, context)
      .update({ id }, { status, version: order.version + 1 });

    return this.findOne(context, id);
  }

  /**
   * Withdraw one line, or move it along.
   *
   * A test is cancelled rather than deleted, for the reason everything else
   * in this system is: the row is the record that it was ordered, and from
   * Phase 10 a sample may already reference it (docs/DATABASE.md §43).
   *
   * The order is re-totalled afterwards, so withdrawing a test reduces what
   * is owed.
   */
  async setItemStatus(
    context: TenantContext,
    orderId: string,
    itemId: string,
    status: OrderItemStatus,
  ): Promise<Order> {
    const order = await this.findOne(context, orderId);
    this.assertOpenForChanges(order);

    const item = this.standingLine(order, itemId);

    // A package takes its tests with it, so this can be about more lines than the
    // one named.
    const isPackage = item.packageId !== null && item.testId === null;
    const affected = order.items
      .filter((other) => other.status !== "CANCELLED")
      .filter((other) => other.id === itemId || (isPackage && other.packageId === item.packageId))
      .map((other) => other.id);

    await this.dataSource.transaction(async (manager) => {
      await this.lockUninvoiced(manager, context, orderId);

      // Inside the order's row lock, so a sample cannot be collected in the
      // window between this check and the write it guards.
      if (status === "CANCELLED") {
        await this.assertRemovable(manager, context, affected);
      }

      await this.repositories
        .inTransaction(OrderItem, context, manager)
        .update({ id: In(affected) }, { status });

      await this.recalculateTotals(manager, context, orderId);
    });

    return this.findOne(context, orderId);
  }

  /**
   * A line of this order that has not been withdrawn.
   *
   * A withdrawn one is never written to again: which tests an old bill was for is
   * read from when each line went (`BillDocumentService`). A test that is wanted
   * after all is added as a new line.
   */
  private standingLine(order: Order, itemId: string): OrderItem {
    const item = order.items.find((candidate) => candidate.id === itemId);
    if (!item) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
    }
    if (item.status !== "CANCELLED") return item;

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message: "This test was taken off the case. Add it again instead.",
    });
  }

  /** Change a line's discount, then re-total. */
  async setItemDiscount(
    context: TenantContext,
    orderId: string,
    itemId: string,
    discount: string,
  ): Promise<Order> {
    const order = await this.findOne(context, orderId);
    this.assertOpenForChanges(order);
    this.standingLine(order, itemId);

    try {
      await this.dataSource.transaction(async (manager) => {
        await this.lockUninvoiced(manager, context, orderId);

        await this.repositories
          .inTransaction(OrderItem, context, manager)
          .update({ id: itemId }, { discount });

        await this.recalculateTotals(manager, context, orderId);
      });
    } catch (error) {
      // The database refuses a discount larger than the price; without this
      // the refusal would escape as a 500.
      if (sqlStateOf(error) !== SqlState.CHECK_VIOLATION) throw error;

      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: "A discount cannot exceed the price of the line it applies to.",
      });
    }

    return this.findOne(context, orderId);
  }

  /**
   * Refuse to change an order that has been billed (docs/PHASES.md §15).
   *
   * An invoice snapshots what the order cost at the moment it was raised,
   * and nothing recomputes it afterwards — that is what makes it a statement
   * rather than a live view. Adding a test to an already-invoiced order, or
   * discounting one, would therefore leave the two silently disagreeing
   * about what is owed, which is exactly the inconsistency Phase 9's gate is
   * about.
   *
   * So the order is frozen while a live invoice stands. Cancelling the
   * invoice releases it, and the amended order can then be billed again —
   * `uq_invoices_order` is partial on `status <> 'CANCELLED'`, so both
   * documents survive and the correction is visible.
   *
   * Reached through a tenant-scoped repository rather than through
   * `BillingService`, so `OrdersModule` and `BillingModule` do not form a
   * cycle.
   */
  private async lockUninvoiced(
    manager: EntityManager,
    context: TenantContext,
    orderId: string,
  ): Promise<void> {
    await this.lock(manager, context, orderId);

    const invoiced = await this.repositories
      .inTransaction(Invoice, context, manager)
      .exists({ orderId, status: Not("CANCELLED") });

    if (!invoiced) return;

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message:
        "This order has been invoiced and can no longer be changed. " +
        "Cancel the invoice first if it needs amending.",
    });
  }

  /**
   * Take the order's row lock, and hold it to the end of this transaction.
   *
   * `BillingService` locks the same row while it reads the figures it bills, so
   * the two serialise rather than interleave. It has to come **before** looking
   * for an invoice: checking first would be advisory only, because an invoice
   * could be raised between the check and the write and would then state a total
   * the order no longer agrees with.
   *
   * Raw SQL because `TenantScopedRepository` does not express `FOR UPDATE`.
   * `tenant_id` is bound from the server-derived context, so this cannot lock
   * another laboratory's row.
   */
  private async lock(
    manager: EntityManager,
    context: TenantContext,
    orderId: string,
  ): Promise<Pick<Order, "status"> | undefined> {
    const [row] = await manager.query<Pick<Order, "status">[]>(
      `SELECT "status" FROM "orders" WHERE "id" = $1 AND "tenant_id" = $2 FOR UPDATE`,
      [orderId, context.tenantId],
    );
    return row;
  }

  /** The same lock, for a change that settles the case's bill itself. */
  async lockForChanges(
    manager: EntityManager,
    context: TenantContext,
    orderId: string,
  ): Promise<void> {
    const order = await this.lock(manager, context, orderId);
    if (!order) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
    }
    this.assertOpenForChanges(order);
  }

  /** The lifecycle rule, shared by `transition` and `cancel`. */
  private assertTransitionAllowed(from: OrderStatus, to: OrderStatus): void {
    if (ALLOWED_TRANSITIONS[from].includes(to)) return;

    throw new BadRequestException({
      code: ApiErrorCode.VALIDATION_FAILED,
      message: `A ${from.toLowerCase().replace("_", " ")} order cannot be marked ${to
        .toLowerCase()
        .replace("_", " ")}.`,
    });
  }

  /** Orders that are finished or withdrawn are a record, not a working document. */
  private assertOpenForChanges(order: Pick<Order, "status">): void {
    if (order.status === "CONFIRMED" || order.status === "IN_PROGRESS") return;

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message: `This case is ${order.status.toLowerCase()} and can no longer be changed.`,
    });
  }

  /**
   * An order with its lines, each line with what it names.
   *
   * Ordered so a reader sees the shape of the order: standalone tests first,
   * then each package as a block with its charge line at the head of the
   * tests it paid for.
   */
  private itemsQuery(context: TenantContext): SelectQueryBuilder<Order> {
    return (
      this.repositories
        .for(Order, context)
        .createQueryBuilder("order")
        .leftJoinAndSelect("order.patient", "patient")
        .leftJoinAndSelect("order.visit", "visit")
        // The referrer, which is the visit's property and never the order's
        // (docs/DATABASE.md's inheritance chain). Joined here because the
        // case sidebar states "Referred by" on every screen about an order
        // and reads it from this endpoint — the invoice response has always
        // joined it for the same reason.
        .leftJoinAndSelect("visit.doctor", "doctor")
        .leftJoinAndSelect("order.branch", "branch")
        .leftJoinAndSelect("order.items", "item")
        .leftJoinAndSelect("item.test", "test")
        .leftJoinAndSelect("item.package", "package")
        .orderBy("item.packageId", "ASC", "NULLS FIRST")
        .addOrderBy("test.name", "ASC", "NULLS FIRST")
    );
  }

  /** Branch access is a second axis of authorisation, checked on every read. */
  private assertVisibleBranch(context: TenantContext, order: Order): void {
    if (context.authorizedBranchIds.includes(order.branchId)) return;

    throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
  }
}
