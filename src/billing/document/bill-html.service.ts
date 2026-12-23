import { Injectable } from "@nestjs/common";

import {
  chromeCss,
  chromeFooterHtml,
  chromeFrameClose,
  chromeFrameOpen,
  chromeHeaderHtml,
  chromePageImageHtml,
  chromeWatermarkHtml,
} from "../../documents/document-chrome.html.js";
import type { ChromeBody, DocumentChrome } from "../../documents/document-chrome.js";

import type { BillPageSize } from "../dto/billing.dto.js";
import { code128bBars, code128bModuleCount } from "./code128.js";
import type { BillDocument, BillLine, BillPayment } from "./bill-document.js";

/**
 * The bill, as HTML (docs/UI_IMPLEMENTATION_PLAN.md §T.5).
 *
 * ## A third document layout, not a variant of the other two
 *
 * Phase 10.1 owns the A4 label sheet and Phase 12 owns the A4 report. This
 * is A5, which is what a counter printer is loaded with and what a patient
 * puts in a pocket. `AGENTS.md` is explicit that Phase 12's reports "get
 * their own document layout and must not be bolted onto" the label one;
 * the same reasoning makes this a third rather than a parameter on either.
 *
 * ## Everything is inline, and nothing is fetched
 *
 * One `<style>` block, the letterhead as a data URI, the barcode as inline
 * SVG, no scripts and no network. The browser that renders this has no
 * session and could not authenticate for an image even if asked — and a
 * PDF that depended on a URL still resolving would stop reproducing the day
 * that URL moved.
 *
 * ## Every value is escaped
 *
 * A patient's name, a doctor's name and a payment reference all reach this
 * as text somebody typed, and the output goes to a real browser. `escape`
 * is applied at every interpolation without exception; the only
 * un-escaped interpolations are numbers this file computed and the SVG it
 * generated itself.
 *
 * ## Nothing here calculates money
 *
 * Every amount is printed exactly as `BillDocumentService` resolved it,
 * including the words — this file does not know how to add.
 *
 * ## What is on the paper, and what is not
 *
 * The department breakdown is **not**. It is operational context — what
 * each department charged, for a counter reconciling a day — and a
 * patient's copy itemises the investigations already. It lives as a panel
 * on the billing screen beside the preview, which is also what keeps this
 * rendering and the browser's identical in content (§T.7 note 1): the two
 * must differ only in how they are painted.
 *
 * ## The stock is the only thing a caller may change
 *
 * `pageSize` moves one line of `@page` and nothing else: the layout is
 * designed against A5 and simply has more room on A4. Nothing about what
 * the document *says* is a parameter, which is what keeps one bill one
 * document however it is printed.
 */
