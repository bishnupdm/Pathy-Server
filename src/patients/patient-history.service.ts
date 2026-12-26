import { Injectable } from "@nestjs/common";
import { In } from "typeorm";

import { Invoice } from "../billing/entities/invoice.entity.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import type { InvoiceStatus } from "../database/entities/status.js";
import { Order } from "../orders/entities/order.entity.js";
import type { RegisterRow } from "../reports/report-register.service.js";
import { ReportRegisterService } from "../reports/report-register.service.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import type { Visit } from "../visits/entities/visit.entity.js";
import { VisitsService } from "../visits/visits.service.js";
import type { PatientQueryDto } from "./dto/patient.dto.js";
import type { Patient } from "./entities/patient.entity.js";
import { PatientsService } from "./patients.service.js";

export interface HistoryBill {
  id: string;
  invoiceNumber: string;
  status: InvoiceStatus;
  total: string;
  paidAmount: string;
  balanceAmount: string;
}

/**
 * One order as the history shows it: the reporting register's row, less what
 * the visit already says, plus its money.
 */
export type HistoryRegistration = Omit<
  RegisterRow,
  "patient" | "doctor" | "branch" | "stage" | "report"
> & {
  netAmount: string;
  /** Without `report:read`, neither is here. */
  stage?: RegisterRow["stage"];
  report?: RegisterRow["report"];
  /** The live bill, or null when none was raised. Absent without `billing:read`. */
  bill?: HistoryBill | null;
};

export type HistoryVisit = Visit & {
  /** Absent without `order:read`; empty when nothing was ordered. */
  registrations?: HistoryRegistration[];
};

export interface PatientHistory {
  patient: Patient;
  visits: readonly HistoryVisit[];
  /** Owed across live bills. Absent without `billing:read`. */
  dueAmount?: string;
}

/**
 * What happened to one patient: their visits, and what came of each.
 *
 * The route asks for `patient:read` and `visit:read` only. Orders, bills and
 * reports each have their own grant, and a caller without one gets the
 * history with that part **left out**, never zeroed, instead of a refusal of
 * all of it.
 */
@Injectable()
export class PatientHistoryService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly patients: PatientsService,
    private readonly visits: VisitsService,
    private readonly register: ReportRegisterService,
  ) {}

  async of(
    context: TenantContext,
    id: string,
    query: PatientQueryDto,
  ): Promise<{ history: PatientHistory; meta: Paginated<Visit>["meta"] }> {
    const patient = await this.patients.findOne(context, id);
    const { rows, meta } = await this.visits.list(context, {
      ...query,
      patientId: id,
      status: "ALL",
    });
    const seesBills = context.permissions.has("billing:read");

    return {
      history: {
        patient,
        visits: context.permissions.has("order:read")
          ? await this.withRegistrations(context, rows, seesBills)
          : rows,
        ...(seesBills ? { dueAmount: await this.patients.owedBy(context, id) } : {}),
      },
      meta,
    };
  }

  private async withRegistrations(
    context: TenantContext,
    visits: readonly Visit[],
    seesBills: boolean,
  ): Promise<HistoryVisit[]> {
    const byVisit = await this.register.forVisits(
      context,
      visits.map((visit) => visit.id),
    );
    const orderIds = [...byVisit.values()].flat().map((row) => row.orderId);
    const seesReports = context.permissions.has("report:read");

    const net = new Map<string, string>();
    const bills = new Map<string, HistoryBill>();
    if (orderIds.length > 0) {
      const orders = await this.repositories
        .for(Order, context)
        .find({ where: { id: In(orderIds) }, select: { id: true, netAmount: true } });
      for (const order of orders) net.set(order.id, order.netAmount);

      if (seesBills) {
        // At most one live bill per order; a cancelled one asks for nothing.
        const invoices = await this.repositories
          .for(Invoice, context)
          .createQueryBuilder("invoice")
          .andWhere("invoice.orderId IN (:...orderIds)", { orderIds })
          .andWhere("invoice.status <> 'CANCELLED'")
          .getMany();
        for (const invoice of invoices) {
          bills.set(invoice.orderId, {
            id: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            status: invoice.status,
            total: invoice.total,
            paidAmount: invoice.paidAmount,
            balanceAmount: invoice.balanceAmount,
          });
        }
      }
    }

    return visits.map((visit) =>
      Object.assign(visit, {
        registrations: (byVisit.get(visit.id) ?? []).map((row): HistoryRegistration => ({
          orderId: row.orderId,
          orderNumber: row.orderNumber,
          registeredAt: row.registeredAt,
          priority: row.priority,
          orderStatus: row.orderStatus,
          lines: row.lines,
          items: row.items,
          netAmount: net.get(row.orderId) ?? "0.00",
          ...(seesReports ? { stage: row.stage, report: row.report } : {}),
          ...(seesBills ? { bill: bills.get(row.orderId) ?? null } : {}),
        })),
      }),
    );
  }
}
