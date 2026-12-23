import { Injectable } from "@nestjs/common";

import {
  chromeCss,
  chromeFooterHtml,
  chromeFrameClose,
  chromeFrameOpen,
  chromeHeaderHtml,
  chromePageImageHtml,
  chromeWatermarkHtml,
  escapeHtml,
} from "../../documents/document-chrome.html.js";
import type { DocumentChrome } from "../../documents/document-chrome.js";
import { code128bBars, code128bModuleCount } from "./code128.js";
import type { ReceiptDocument } from "./receipt-document.js";

/**
 * The payment receipt, as HTML
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD.6).
 *
 * ## Why a third renderer rather than a mode on the bill's
 *
 * A bill answers "what is owed and for what"; a receipt answers "what was
 * received, by whom, and what is left". The second is a short, dense
 * acknowledgement a patient folds into a wallet, and laying it out as a
 * bill with the charges hidden produces a page that is mostly empty and
 * still manages to bury the one figure it exists to state.
 *
 * ## The chrome is not this file's
 *
 * The head, the foot, the page size, the margins, the palette and the
 * typeface all come from `DocumentChrome`, which three documents share.
 * What is here is the **body** — the one arrangement that is a receipt and
 * not anything else.
 *
 * ## Every value is escaped
 *
 * A reference number and a patient's name both reach this as text somebody
 * typed, and the output goes to a real browser.
 */