@Injectable()
export class BillHtmlService {
  /**
   * The bill, as a complete self-contained document.
   *
   * `chrome` is the laboratory's template, resolved
   * (docs/UI_IMPLEMENTATION_PLAN.md §AD). **Optional**, and absent this
   * renders exactly what it rendered before templates existed — which is
   * what lets `test/bill-document.spec.ts` keep asserting the document it
   * was written against.
   *
   * With chrome, the head and foot come from the template and its
   * stylesheet is emitted **after** this one, so page size, margins,
   * palette and typeface override the built-ins. `pageSize` still travels
   * on the request because it is the stock in the tray at the counter that
   * asked; the template's page size is what a caller passes when it has no
   * opinion of its own.
   */
  render(document: BillDocument, pageSize: BillPageSize = "A5", chrome?: DocumentChrome): string {
    const body = chrome?.body;

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escape(document.bill.number)} — ${escape(document.patient.name)}</title>
<style>${pageRule(pageSize)}${STYLE}${chrome === undefined ? "" : chromeCss(chrome)}</style>
</head>
<body>
${document.watermark === null ? "" : `<div class="watermark">${escape(document.watermark)}</div>`}
${chrome === undefined ? "" : chromePageImageHtml(chrome)}
${chrome === undefined ? "" : chromeWatermarkHtml(chrome)}
${chrome === undefined ? "" : chromeFrameOpen(chrome)}
${chrome === undefined ? "" : chromeHeaderHtml(chrome)}
<main class="sheet">
  ${chrome === undefined ? head(document) : title(chrome)}
  ${identity(document, body)}
  ${facts(document, body)}
  ${lines(document)}
  ${totals(document, body)}
  ${body?.showPaymentHistory === false ? "" : payments(document.payments, body)}
  ${chrome === undefined ? foot(document) : note(body)}
</main>
${chrome === undefined ? "" : chromeFooterHtml(chrome)}
${chrome === undefined ? "" : chromeFrameClose(chrome)}
</body>
</html>`;
  }
}

/** The letterhead where one is set, the typed-out identity where it is not. */
function head(document: BillDocument): string {
  const branch = document.branch;

  if (branch.letterhead !== null) {
    // The uploaded image is the whole header: a laboratory that has
    // supplied one has already decided what its paper says at the top, and
    // printing our own name underneath would contradict it.
    return `<header class="letterhead"><img src="${escape(branch.letterhead)}" alt=""></header>`;
  }

  const contact = [branch.phone, branch.email].filter((part) => part !== null);

  return `<header class="typed">
    <h1>${escape(branch.name)}</h1>
    ${branch.address === null ? "" : `<p>${escape(branch.address)}</p>`}
    ${contact.length === 0 ? "" : `<p>${contact.map((part) => escape(part)).join(" · ")}</p>`}
  </header>`;
}

/**
 * The bill's own number, as a barcode and as text.
 *
 * Both, always. A barcode is for the scanner at the counter and the digits
 * beneath it are for the person holding the paper — a code with no readable
 * number underneath is unusable the moment a scanner is out of reach, and
 * is the standard failure of a bill printed by somebody who only tested it
 * with a scanner.
 */
function identity(document: BillDocument, body?: ChromeBody): string {
  return `<section class="identity">
    <div class="code">
      ${
        body?.showBarcode === false
          ? ""
          : `${barcodeSvg(document.bill.number)}
      <p class="code-value">Bill No. ${escape(document.bill.number)}</p>`
      }
    </div>
    <dl class="stamp">
      <div><dt>Date</dt><dd>${escape(formatDate(document.bill.raisedAt))}</dd></div>
      <div><dt>Order</dt><dd>${escape(document.order.number)}</dd></div>
    </dl>
  </section>`;
}

/** Who the bill is for, and who sent them. */
function facts(document: BillDocument, body?: ChromeBody): string {
  const patient = document.patient;
  const age = patient.ageIsEstimated ? `${patient.age} (stated)` : patient.age;

  const rows: [string, string][] = [
    ["Name", patient.name],
    ["Age / Sex", `${age} / ${patient.gender}`],
    ["Patient ID", patient.code],
  ];

  if (body?.showReferringDoctor !== false) {
    // "Self" is a real answer the visit may carry; an unreadable visit is
    // not the same thing and prints as an em dash.
    rows.push(["Referred by", document.order.referringDoctor ?? "—"]);
  }

  // Shown by default here because a bill has always shown it; the template
  // can withhold it, which `showPatientContact` is for on the other two
  // documents as well.
  if (patient.phone !== null && body?.showPatientContact !== false) {
    rows.push(["Mobile", patient.phone]);
  }

  return `<section class="facts"><dl>
    ${rows
      .map(([label, value]) => `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`)
      .join("")}
  </dl></section>`;
}

/** What was charged. */
function lines(document: BillDocument): string {
  return `<table class="lines">
    <caption>Investigations</caption>
    <thead>
      <tr>
        <th class="serial" scope="col">#</th>
        <th scope="col">Investigation</th>
        <th class="amount" scope="col">Amount</th>
      </tr>
    </thead>
    <tbody>${document.lines.map(lineRow).join("")}</tbody>
  </table>`;
}

function lineRow(line: BillLine): string {
  if (line.included) {
    // A test the package above it paid for. It is printed because the
    // patient is entitled to know what they are getting, and it carries no
    // amount because it carries no money.
    return `<tr class="included">
      <td></td>
      <td>${escape(line.label)}</td>
      <td class="amount quiet">included</td>
    </tr>`;
  }

  const classes = ["line", line.cancelled ? "cancelled" : ""].filter(Boolean).join(" ");

  return `<tr class="${classes}">
    <td class="serial">${String(line.serial)}.</td>
    <td>${escape(line.label)}${line.isPackage ? ` <span class="quiet">package</span>` : ""}${
      line.cancelled ? ` <span class="quiet">cancelled</span>` : ""
    }</td>
    <td class="amount">${escape(money(line.netAmount))}</td>
  </tr>`;
}

/**
 * The money, in the order §37 asks for, with the balance last.
 *
 * A zero discount and a zero tax are omitted rather than printed: a bill
 * is read by somebody checking one number, and four rows of nothing between
 * them and it is noise. The total, the paid and the balance always print,
 * including when they are zero — those three are the point of the document.
 */
function totals(document: BillDocument, body?: ChromeBody): string {
  const figures = document.totals;

  // Built from the bottom up: the total, then the two rows that explain it
  // pushed in front, then what was received. `unshift` twice puts the
  // subtotal above the discount, which is the order §37 reads in.
  const rows: [string, string, boolean][] = [["Total amount", money(figures.total), false]];

  if (!isZero(figures.discount)) {
    rows.unshift(["Discount", `− ${money(figures.discount)}`, false]);
    rows.unshift(["Subtotal", money(figures.subtotal), false]);
  }
  if (!isZero(figures.tax)) rows.push(["Tax", money(figures.tax), false]);

  rows.push(["Amount paid", money(figures.paid), false]);
  if (body?.showBalanceDue !== false) {
    rows.push(["Balance due", money(figures.balance), true]);
  }

  return `<table class="totals">
    <caption class="sr-only">Bill totals</caption>
    <tbody>
      ${rows
        .map(
          ([label, value, strong]) =>
            `<tr class="${strong ? "strong" : ""}"><th scope="row">${escape(label)}</th><td class="amount">${escape(value)}</td></tr>`,
        )
        .join("")}
      ${
        body?.showAmountInWords === false
          ? ""
          : `<tr class="words">
        <th scope="row">Amount paid (in words)</th>
        <td>${escape(document.totals.paidInWords)}</td>
      </tr>`
      }
    </tbody>
  </table>`;
}

/** What was received, and who took it. */
function payments(received: readonly BillPayment[], body?: ChromeBody): string {
  if (received.length === 0) return "";

  // The header and every row read the same flag, so withholding the column
  // cannot leave an orphaned heading above cells that moved left.
  const receivedBy = body?.showReceivedBy !== false;

  return `<table class="payments">
    <caption>Payments received</caption>
    <thead>
      <tr>
        <th scope="col">Date</th>
        <th scope="col">Receipt</th>
        <th scope="col">Mode</th>
        ${receivedBy ? `<th scope="col">Received by</th>` : ""}
        <th class="amount" scope="col">Amount</th>
      </tr>
    </thead>
    <tbody>
      ${received
        .map(
          (payment) => `<tr>
            <td>${escape(formatDate(payment.paidAt))}</td>
            <td>${escape(payment.number)}</td>
            <td>${escape(payment.method)}${
              payment.reference === null
                ? ""
                : ` <span class="quiet">${escape(payment.reference)}</span>`
            }</td>
            ${receivedBy ? `<td>${escape(payment.receivedBy ?? "—")}</td>` : ""}
            <td class="amount">${escape(money(payment.amount))}</td>
          </tr>`,
        )
        .join("")}
    </tbody>
  </table>`;
}

/**
 * The footer.
 *
 * It says what the document is and what it is not. A bill is not a report,
 * and a patient who has paid has not thereby been given a result — saying
 * so on the paper is cheaper than the phone call that follows when it is
 * left unsaid.
 */
function foot(document: BillDocument): string {
  return `<footer class="foot">
    ${document.branch.footer === null ? "" : `<p>${escape(document.branch.footer)}</p>`}
    <p>Results are issued separately as a laboratory report.</p>
    <p class="quiet">Generated ${escape(formatDateTime(document.generatedAt))}</p>
  </footer>`;
}

/**
 * The bill number as Code 128-B, inline.
 *
 * Rendered as one rectangle per bar so the PDF engine can snap each to the
 * device pixel grid independently — which is what stops the thin bars
 * vanishing at low print resolution. The geometry is in millimetres against
 * A5, so a scanner sees the same code whatever the viewer's zoom.
 *
 * A number subset B cannot encode prints as nothing rather than as a wrong
 * barcode: the digits beneath it are always there, and a bill that scans as
 * somebody else's is worse than one that does not scan.
 */
function barcodeSvg(value: string): string {
  let bars: { offset: number; width: number }[];
  let modules: number;

  try {
    bars = code128bBars(value);
    modules = code128bModuleCount(value);
  } catch {
    return "";
  }

  const HEIGHT = 10;

  return `<svg class="barcode" viewBox="0 0 ${String(modules)} ${String(HEIGHT)}" preserveAspectRatio="none" role="img" aria-label="Bill number ${escape(value)}">
    <rect width="${String(modules)}" height="${String(HEIGHT)}" fill="#ffffff"></rect>
    ${bars
      .map(
        (bar) =>
          `<rect x="${String(bar.offset)}" y="0" width="${String(bar.width)}" height="${String(HEIGHT)}" fill="#000000"></rect>`,
      )
      .join("")}
  </svg>`;
}

/** `19/12/2026`. A fixed format, never locale-dependent on a financial record. */
function formatDate(value: Date): string {
  const day = String(value.getDate()).padStart(2, "0");
  const month = String(value.getMonth() + 1).padStart(2, "0");
  return `${day}/${month}/${String(value.getFullYear())}`;
}

function formatDateTime(value: Date): string {
  const hours = String(value.getHours()).padStart(2, "0");
  const minutes = String(value.getMinutes()).padStart(2, "0");
  return `${formatDate(value)} ${hours}:${minutes}`;
}

/**
 * `"84200.00"` → `"₹84,200.00"`, with Indian digit grouping.
 *
 * ## Why this exists here at all
 *
 * §T.7 note 1 says the preview and the paper are one document. They were
 * not: the browser hands every amount to `Intl` through `lib/money.ts` and
 * this file was printing the bare decimal string, so the same bill read
 * `₹700.00` on screen and `700.00` on paper. Two renderings that disagree
 * about how money looks are two documents, whatever the model says.
 *
 * So it is the **same formatter with the same options** as
 * `formatMoney` — `en-IN`, INR, two places — and both are handed the
 * decimal **string** rather than a `Number`. `Intl` formats string input
 * exactly, so even this last step never puts an amount through a double
 * (docs/DATABASE.md §2).
 *
 * This is formatting, not arithmetic. Nothing here adds anything.
 */
const CURRENCY = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function money(value: string): string {
  if (value === "") return "—";
  // Intl accepts a string here and formats its digits exactly.
  return CURRENCY.format(value as unknown as number);
}

/**
 * Whether a decimal string is zero.
 *
 * String work on the digits, not a parse: `"0.00"`, `"0"` and `"0.000"` are
 * all zero and none of them becomes a `number` on the way to that answer.
 */
function isZero(amount: string): boolean {
  return /^-?0*(\.0*)?$/.test(amount);
}

/**
 * Escape every interpolation.
 *
 * A local copy rather than an import from `ReportHtmlService`: billing does
 * not depend on the reports module, and a five-line escaper is not worth
 * creating that dependency for. It is identical by construction — the five
 * characters HTML gives meaning to — and `bill-document.spec.ts` asserts it
 * behaves the same as the report's.
 */
export function escape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * The sheet.
 *
 * Sized in millimetres against A5 for the reason the report is sized
 * against A4: a document laid out in pixels is laid out against an assumed
 * screen, and this one is going on paper. The type is small and the rules
 * are hairlines — a bill is a dense financial document, not a page anybody
 * reads at arm's length.
 */
/**
 * The sheet size, as its own rule ahead of the stylesheet.
 *
 * Separate from `STYLE` so the one thing a caller controls is one line,
 * rather than a stylesheet assembled by string substitution — the second
 * shape is how a layout acquires a parameter nobody intended.
 *
 * The margin grows with the stock: 8mm is right on A5 and looks like a
 * mistake on A4, where the same text block would sit in the top-left
 * corner of a much larger page.
 */
function pageRule(pageSize: BillPageSize): string {
  return pageSize === "A4"
    ? `@page { size: A4 portrait; margin: 14mm; }`
    : `@page { size: A5 portrait; margin: 8mm; }`;
}

const STYLE = `
  .doc-title {
    margin: 0 0 2.5mm;
    font-size: 11pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.14em;
    text-align: center;
    color: var(--doc-primary, #16181d);
  }
  .foot .disclaimer { font-style: italic; }

  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
    font-size: 8.5pt;
    line-height: 1.35;
    color: #111111;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet { position: relative; }
  .sr-only {
    position: absolute; width: 1px; height: 1px;
    overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap;
  }
  .quiet { color: #666666; font-size: 7.5pt; }
  .amount { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }

  .watermark {
    position: fixed;
    top: 45%; left: 50%;
    transform: translate(-50%, -50%) rotate(-28deg);
    font-size: 48pt; font-weight: 700; letter-spacing: 0.1em;
    color: rgba(190, 30, 45, 0.14);
    z-index: 0; pointer-events: none;
  }

  .letterhead img { display: block; width: 100%; height: auto; }
  .typed { text-align: center; padding-bottom: 2mm; }
  .typed h1 { margin: 0 0 1mm; font-size: 13pt; letter-spacing: 0.01em; }
  .typed p { margin: 0; font-size: 7.5pt; color: #444444; }

  .identity {
    display: flex; align-items: flex-end; justify-content: space-between;
    gap: 4mm; margin-top: 3mm; padding-top: 2mm;
    border-top: 0.4pt solid #111111;
  }
  .barcode { display: block; width: 46mm; height: 10mm; }
  .code-value { margin: 0.5mm 0 0; font-size: 7.5pt; letter-spacing: 0.04em; }
  .stamp { margin: 0; text-align: right; }
  .stamp div { display: flex; gap: 2mm; justify-content: flex-end; }
  .stamp dt { color: #666666; }
  .stamp dd { margin: 0; font-weight: 600; }

  .facts { margin-top: 3mm; }
  .facts dl {
    display: grid; grid-template-columns: 1fr 1fr;
    gap: 0.8mm 4mm; margin: 0;
  }
  .facts div { display: flex; gap: 1.5mm; }
  .facts dt { color: #666666; min-width: 18mm; }
  .facts dd { margin: 0; font-weight: 600; }

  table { width: 100%; border-collapse: collapse; margin-top: 3.5mm; }
  caption {
    text-align: left; font-size: 7pt; font-weight: 700;
    letter-spacing: 0.08em; text-transform: uppercase;
    color: #666666; padding-bottom: 1mm;
  }
  thead th {
    text-align: left; font-size: 7pt; font-weight: 700;
    letter-spacing: 0.04em; text-transform: uppercase; color: #444444;
    border-bottom: 0.4pt solid #111111; padding: 1mm 1.5mm;
  }
  tbody td { padding: 1mm 1.5mm; border-bottom: 0.2pt solid #dddddd; }
  /* A table must never split a row across the page break. */
  tr { page-break-inside: avoid; }
  .serial { width: 8mm; color: #666666; }
  .included td { padding-top: 0.3mm; padding-bottom: 0.3mm; border-bottom: none; }
  .included td:nth-child(2) { padding-left: 5mm; color: #555555; font-size: 7.5pt; }
  .cancelled td:nth-child(2) { text-decoration: line-through; color: #777777; }

  .totals { margin-top: 2mm; }
  .totals th[scope="row"] {
    text-align: left; font-weight: 400; color: #444444;
    padding: 0.8mm 1.5mm; border-bottom: none;
  }
  .totals td { border-bottom: none; padding: 0.8mm 1.5mm; }
  .totals .strong th, .totals .strong td {
    font-weight: 700; font-size: 10pt;
    border-top: 0.4pt solid #111111; padding-top: 1.4mm;
  }
  .totals .words th { vertical-align: top; }
  .totals .words td { font-style: italic; color: #333333; }

  .foot { margin-top: 5mm; padding-top: 2mm; border-top: 0.2pt solid #cccccc; }
  .foot p { margin: 0 0 0.6mm; font-size: 7pt; color: #444444; }
`;

/**
 * The bill's heading, when a template supplies the head above it.
 *
 * Without chrome the typeset laboratory name *is* the heading, which is
 * what `head` prints. With chrome the head is the template's, so the sheet
 * needs a word saying what this piece of paper is.
 */
function title(chrome: DocumentChrome): string {
  return `<h1 class="doc-title">${escape(chrome.title ?? "Bill")}</h1>`;
}

/** Payment terms and a disclaimer, where the laboratory wrote them. */
function note(body: ChromeBody | undefined): string {
  if (body === undefined) return "";

  const parts: string[] = [];
  if (body.note !== null) parts.push(`<p>${escape(body.note)}</p>`);
  if (body.disclaimer !== null) {
    parts.push(`<p class="disclaimer">${escape(body.disclaimer)}</p>`);
  }

  return parts.length === 0 ? "" : `<section class="foot">${parts.join("")}</section>`;
}
