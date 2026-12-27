import { STATES } from "./gst.js";
import type { InvoiceParties, PlatformInvoice } from "./invoices.service.js";
import { rupees } from "./money.js";

const DAY = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const esc = (value: string): string => value.replace(/[&<>"']/g, (one) => ESCAPES[one] ?? one);
const isZero = (amount: string): boolean => !/[1-9]/.test(amount);

/**
 * What a laboratory is charged, on paper.
 *
 * Paid, it is the tax invoice, with the particulars rule 46 of the CGST Rules
 * asks for. Until then it is a request for payment and says so: it has no
 * number, and must not be mistaken for one that does.
 */
export function invoiceHtml(invoice: PlatformInvoice & InvoiceParties, inWords: string): string {
  const paid = invoice.status === "PAID";
  const title = paid
    ? invoice.sellerGstin === null
      ? "Invoice"
      : "Tax invoice"
    : invoice.status === "VOID"
      ? "Cancelled request"
      : "Payment request";

  const facts: [string, string][] = [
    ...(invoice.number ? ([["Invoice number", invoice.number]] as [string, string][]) : []),
    [paid ? "Date" : "Pay by", DAY.format(invoice.paidAt ?? invoice.dueAt)],
    ["Lab ID", invoice.labId],
    ["Place of supply", `${STATES[invoice.buyerStateCode] ?? ""} (${invoice.buyerStateCode})`],
    ...(paid && invoice.paymentReference
      ? ([["Payment", invoice.paymentReference]] as [string, string][])
      : []),
  ];
  const period =
    invoice.periodStartsAt && invoice.periodEndsAt
      ? `${DAY.format(invoice.periodStartsAt)} to ${DAY.format(invoice.periodEndsAt)}`
      : invoice.cycle === "YEARLY"
        ? "One year"
        : "One month";
  const half = String(Number(invoice.taxRate) / 2);
  const sums: [string, string][] = [
    ...(isZero(invoice.credit)
      ? []
      : ([["Credit for unused time", `-${invoice.credit}`]] as [string, string][])),
    ["Taxable value", invoice.taxable],
    ...([
      [`CGST ${half}%`, invoice.cgst],
      [`SGST ${half}%`, invoice.sgst],
      [`IGST ${String(Number(invoice.taxRate))}%`, invoice.igst],
    ].filter(([, amount]) => !isZero(amount ?? "0")) as [string, string][]),
  ];
  const party = (heading: string, name: string, address: string, gstin: string | null) => `
    <div><h2>${heading}</h2><strong>${esc(name)}</strong><p>${esc(address)}</p>
      ${gstin ? `<p>GSTIN ${esc(gstin)}</p>` : ""}</div>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>
    @page { size: A4; margin: 16mm; }
    body { font: 10pt/1.45 system-ui, "Helvetica Neue", Arial, sans-serif; color: #1f2937; margin: 0; }
    header { display: flex; justify-content: space-between; border-bottom: 0.6mm solid #1f3158; padding-bottom: 5mm; }
    h1 { font-size: 17pt; margin: 0; color: #1f3158; }
    h2 { font-size: 8pt; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; margin: 0 0 1mm; }
    p { margin: 0; white-space: pre-line; }
    dl { display: grid; grid-template-columns: auto auto; gap: 0.5mm 5mm; margin: 0; }
    dt { color: #64748b; } dd { margin: 0; font-weight: 600; text-align: right; }
    .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 10mm; margin: 8mm 0; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; font-size: 8pt; text-transform: uppercase; color: #64748b; border-bottom: 0.3mm solid #cbd5e1; padding: 2mm 0; }
    td { padding: 2.5mm 0; border-bottom: 0.2mm solid #e2e8f0; vertical-align: top; }
    .n { text-align: right; font-variant-numeric: tabular-nums; }
    .sums { width: 80mm; margin-left: auto; } .sums td { border: 0; padding: 1mm 0; }
    .sums .total td { border-top: 0.4mm solid #1f3158; font-weight: 700; font-size: 12pt; padding-top: 2mm; }
    footer { margin-top: 10mm; color: #64748b; font-size: 8.5pt; }
  </style></head><body>
  <header><h1>${title}</h1><dl>${facts
    .map(([name, value]) => `<dt>${name}</dt><dd>${esc(value)}</dd>`)
    .join("")}</dl></header>
  <section class="parties">
    ${party("From", invoice.sellerName, invoice.sellerAddress, invoice.sellerGstin)}
    ${party("To", invoice.buyerName, invoice.buyerAddress, invoice.buyerGstin)}
  </section>
  <table><thead><tr><th>Description</th><th>SAC</th><th class="n">Amount</th></tr></thead><tbody><tr>
    <td>${esc(invoice.planName)} plan, ${invoice.cycle === "YEARLY" ? "yearly" : "monthly"}
      <p style="color:#64748b">${period}</p></td>
    <td>${esc(invoice.sacCode ?? "")}</td><td class="n">${rupees(invoice.price)}</td>
  </tr></tbody></table>
  <table class="sums"><tbody>${sums
    .map(([name, value]) => `<tr><td>${name}</td><td class="n">${rupees(value)}</td></tr>`)
    .join("")}<tr class="total"><td>Total</td><td class="n">${rupees(invoice.total)}</td></tr>
  </tbody></table>
  <p style="margin-top:4mm">${esc(inWords)}</p>
  <footer>${
    paid
      ? "Paid in full. Tax is not payable on reverse charge. Made by computer; no signature is needed."
      : "This is not a tax invoice. One is made when the payment is received."
  }</footer></body></html>`;
}
