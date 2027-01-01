import { Injectable } from "@nestjs/common";

import { code128bBars, code128bModuleCount } from "../billing/document/code128.js";
import { documentStamp } from "../common/document-time.js";
import {
  chromeCss,
  chromeFooterHtml,
  chromeFrameClose,
  chromeFrameOpen,
  chromeHeaderHtml,
  chromePageImageHtml,
  chromeWatermarkHtml,
} from "../documents/document-chrome.html.js";
import type { ChromeBody, DocumentChrome } from "../documents/document-chrome.js";
import { TEXT_BLOCK_MAX_PX, TEXT_SIZE_PX } from "../documents/document-types.js";

import type { ResultFlag } from "../database/entities/status.js";
import type {
  CultureBlock,
  NarrativeBlock,
  QuantitativeRow,
  ReportDocument,
  ReportSection,
  ReportSignatoryBlock,
} from "./report-document.js";

/** What a flag prints as. Never a colour alone (docs/DESIGN.md §6). */
const FLAG_LABEL: Record<ResultFlag, string> = {
  NORMAL: "",
  LOW: "Low",
  HIGH: "High",
  CRITICAL_LOW: "Critically low",
  CRITICAL_HIGH: "Critically high",
};

const CULTURE_LABEL: Record<string, string> = {
  NO_GROWTH: "No growth",
  GROWTH: "Growth",
  MIXED_GROWTH: "Mixed growth",
};

const SUSCEPTIBILITY_LETTER: Record<string, string> = {
  SUSCEPTIBLE: "S",
  INTERMEDIATE: "I",
  RESISTANT: "R",
};

const SUSCEPTIBILITY_LABEL: Record<string, string> = {
  SUSCEPTIBLE: "Susceptible",
  INTERMEDIATE: "Intermediate",
  RESISTANT: "Resistant",
};

/**
 * The report, as HTML (docs/PHASES.md Phase 12.1, docs/DESIGN.md §82).
 *
 * ## Why HTML at all
 *
 * The phase asks for three layouts and says to "render HTML to PDF rather
 * than composing a document by hand". A quantitative table, a
 * susceptibility grid and a page of prose are three shapes a layout engine
 * already knows how to do — column widths, page breaks, a header that
 * repeats — and hand-positioning boxes to get them is how a report comes to
 * split a table across a page boundary in the middle of a row.
 *
 * ## A separate document layout
 *
 * §82 is explicit that a report is not the application UI: formal,
 * print-friendly, structured, clinical — while still the same brand. So
 * this does not import the web app's tokens. It is a self-contained
 * document with its own type scale, sized in millimetres against A4, and it
 * is the one place in this system where large typography is allowed (§9).
 *
 * ## Everything is inline, and nothing is fetched
 *
 * One `<style>` block, images as data URIs, no scripts and no network. The
 * browser that renders this has no session and could not authenticate for a
 * letterhead even if asked — and a PDF that depended on a URL still
 * resolving would stop reproducing the day that URL moved.
 *
 * ## Every value is escaped
 *
 * A patient's name, a pathologist's impression and an organism's note all
 * reach this as text somebody typed. `escape` is applied at every
 * interpolation without exception: the output is fed to a browser, and a
 * report is not a place to discover that a free-text field was a template.
 */
