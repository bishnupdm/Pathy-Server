import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { DocumentTemplatesService } from "../documents/document-templates.service.js";
import type { Order } from "../orders/entities/order.entity.js";
import { OrdersService } from "../orders/orders.service.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { BillingService, invoiceRefusal } from "./billing.service.js";
import type { ChangeCaseTestsDto } from "./dto/billing.dto.js";
import { Invoice } from "./entities/invoice.entity.js";

/** The bill standing on a case, with the discount given on the bill alone. */
interface StandingBill {
  id: string;
  version: number;
  /** What the bill took off beyond the lines' own discounts. */
  counterDiscount: string;
  tax: string;
}

export interface ChangedCase {
  order: Order;
  /** The bill the case has now. Null when it has none. */
  invoice: Invoice | null;
}

/**
 * Changing the tests on a case, and its bill with them (docs/API.md §15).
 *
 * A bill is never edited: the one standing is cancelled and another is raised for
 * what the case now holds, which leaves both on record. It is one transaction, so
 * a case is never left with its tests changed and nothing billed.
 *
 * Only while no money has been received. A payment belongs to the bill it was
 * taken on, and its receipt says so.
 *
 * It lives here and not in `OrdersModule` because it needs both: billing may know
 * about orders, and orders know nothing of this module.
 */
@Injectable()
export class CaseTestsService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly orders: OrdersService,
    private readonly billing: BillingService,
    private readonly templates: DocumentTemplatesService,
    private readonly dataSource: DataSource,
  ) {}

  async change(
    context: TenantContext,
    orderId: string,
    dto: ChangeCaseTestsDto,
  ): Promise<ChangedCase> {
    const order = await this.orders.findOne(context, orderId);
    if (await this.alreadyDone(context, orderId, dto.id)) return this.answer(context, orderId);

    if (dto.replaces === undefined) {
      if (dto.additionalDiscount !== undefined) {
        throw new BadRequestException({
          code: ApiErrorCode.VALIDATION_FAILED,
          message: "This case has no bill to put a discount on.",
        });
      }
    } else if (!context.permissions.has("billing:create")) {
      throw new ForbiddenException({
        code: ApiErrorCode.FORBIDDEN,
        message: "Changing these tests makes a new bill, which you do not have access to do.",
      });
    }

    // Resolved before the transaction opens, as `BillingService` does.
    const templateVersionId =
      dto.replaces === undefined
        ? null
        : await this.templates.currentVersionId(context, order.branchId, "INVOICE");

    try {
      await this.dataSource.transaction(async (manager) => {
        // The number before the case, as raising a bill takes them. The other way
        // round, two requests could each hold what the other is waiting for.
        const invoiceNumber =
          templateVersionId === null
            ? null
            : await this.billing.nextNumber(manager, context, order.branchId);

        await this.orders.lockForChanges(manager, context, orderId);
        const standing = await this.standingBill(manager, context, orderId);

        if (standing?.id !== dto.replaces) {
          throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message:
              "The bill for this case has changed since you opened it, so nothing was saved. " +
              "Check the tests and save again.",
          });
        }

        if (standing) await this.withdraw(manager, context, standing);

        await this.orders.changeTests(manager, context, orderId, {
          add: dto.add ?? [],
          remove: dto.remove ?? [],
        });

        if (standing && templateVersionId !== null && invoiceNumber !== null) {
          await this.billing.insertInvoice(manager, context, {
            id: dto.id,
            orderId,
            // What was agreed at the counter still stands unless somebody says
            // otherwise, or the price would go up with nobody having meant it.
            additionalDiscount: dto.additionalDiscount ?? standing.counterDiscount,
            tax: standing.tax,
            invoiceNumber,
            templateVersionId,
          });
        }
      });
    } catch (error) {
      // The same request twice at once: the first one did it.
      if (await this.alreadyDone(context, orderId, dto.id)) return this.answer(context, orderId);
      throw invoiceRefusal(error);
    }

    return this.answer(context, orderId);
  }

  /** Whether an earlier try of this same request went through. */
  private async alreadyDone(
    context: TenantContext,
    orderId: string,
    id: string | undefined,
  ): Promise<boolean> {
    if (id === undefined) return false;
    return this.repositories.for(Invoice, context).exists({ id, orderId });
  }

  private async answer(context: TenantContext, orderId: string): Promise<ChangedCase> {
    const order = await this.orders.findOne(context, orderId);
    const invoice = await this.repositories
      .for(Invoice, context)
      .createQueryBuilder("invoice")
      .andWhere("invoice.orderId = :orderId", { orderId })
      .andWhere("invoice.status <> 'CANCELLED'")
      .getOne();

    return { order, invoice };
  }

  /**
   * The bill the case has, locked so that no payment can land on it meanwhile.
   *
   * The counter discount is the bill's own less the lines', and PostgreSQL does
   * the subtraction. The lines cannot have moved since: a billed case is frozen.
   */
  private async standingBill(
    manager: EntityManager,
    context: TenantContext,
    orderId: string,
  ): Promise<StandingBill | undefined> {
    const [bill] = await manager.query<StandingBill[]>(
      `SELECT i."id", i."version", i."tax",
              i."discount" - o."discount_amount" AS "counterDiscount"
         FROM "invoices" i
         JOIN "orders" o ON o."id" = i."order_id" AND o."tenant_id" = i."tenant_id"
        WHERE i."order_id" = $1 AND i."tenant_id" = $2 AND i."status" <> 'CANCELLED'
          FOR UPDATE OF i`,
      [orderId, context.tenantId],
    );
    return bill;
  }

  private async withdraw(
    manager: EntityManager,
    context: TenantContext,
    bill: StandingBill,
  ): Promise<void> {
    const invoices = this.repositories.inTransaction(Invoice, context, manager);
    if (await this.billing.withdraw(invoices, bill)) return;

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message:
        "Money has been received on this case's bill, so its tests cannot be changed. " +
        "Cancel the payment first, or make a new case for the extra tests.",
    });
  }
}
