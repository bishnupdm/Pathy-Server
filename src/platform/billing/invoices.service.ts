import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";

import { amountInWords } from "../../billing/document/amount-in-words.js";
import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../../common/http/pagination.dto.js";
import type { Paginated } from "../../common/http/pagination.dto.js";
import { PDF_RENDERER } from "../../pdf/pdf-renderer.js";
import type { PdfRenderer } from "../../pdf/pdf-renderer.js";
import type { InvoiceQueryDto } from "../dto/billing.dto.js";
import { likeTerm } from "../platform-log.service.js";
import type { Cycle } from "./charges.service.js";
import { invoiceHtml } from "./invoice-html.js";

export interface PlatformInvoice {
  id: string;
  tenantId: string;
  labName: string;
  labId: string;
  status: "DUE" | "PAID" | "VOID";
  /** Only once it is paid. */
  number: string | null;
  planName: string;
  cycle: Cycle;
  startsWhenPaid: boolean;
  price: string;
  credit: string;
  taxable: string;
  taxRate: string;
  cgst: string;
  sgst: string;
  igst: string;
  total: string;
  dueAt: Date;
  paidAt: Date | null;
  periodStartsAt: Date | null;
  periodEndsAt: Date | null;
  paidHow: "ONLINE" | "BY_HAND" | null;
  paymentReference: string | null;
  createdAt: Date;
}

/** The same, with who it is between: what the paper needs. */
export interface InvoiceParties {
  sellerName: string;
  sellerAddress: string;
  sellerGstin: string | null;
  sacCode: string | null;
  buyerName: string;
  buyerAddress: string;
  buyerStateCode: string;
  buyerGstin: string | null;
}

const COLUMNS = `
  i."id", i."tenant_id" AS "tenantId", t."name" AS "labName", t."code" AS "labId", i."status",
  i."number", i."plan_name" AS "planName", i."billing_cycle" AS "cycle",
  i."starts_when_paid" AS "startsWhenPaid", i."price", i."credit", i."taxable",
  i."tax_rate" AS "taxRate", i."cgst", i."sgst", i."igst", i."total", i."due_at" AS "dueAt",
  i."paid_at" AS "paidAt", i."period_starts_at" AS "periodStartsAt",
  i."period_ends_at" AS "periodEndsAt", i."paid_how" AS "paidHow",
  i."payment_reference" AS "paymentReference", i."created_at" AS "createdAt"`;
const FROM = `FROM "platform_invoices" i JOIN "tenants" t ON t."id" = i."tenant_id"`;
const MATCHING = `
  ${FROM}
 WHERE ($1 = '' OR i."status" = $1) AND ($2::uuid IS NULL OR i."tenant_id" = $2)
   AND ($3 = '' OR t."name" ILIKE $3 OR t."code" ILIKE $3 OR i."number" ILIKE $3
        OR i."payment_reference" ILIKE $3)`;

/** Reading charges, and drawing them on paper. `ChargesService` makes them. */
@Injectable()
export class PlatformInvoicesService {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(PDF_RENDERER) private readonly renderer: PdfRenderer,
  ) {}

  async list(query: InvoiceQueryDto): Promise<Paginated<PlatformInvoice>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    const which = [query.status ?? "", query.tenantId ?? null, likeTerm(query.search)];
    const [rows, count] = await Promise.all([
      this.dataSource.query<PlatformInvoice[]>(
        `SELECT ${COLUMNS} ${MATCHING}
          ORDER BY (i."status" = 'DUE') DESC, coalesce(i."paid_at", i."created_at") DESC, i."id"
          LIMIT $4 OFFSET $5`,
        [...which, take, skip],
      ),
      this.dataSource.query<{ total: number }[]>(
        `SELECT count(*)::int AS "total" ${MATCHING}`,
        which,
      ),
    ]);
    return { rows, meta: paginatedMeta(page, pageSize, count[0]?.total ?? 0) };
  }

  /** What a laboratory's owner sees: the one to pay, and those it paid. */
  forLaboratory(tenantId: string): Promise<PlatformInvoice[]> {
    return this.dataSource.query<PlatformInvoice[]>(
      `SELECT ${COLUMNS} ${FROM} WHERE i."tenant_id" = $1 AND i."status" <> 'VOID'
        ORDER BY (i."status" = 'DUE') DESC, i."paid_at" DESC LIMIT 100`,
      [tenantId],
    );
  }

  /** `tenantId` when a laboratory asks: another's is not there at all. */
  async pdf(id: string, tenantId: string | null): Promise<{ name: string; bytes: Buffer }> {
    const [row] = await this.dataSource.query<(PlatformInvoice & InvoiceParties)[]>(
      `SELECT ${COLUMNS}, i."seller_name" AS "sellerName", i."seller_address" AS "sellerAddress",
              i."seller_gstin" AS "sellerGstin", i."sac_code" AS "sacCode",
              i."buyer_name" AS "buyerName", i."buyer_address" AS "buyerAddress",
              i."buyer_state_code" AS "buyerStateCode", i."buyer_gstin" AS "buyerGstin"
         ${FROM} WHERE i."id" = $1 AND ($2::uuid IS NULL OR i."tenant_id" = $2)`,
      [id, tenantId],
    );
    if (!row) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "No such invoice." });
    }
    return {
      name: `${(row.number ?? "payment-request").replaceAll("/", "-")}.pdf`,
      bytes: await this.renderer.render(invoiceHtml(row, amountInWords(row.total))),
    };
  }
}