@Injectable()
export class ReportHtmlService {
  /**
   * The report, as a complete self-contained document.
   *
   * `chrome` is the laboratory's template, resolved
   * (docs/UI_IMPLEMENTATION_PLAN.md §AD). It is **optional**, and when it
   * is absent this renders exactly what it rendered before templates
   * existed — which is what lets Phase 12's suites keep asserting the
   * document they were written against.
   *
   * When it is present the chrome owns the page: its stylesheet is emitted
   * **after** this document's own, so the page size, margins, palette,
   * typeface, head and foot override the built-in ones rather than fighting
   * them. The body below is still this file's.
   */
  render(document: ReportDocument, chrome?: DocumentChrome): string {
    const body = chrome?.body;

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escape(document.patient.name)} — ${escape(document.order.number)}</title>
<style>${STYLES}${chrome === undefined ? "" : chromeCss(chrome)}${textSizeCss(chrome)}</style>
</head>
<body>
${document.watermark === null ? "" : `<div class="watermark">${escape(document.watermark)}</div>`}
${chrome === undefined ? "" : chromePageImageHtml(chrome)}
${chrome === undefined ? "" : chromeWatermarkHtml(chrome)}
${chrome === undefined ? "" : chromeFrameOpen(chrome)}
${chrome === undefined ? this.letterhead(document) : chromeHeaderHtml(chrome)}
${this.patientBlock(document, body)}
${this.interim(document.awaiting)}
<main>
${
  document.sections.length === 0
    ? `<p class="empty">No results have been reported against this order yet.</p>`
    : this.sections(document.sections, body)
}
</main>
${document.sections.length === 0 ? "" : `<p class="end">~ End of report ~</p>`}
${body?.showSignatures === false ? "" : this.signatures(document.signatories, body)}
${
  chrome === undefined
    ? document.branch.footer === null
      ? ""
      : `<footer class="note">${paragraphs(document.branch.footer)}</footer>`
    : chromeFooterHtml(chrome)
}
${chrome === undefined ? "" : chromeFrameClose(chrome)}
</body>
</html>`;
  }

  /**
   * The head of the document.
   *
   * An uploaded letterhead replaces the typeset block entirely — a
   * laboratory that has supplied its own artwork has said what its head
   * should look like — but the address and accreditation still print
   * beneath it, because those are facts a report is expected to carry
   * whatever the branding does.
   */
  private letterhead(document: ReportDocument): string {
    const { branch } = document;

    return `<header class="letterhead">
  ${
    branch.letterhead === null
      ? `<h1>${escape(branch.name)}</h1>`
      : `<img class="mark" src="${escape(branch.letterhead)}" alt="${escape(branch.name)}" />`
  }
  <div class="identity">
    ${branch.address === null ? "" : `<p>${paragraphs(branch.address)}</p>`}
    <p>${[branch.phone, branch.email]
      .filter((part): part is string => Boolean(part))
      .map(escape)
      .join(" · ")}</p>
    ${
      branch.accreditationNumber === null
        ? ""
        : `<p class="accreditation">Accreditation ${escape(branch.accreditationNumber)}</p>`
    }
  </div>
</header>`;
  }

  /**
   * Who this is about, what was ordered, and when the work happened.
   *
   * Three columns, because a report is scanned rather than read: the
   * patient on the left, the four stamps in the middle, and the order with
   * its barcode at the right edge, where a stack of paper is thumbed. The
   * barcode is two rows tall, so Order and Report sit level with the last two
   * rows beside them.
   */
  private patientBlock(document: ReportDocument, body?: ChromeBody): string {
    const { patient, order, timeline } = document;

    return `<section class="parties">
  <dl>
    ${field("Patient", patient.name)}
    ${field("Patient ID", patient.code)}
    ${field("Age / Sex", `${patient.age} · ${titleCase(patient.gender)}`)}
    ${body?.showReferringDoctor === false ? "" : field("Referred by", order.referringDoctor ?? "Self")}
  </dl>
  <div class="stamps">
    ${
      body?.showTimeline === false
        ? ""
        : `<dl>
      ${field("Registered", documentStamp(timeline.registeredAt))}
      ${field("Collected", timeline.collectedAt === null ? "—" : documentStamp(timeline.collectedAt))}
      ${field("Received", timeline.receivedAt === null ? "—" : documentStamp(timeline.receivedAt))}
      ${field("Reported", timeline.reportedAt === null ? "—" : documentStamp(timeline.reportedAt))}
    </dl>`
    }
  </div>
  <div class="ordered">
  ${body?.showBarcode === false ? "" : barcodeSvg(order.number)}
  <dl>
    ${field("Order", order.number)}
    ${order.priority === "ROUTINE" ? "" : field("Priority", titleCase(order.priority))}
    ${
      // The number the patient quotes. The version prints only on a
      // corrected report: both copies carry one number, and this is what
      // tells them apart. A preview has neither (Phase 12.1).
      document.report === null
        ? ""
        : `<div class="issue">${field("Report", document.report.number)}${document.report.version > 1 ? field("Version", String(document.report.version)) : ""}</div>`
    }
  </dl>
  </div>
</section>`;
  }

  /** Said before the results, so nobody reads a partial report as the whole. */
  private interim(awaiting: readonly string[]): string {
    if (awaiting.length === 0) return "";
    return `<p class="interim"><strong>Interim report.</strong> Result awaited for: ${escape(awaiting.join(", "))}.</p>`;
  }

  /**
   * The tests, under the department that ran them.
   *
   * A heading per department rather than per test, printed once and only
   * when the department changes — which is how a laboratory report is read:
   * a clinician looks for HAEMATOLOGY and finds everything haematology said
   * in one block. Sections arrive sorted by test name, so this sorts by
   * department first and keeps that order within each.
   *
   * A test with no department is printed last, under no heading. Inventing
   * one ("General") would put a word on a document the laboratory never
   * configured.
   */
  private sections(sections: readonly ReportSection[], body?: ChromeBody): string {
    const ordered = [...sections].sort(
      (left, right) =>
        (left.departmentName ?? "\uffff").localeCompare(right.departmentName ?? "\uffff") ||
        left.testName.localeCompare(right.testName),
    );

    let printed: string | null = null;
    const parts: string[] = [];

    for (const section of ordered) {
      if (section.departmentName !== null && section.departmentName !== printed) {
        parts.push(`<h2 class="department">${escape(section.departmentName)}</h2>`);
      }
      printed = section.departmentName;
      parts.push(this.section(section, body));
    }

    return parts.join("\n");
  }

  /** One ordered test, in whichever of the three layouts it reports in. */
  private section(section: ReportSection, body?: ChromeBody): string {
    const specimen =
      section.specimen === null || body?.showSpecimen === false
        ? ""
        : `<p class="specimen">Specimen ${escape(section.specimen.barcode ?? "—")}${
            section.specimen.collectedAt === null
              ? ""
              : ` · collected ${escape(documentStamp(section.specimen.collectedAt))}`
          }</p>`;

    const findings =
      section.kind === "QUANTITATIVE"
        ? this.quantitative(section.rows, body)
        : section.kind === "MICROBIOLOGY"
          ? this.microbiology(section.culture)
          : this.narrative(section.narrative);

    return `<section class="test">
  <div class="test-head">
    <h3>${escape(section.testName)}</h3>
    ${
      // Three states, and the wrong word on any of them misleads. Pending
      // is not "unverified": nothing has been said yet, so there is
      // nothing to verify, and a clinician reading "not yet verified"
      // over an empty table would think a value was being withheld.
      section.pending
        ? `<span class="awaiting">Awaiting result</span>`
        : section.verified
          ? ""
          : `<span class="unverified">Not yet verified</span>`
    }
  </div>
  ${
    section.method === null || body?.showMethod === false
      ? ""
      : `<p class="method">Method: ${escape(section.method)}</p>`
  }
  ${specimen}
  ${findings}
  ${this.attribution(section)}
</section>`;
  }

  /**
   * Who signed this section off, and when
   * (docs/PHASES.md Phase 12.2).
   *
   * Under the findings rather than at the foot of the page, because two
   * tests on one order are routinely verified by different people and a
   * single line at the bottom would attribute both to one of them.
   */
  private attribution(section: ReportSection): string {
    if (section.verifiedBy === null) return "";

    const credentials = [section.verifiedBy.designation, section.verifiedBy.registrationNumber]
      .filter((part): part is string => Boolean(part))
      .map(escape)
      .join(", ");

    return `<p class="attribution">Verified by ${escape(section.verifiedBy.name)}${
      credentials === "" ? "" : ` (${credentials})`
    }${section.verifiedAt === null ? "" : ` on ${escape(documentStamp(section.verifiedAt))}`}</p>`;
  }

  /**
   * The quantitative table — docs/DESIGN.md §33's four columns.
   *
   * Parameter, result, unit, reference range, with the flag beside the
   * value it qualifies. An abnormal value is bold *and* labelled: colour
   * cannot be relied on in a document that will be photocopied.
   */
  private quantitative(rows: readonly QuantitativeRow[], body?: ChromeBody): string {
    // Three columns a template may withhold. The header and every row read
    // the same three flags, so a hidden column cannot leave an orphaned
    // heading above values that moved left.
    const units = body?.showUnits !== false;
    const ranges = body?.showReferenceRanges !== false;
    const flags = body?.showAbnormalFlags !== false;

    return `<table class="values">
  <thead>
    <tr><th>Test</th><th class="num">Value</th>${units ? "<th>Unit</th>" : ""}${
      ranges ? "<th>Reference</th>" : ""
    }</tr>
  </thead>
  <tbody>
    ${rows
      .map((row) => {
        const abnormal = flags && row.flag !== null && row.flag !== "NORMAL";
        const label = !flags || row.flag === null ? "" : FLAG_LABEL[row.flag];

        return `<tr>
      <td>${escape(row.parameter)}</td>
      <td class="num${abnormal ? " abnormal" : ""}">${escape(trimDecimal(row.value))}${
        label === "" ? "" : ` <span class="flag">${escape(label)}</span>`
      }</td>
      ${units ? `<td>${escape(row.unit ?? "—")}</td>` : ""}
      ${ranges ? `<td>${escape(row.referenceRange ?? "—")}</td>` : ""}
    </tr>`;
      })
      .join("\n")}
  </tbody>
</table>`;
  }

  /**
   * The susceptibility grid.
   *
   * One block per isolate, each with its own panel — rather than one wide
   * table with an isolate per column, which is unreadable the moment a
   * culture grows two organisms tested against different drugs. The grid is
   * sparse by design: a drug that was not tested has no row, because "not
   * tested" and "resistant" are different statements (Phase 11.3).
   */
  private microbiology(culture: CultureBlock): string {
    const header = `<table class="values">
  <tbody>
    <tr><td>Culture</td><td class="num">${escape(
      culture.result === null ? "Not reported" : (CULTURE_LABEL[culture.result] ?? culture.result),
    )}</td></tr>
    ${culture.colonyCount === null ? "" : `<tr><td>Colony count</td><td class="num">${escape(culture.colonyCount)}</td></tr>`}
  </tbody>
</table>`;

    const isolates = culture.isolates
      .map(
        (isolate) => `<div class="isolate">
  <h4><em>${escape(isolate.organism)}</em>${
    isolate.colonyCount === null ? "" : ` — ${escape(isolate.colonyCount)}`
  }</h4>
  ${
    isolate.susceptibilities.length === 0
      ? `<p class="empty">No antibiotics were tested against this isolate.</p>`
      : `<table class="values grid">
    <thead><tr><th>Antibiotic</th><th>Sensitivity</th><th>MIC</th></tr></thead>
    <tbody>
      ${isolate.susceptibilities
        .map(
          (cell) => `<tr>
        <td>${escape(cell.antibiotic)}</td>
        <td><strong>${escape(SUSCEPTIBILITY_LETTER[cell.interpretation] ?? "")}</strong> — ${escape(
          SUSCEPTIBILITY_LABEL[cell.interpretation] ?? cell.interpretation,
        )}</td>
        <td class="num">${escape(cell.mic ?? "—")}</td>
      </tr>`,
        )
        .join("\n")}
    </tbody>
  </table>`
  }
  ${isolate.note === null ? "" : `<p class="note">${paragraphs(isolate.note)}</p>`}
</div>`,
      )
      .join("\n");

    return `${header}
${isolates}
${culture.note === null ? "" : `<p class="note">${paragraphs(culture.note)}</p>`}`;
  }

  /**
   * The narrative layout — four headed blocks of prose.
   *
   * `paragraphs` is the whole rendering contract: the text was stored as
   * plain text with explicit paragraph breaks (Phase 11.4), and the breaks
   * somebody typed are the breaks the report prints. A section that was
   * never written is left out rather than printed with an em dash, because
   * a histopathology report with an empty "Gross description" heading reads
   * as an omission rather than as a report that did not need one.
   */
  private narrative(narrative: NarrativeBlock): string {
    const blocks: [string, string | null][] = [
      ["Gross description", narrative.grossDescription],
      ["Microscopy", narrative.microscopy],
      ["Impression", narrative.impression],
      ["Note", narrative.note],
    ];

    return blocks
      .filter(([, text]) => text !== null && text.trim() !== "")
      .map(
        ([heading, text]) =>
          `<div class="prose"><h4>${escape(heading)}</h4>${paragraphs(text ?? "")}</div>`,
      )
      .join("\n");
  }

  /**
   * The signature block.
   *
   * `break-inside: avoid` in the stylesheet, so a signature never lands on a
   * page of its own with nothing above it — a signed page with no findings
   * is the one page of a report that must not exist.
   */
  private signatures(signatories: readonly ReportSignatoryBlock[], body?: ChromeBody): string {
    if (signatories.length === 0) return "";

    // The template reserves the band; the signatures fill it. A fixed
    // minimum height is what stops a one-signatory report putting a name
    // immediately under the last result row, where it reads as a comment
    // on that row rather than as an authorisation of the page.
    const reserved =
      body === undefined ? "" : ` style="min-height:${body.signatureHeightMm.toFixed(1)}mm"`;

    return `<section class="signatures"${reserved}>
  ${signatories
    .map(
      (signatory) => `<div class="signature">
    ${
      signatory.signature === null
        ? `<div class="rule"></div>`
        : `<img src="${escape(signatory.signature)}" alt="" />`
    }
    <p class="name">${escape(signatory.name)}</p>
    ${signatory.designation === null ? "" : `<p>${escape(signatory.designation)}</p>`}
    ${
      signatory.registrationNumber === null
        ? ""
        : `<p>Reg. ${escape(signatory.registrationNumber)}</p>`
    }
  </div>`,
    )
    .join("\n")}
</section>`;
  }
}

/**
 * What `text` multiplies by. A template from before there was a choice has none.
 * The patient's block stops growing where its columns would meet.
 */
function textSizeCss(chrome?: DocumentChrome): string {
  if (chrome === undefined) return "";
  const size = chrome.body.textSizePx ?? TEXT_SIZE_PX.usual;
  const block = Math.min(size, TEXT_BLOCK_MAX_PX[chrome.page.size]);

  return `
  :root { --report-text: ${String(size / TEXT_SIZE_PX.usual)}; }
  .parties { --report-text: ${String(block / TEXT_SIZE_PX.usual)}; }
`;
}

/** One label-and-value pair in the parties block. */
function field(label: string, value: string): string {
  return `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`;
}

/**
 * Text somebody typed, as HTML paragraphs.
 *
 * Escaped first, then split on blank lines — in that order, so the split
 * cannot be used to smuggle markup past the escape. Single newlines become
 * `<br />` because a pathologist's line breaks inside a paragraph are
 * deliberate.
 */
export function paragraphs(text: string): string {
  return escape(text)
    .split(/\n{2,}/)
    .map((block) => `<p>${block.replace(/\n/g, "<br />")}</p>`)
    .join("");
}

/**
 * HTML-escape.
 *
 * Applied at **every** interpolation in this file, including values that
 * look like they could not contain markup. A report is rendered by a real
 * browser, and the cost of being wrong once is a document that executed
 * somebody's free-text note.
 */
export function escape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** `7.2000` as `7.2`. String work, never arithmetic (docs/DATABASE.md §2). */
/**
 * The order number as a Code 128-B barcode, and as digits beneath it.
 *
 * The encoder is `billing/document/code128.ts` — imported, not copied. That
 * file is already a verbatim mirror of the browser's `lib/barcode.ts` kept
 * honest by `test/bill-document.spec.ts`; a third transcription is exactly
 * what that arrangement exists to prevent, and a slip in `PATTERNS` scans
 * as a different number while looking perfectly correct.
 *
 * The digits are the Order row just below the bars, so a report whose
 * barcode will not scan is still usable by the person holding it.
 *
 * An unencodable number is not an error worth failing a report over: that
 * row prints alone. Code 128-B covers printable ASCII and every number
 * this system mints is inside it, so this is a guard rather than a path.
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

  const rects = bars
    .map(
      (bar) =>
        `<rect x="${String(bar.offset)}" y="0" width="${String(bar.width)}" height="20" fill="#16181d"></rect>`,
    )
    .join("");

  return `<svg class="barcode" viewBox="0 0 ${String(modules)} 20" preserveAspectRatio="none" role="img" aria-label="${escape(value)}">${rects}</svg>`;
}

function trimDecimal(value: string): string {
  if (!value.includes(".")) return value;
  return value.replace(/\.?0+$/, "");
}

function titleCase(value: string): string {
  return value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, " ");
}

/**
 * A size that follows the template's text size
 * (docs/UI_IMPLEMENTATION_PLAN.md §BQ). Everything the report itself says is
 * set through this, and `.report-sheet` in `globals.css` mirrors it.
 */
const text = (points: number): string => `calc(${String(points)}pt * var(--report-text, 1))`;

/**
 * The document stylesheet.
 *
 * Millimetres, because the output is A4 and a report's margins are a
 * physical measurement. `thead { display: table-header-group }` is what
 * repeats a table's header on every page it spans, and the `break-inside`
 * rules are what stop a row, an isolate block or a signature being split
 * across a page boundary.
 */
const STYLES = `
  @page { size: A4; margin: 14mm 12mm 16mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
    font-size: ${text(9.5)};
    line-height: 1.45;
    color: #16181d;
  }
  .watermark {
    position: fixed;
    top: 45%;
    left: 0;
    right: 0;
    text-align: center;
    font-size: 42pt;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: rgba(22, 24, 29, 0.08);
    transform: rotate(-24deg);
    z-index: 0;
  }
  header, section, footer { position: relative; z-index: 1; }
  /* The template's head and foot do not follow the text size. */
  .doc-band { font-size: 9.5pt; }
  .letterhead {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8mm;
    padding-bottom: 3mm;
    border-bottom: 0.6mm solid #16181d;
  }
  .letterhead h1 { margin: 0; font-size: 16pt; letter-spacing: 0.01em; }
  .letterhead .mark { max-height: 24mm; max-width: 110mm; }
  .letterhead .identity { text-align: right; font-size: 8.5pt; color: #4a4f5a; }
  .letterhead .identity p { margin: 0 0 1mm; }
  .letterhead .accreditation { font-weight: 600; color: #16181d; }
  .parties {
    display: grid;
    /* As wide as their contents, with the space shared between them. Only
       the patient gives way: a long referring doctor must not push the
       barcode off the page. */
    grid-template-columns: minmax(0, auto) auto auto;
    justify-content: space-between;
    gap: 6mm;
    margin: 4mm 0 6mm;
    padding-bottom: 3mm;
    border-bottom: 0.2mm solid #c9ccd4;
    font-size: ${text(9.5)};
  }
  .parties dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 0.5mm 4mm; align-content: start; align-items: baseline; }
  .parties .stamps { display: flex; flex-direction: column; align-items: flex-end; gap: 1mm; }
  /* Smaller type on the same lines, so the rows run level across. */
  .parties .stamps dl { font-size: ${text(8)}; line-height: ${text(13.775)}; gap: 0.5mm 3mm; }
  .parties .stamps dd { font-variant-numeric: tabular-nums; white-space: nowrap; }
  /* Out by its own white edge, so the bars line up with the labels
     and the page's edge. With its margins it is two rows tall. */
  .barcode { width: 42mm; height: calc(${text(27.55)} - 0.719mm); display: block; margin: 0.8mm -3mm 0.92mm; }
  .parties dl div { display: contents; }
  /* In larger text, a little less than its line, or it makes its row taller
     than the one beside it. */
  .parties dt { margin: 0 0 calc(2pt * (1 - max(var(--report-text, 1), 1))); font-size: ${text(8)}; text-transform: uppercase; letter-spacing: 0.05em; color: #6b7280; }
  .parties dd { margin: 0; font-weight: 600; }
  /* The report number and its version are one fact and read as one line. */
  .parties .issue dd { white-space: nowrap; }
  .department {
    margin: 6mm 0 2mm;
    font-size: ${text(10)};
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    text-align: center;
    color: #16181d;
    border-bottom: 0.2mm solid #16181d;
    padding-bottom: 1mm;
    break-after: avoid;
  }
  .department:first-child { margin-top: 0; }
  .test { margin-bottom: 7mm; break-inside: auto; }
  .test-head { display: flex; align-items: baseline; gap: 4mm; border-bottom: 0.2mm solid #c9ccd4; }
  .test-head h3 { margin: 0 0 1.5mm; font-size: ${text(11)}; }
  .unverified {
    font-size: ${text(8)};
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #9a3412;
  }
  .awaiting {
    font-size: ${text(8)};
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #6b7280;
  }
  .method, .specimen { margin: 1mm 0; font-size: ${text(8.5)}; color: #4a4f5a; }
  table.values { width: 100%; border-collapse: collapse; margin-top: 2mm; }
  table.values thead { display: table-header-group; }
  table.values th {
    text-align: left;
    font-size: ${text(8)};
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #6b7280;
    border-bottom: 0.2mm solid #c9ccd4;
    padding: 1.2mm 2mm 1.2mm 0;
  }
  table.values td { padding: 1.2mm 2mm 1.2mm 0; vertical-align: top; }
  table.values tr { break-inside: avoid; }
  table.values tbody tr + tr td { border-top: 0.15mm solid #e5e7eb; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .abnormal { font-weight: 700; }
  .flag { font-size: ${text(8)}; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
  .isolate { margin-top: 4mm; break-inside: avoid; }
  .isolate h4 { margin: 0 0 1mm; font-size: ${text(10)}; }
  .prose { margin-top: 4mm; break-inside: avoid-page; }
  .prose h4 {
    margin: 0 0 1mm;
    font-size: ${text(8.5)};
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #6b7280;
  }
  .prose p { margin: 0 0 2mm; text-align: justify; }
  .attribution {
    margin: 2mm 0 0;
    font-size: ${text(8)};
    color: #4a4f5a;
    border-top: 0.15mm solid #e5e7eb;
    padding-top: 1mm;
  }
  .note { margin-top: 2mm; font-size: ${text(8.5)}; color: #4a4f5a; }
  .note p { margin: 0 0 1.5mm; }
  .interim {
    margin: 3mm 0 0;
    padding: 1.5mm 2.5mm;
    border: 1px solid #d97706;
    font-size: ${text(9)};
    break-inside: avoid;
  }
  .empty { color: #6b7280; font-style: italic; }
  .end {
    margin: 6mm 0 0;
    text-align: center;
    font-size: ${text(8.5)};
    letter-spacing: 0.08em;
    color: #6b7280;
  }
  .signatures {
    display: flex;
    gap: 12mm;
    margin-top: 12mm;
    padding-top: 4mm;
    break-inside: avoid;
  }
  .signature { flex: 1; break-inside: avoid; }
  .signature img { max-height: 16mm; max-width: 50mm; display: block; margin-bottom: 1mm; }
  .signature .rule { height: 16mm; border-bottom: 0.2mm solid #16181d; margin-bottom: 1mm; }
  .signature p { margin: 0; font-size: ${text(8.5)}; color: #4a4f5a; }
  .signature .name { font-weight: 700; font-size: ${text(9.5)}; color: #16181d; }
  footer.note { margin-top: 8mm; padding-top: 3mm; border-top: 0.2mm solid #c9ccd4; }
`;