@Injectable()
export class ReceiptHtmlService {
  render(document: ReceiptDocument, chrome: DocumentChrome): string {
    const title = chrome.title ?? "Payment receipt";

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(document.payment.number)} — ${escapeHtml(document.patient.name)}</title>
<style>${chromeCss(chrome)}${STYLE}</style>
</head>
<body>
${document.watermark === null ? "" : `<div class="watermark">${escapeHtml(document.watermark)}</div>`}
${chromePageImageHtml(chrome)}
${chromeWatermarkHtml(chrome)}
${chromeFrameOpen(chrome)}
${chromeHeaderHtml(chrome)}
<main class="sheet">
  <h1 class="title">${escapeHtml(title)}</h1>
  ${identity(document, chrome)}
  ${parties(document, chrome)}
  ${amount(document, chrome)}
  ${ledger(document, chrome)}
  ${note(chrome)}
</main>
${chromeFooterHtml(chrome)}
${chromeFrameClose(chrome)}
</body>
</html>`;
  }
}

/** The receipt's own number, as a barcode and as text. */
function identity(document: ReceiptDocument, chrome: DocumentChrome): string {
  const stamp = `<dl class="stamp">
    <div><dt>Receipt no.</dt><dd>${escapeHtml(document.payment.number)}</dd></div>
    <div><dt>Date</dt><dd>${escapeHtml(formatDateTime(document.payment.paidAt))}</dd></div>
    <div><dt>Against bill</dt><dd>${escapeHtml(document.invoice.number)}</dd></div>
  </dl>`;

  if (!chrome.body.showBarcode) return `<section class="identity">${stamp}</section>`;

  // Both, always: a barcode is for the scanner at the counter and the
  // digits beneath it are for the person holding the paper.
  return `<section class="identity">
    <div class="code">
      ${barcodeSvg(document.payment.number)}
      <p class="code-value">${escapeHtml(document.payment.number)}</p>
    </div>
    ${stamp}
  </section>`;
}

/** Who paid, and what the money was for. */
function parties(document: ReceiptDocument, chrome: DocumentChrome): string {
  const { patient, order } = document;
  const age = patient.ageIsEstimated ? `${patient.age} (stated)` : patient.age;

  const rows: [string, string][] = [
    ["Received from", patient.name],
    ["Patient ID", patient.code],
    ["Age / Sex", `${age} / ${titleCase(patient.gender)}`],
    ["Registration", order.number],
  ];

  if (chrome.body.showPatientContact && patient.phone !== null) {
    rows.push(["Phone", patient.phone]);
  }

  if (chrome.body.showReferringDoctor) {
    rows.push(["Referred by", order.referringDoctor ?? "Self"]);
  }

  return `<section class="parties"><dl>${rows
    .map(
      ([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`,
    )
    .join("")}</dl></section>`;
}

/**
 * The figure the document exists to state.
 *
 * Set large and boxed, because a receipt is read for exactly one number and
 * everything else on it is context. The words beneath are the server's
 * transcription of the same digits (§T.7 note 3) — composed where the
 * figure is, so the sentence and the number it spells cannot drift.
 */
function amount(document: ReceiptDocument, chrome: DocumentChrome): string {
  const { payment } = document;

  const details: [string, string][] = [["Mode", payment.method]];
  if (payment.reference !== null) details.push(["Reference", payment.reference]);
  if (chrome.body.showReceivedBy && payment.receivedBy !== null) {
    details.push(["Received by", payment.receivedBy]);
  }

  return `<section class="amount">
    <div class="figure">
      <p class="figure-label">Amount received</p>
      <p class="figure-value">${escapeHtml(money(payment.amount))}</p>
      ${
        chrome.body.showAmountInWords
          ? `<p class="figure-words">${escapeHtml(document.amountInWords)}</p>`
          : ""
      }
    </div>
    <dl class="details">${details
      .map(
        ([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`,
      )
      .join("")}</dl>
  </section>`;
}

/**
 * Where this payment leaves the bill.
 *
 * `previouslyPaid` and `balanceAfter` are the figures as they stood **at
 * this payment**, not as they stand now. A receipt that showed today's
 * balance would tell a patient who paid in two instalments that their
 * first receipt had been wrong.
 */
function ledger(document: ReceiptDocument, chrome: DocumentChrome): string {
  if (!chrome.body.showBalanceDue) return "";

  const { invoice } = document;

  const rows: [string, string, boolean][] = [
    ["Bill total", money(invoice.total), false],
    ["Paid earlier", money(invoice.previouslyPaid), false],
    ["This payment", money(document.payment.amount), false],
    ["Balance due", money(invoice.balanceAfter), true],
  ];

  return `<section class="ledger"><table>
    <tbody>${rows
      .map(
        ([label, value, strong]) =>
          `<tr${strong ? ' class="strong"' : ""}><th scope="row">${escapeHtml(label)}</th>` +
          `<td class="num">${escapeHtml(value)}</td></tr>`,
      )
      .join("")}</tbody>
  </table></section>`;
}

/** Terms, thanks or a standing note, where the laboratory wrote one. */
function note(chrome: DocumentChrome): string {
  const parts: string[] = [];

  if (chrome.body.note !== null) {
    parts.push(`<p>${escapeHtml(chrome.body.note)}</p>`);
  }
  if (chrome.body.disclaimer !== null) {
    parts.push(`<p class="disclaimer">${escapeHtml(chrome.body.disclaimer)}</p>`);
  }

  return parts.length === 0 ? "" : `<section class="note">${parts.join("")}</section>`;
}

// ---------------------------------------------------------------- helpers

/**
 * The barcode, imported rather than retyped.
 *
 * `code128.ts` is already a verbatim mirror of the browser's
 * `lib/barcode.ts` under test; a third transcription would scan as a
 * different number while looking correct (`AGENTS.md`).
 */
function barcodeSvg(value: string): string {
  const bars = code128bBars(value);
  const modules = code128bModuleCount(value);

  return `<svg class="barcode" viewBox="0 0 ${String(modules)} 24" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(value)}">
    ${bars
      .map(
        (bar) =>
          `<rect x="${String(bar.offset)}" y="0" width="${String(bar.width)}" height="24" fill="#000" />`,
      )
      .join("")}
  </svg>`;
}

/**
 * Money, formatted exactly as the browser formats it.
 *
 * The same `Intl` options over the same decimal string — `₹1,23,45,678.00`.
 * Two renderings that disagree about how money looks are two documents
 * (§T.7 note 2), and that was wrong once already.
 */
const CURRENCY = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function money(value: string): string {
  // `Intl` formats the decimal string exactly; nothing here adds anything
  // up (docs/DATABASE.md §2).
  return CURRENCY.format(Number(value));
}

function formatDateTime(value: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(value);
}

function titleCase(value: string): string {
  return value.charAt(0) + value.slice(1).toLowerCase();
}

/**
 * The receipt's own body, sized in millimetres.
 *
 * Nothing here sets a page size, a margin, a colour or a typeface: that is
 * `chromeCss`'s, and a second definition of any of them would be a second
 * document.
 */
const STYLE = `
  * { box-sizing: border-box; }
  body { margin: 0; font-size: 9pt; line-height: 1.45; }
  .watermark {
    position: fixed;
    top: 42%;
    left: 0;
    right: 0;
    text-align: center;
    font-size: 40pt;
    font-weight: 700;
    letter-spacing: 0.1em;
    color: rgba(22, 24, 29, 0.09);
    transform: rotate(-22deg);
    z-index: 0;
  }
  .sheet { position: relative; z-index: 1; }
  .title {
    margin: 0 0 3mm;
    font-size: 11pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.14em;
    text-align: center;
    color: var(--doc-primary);
  }
  .identity { display: flex; justify-content: space-between; align-items: flex-start; gap: 6mm; }
  .barcode { width: 38mm; height: 8mm; display: block; }
  .code-value {
    margin: 0.5mm 0 0;
    width: 38mm;
    text-align: center;
    font-size: 7pt;
    letter-spacing: 0.08em;
    color: var(--doc-secondary);
  }
  dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 0.6mm 4mm; }
  dl div { display: contents; }
  dt { margin: 0; font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.05em; color: var(--doc-secondary); }
  dd { margin: 0; font-weight: 600; }
  .stamp { text-align: right; }
  .stamp dd { white-space: nowrap; font-variant-numeric: tabular-nums; }
  .parties { margin-top: 4mm; padding-top: 2.5mm; border-top: 0.2mm solid var(--doc-rule); }
  .amount {
    margin-top: 4mm;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6mm;
    padding: 3mm 4mm;
    border: 0.4mm solid var(--doc-primary);
    border-radius: 1.5mm;
  }
  .figure-label { margin: 0; font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.06em; color: var(--doc-secondary); }
  .figure-value { margin: 0.5mm 0 0; font-size: 18pt; font-weight: 700; color: var(--doc-primary); font-variant-numeric: tabular-nums; }
  .figure-words { margin: 0.8mm 0 0; font-size: 8pt; font-style: italic; color: var(--doc-secondary); max-width: 80mm; }
  .details { grid-template-columns: auto auto; text-align: right; }
  .ledger { margin-top: 4mm; }
  .ledger table { width: 100%; border-collapse: collapse; }
  .ledger th { text-align: left; font-weight: 400; color: var(--doc-secondary); padding: 1mm 0; }
  .ledger td { text-align: right; font-variant-numeric: tabular-nums; padding: 1mm 0; }
  .ledger tr + tr th, .ledger tr + tr td { border-top: 0.15mm solid var(--doc-rule); }
  .ledger .strong th, .ledger .strong td {
    font-weight: 700;
    color: var(--doc-primary);
    border-top: 0.3mm solid var(--doc-primary);
  }
  .note { margin-top: 4mm; font-size: 8pt; color: var(--doc-secondary); }
  .note p { margin: 0 0 1.5mm; }
  .note .disclaimer { font-style: italic; font-size: 7.5pt; }
`;
