var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Injectable } from "@nestjs/common";
import { code128bBars, code128bModuleCount } from "../billing/document/code128.js";
import { documentStamp } from "../common/document-time.js";
import { chromeCss, chromeFooterHtml, chromeFrameClose, chromeFrameOpen, chromeHeaderHtml, chromePageImageHtml, chromeWatermarkHtml, } from "../documents/document-chrome.html.js";
const FLAG_LABEL = {
    NORMAL: "",
    LOW: "Low",
    HIGH: "High",
    CRITICAL_LOW: "Critically low",
    CRITICAL_HIGH: "Critically high",
};
const CULTURE_LABEL = {
    NO_GROWTH: "No growth",
    GROWTH: "Growth",
    MIXED_GROWTH: "Mixed growth",
};
const SUSCEPTIBILITY_LETTER = {
    SUSCEPTIBLE: "S",
    INTERMEDIATE: "I",
    RESISTANT: "R",
};
const SUSCEPTIBILITY_LABEL = {
    SUSCEPTIBLE: "Susceptible",
    INTERMEDIATE: "Intermediate",
    RESISTANT: "Resistant",
};
let ReportHtmlService = class ReportHtmlService {
    render(document, chrome) {
        const body = chrome?.body;
        return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escape(document.patient.name)} — ${escape(document.order.number)}</title>
<style>${STYLES}${chrome === undefined ? "" : chromeCss(chrome)}</style>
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
${document.sections.length === 0
            ? `<p class="empty">No results have been reported against this order yet.</p>`
            : this.sections(document.sections, body)}
</main>
${document.sections.length === 0 ? "" : `<p class="end">~ End of report ~</p>`}
${body?.showSignatures === false ? "" : this.signatures(document.signatories, body)}
${chrome === undefined
            ? document.branch.footer === null
                ? ""
                : `<footer class="note">${paragraphs(document.branch.footer)}</footer>`
            : chromeFooterHtml(chrome)}
${chrome === undefined ? "" : chromeFrameClose(chrome)}
</body>
</html>`;
    }
    letterhead(document) {
        const { branch } = document;
        return `<header class="letterhead">
  ${branch.letterhead === null
            ? `<h1>${escape(branch.name)}</h1>`
            : `<img class="mark" src="${escape(branch.letterhead)}" alt="${escape(branch.name)}" />`}
  <div class="identity">
    ${branch.address === null ? "" : `<p>${paragraphs(branch.address)}</p>`}
    <p>${[branch.phone, branch.email]
            .filter((part) => Boolean(part))
            .map(escape)
            .join(" · ")}</p>
    ${branch.accreditationNumber === null
            ? ""
            : `<p class="accreditation">Accreditation ${escape(branch.accreditationNumber)}</p>`}
  </div>
</header>`;
    }
    patientBlock(document, body) {
        const { patient, order, timeline } = document;
        return `<section class="parties">
  <dl>
    ${field("Patient", patient.name)}
    ${field("Patient ID", patient.code)}
    ${field("Age / Sex", `${patient.age} · ${titleCase(patient.gender)}`)}
    ${body?.showReferringDoctor === false ? "" : field("Referred by", order.referringDoctor ?? "Self")}
  </dl>
  <div class="stamps">
    ${body?.showTimeline === false
            ? ""
            : `<dl>
      ${field("Registered", documentStamp(timeline.registeredAt))}
      ${field("Collected", timeline.collectedAt === null ? "—" : documentStamp(timeline.collectedAt))}
      ${field("Received", timeline.receivedAt === null ? "—" : documentStamp(timeline.receivedAt))}
      ${field("Reported", timeline.reportedAt === null ? "—" : documentStamp(timeline.reportedAt))}
    </dl>`}
  </div>
  <div class="ordered">
  ${body?.showBarcode === false ? "" : barcodeSvg(order.number)}
  <dl>
    ${field("Order", order.number)}
    ${order.priority === "ROUTINE" ? "" : field("Priority", titleCase(order.priority))}
    ${document.report === null
            ? ""
            : `<div class="issue">${field("Report", document.report.number)}${document.report.version > 1 ? field("Version", String(document.report.version)) : ""}</div>`}
  </dl>
  </div>
</section>`;
    }
    interim(awaiting) {
        if (awaiting.length === 0)
            return "";
        return `<p class="interim"><strong>Interim report.</strong> Result awaited for: ${escape(awaiting.join(", "))}.</p>`;
    }
    sections(sections, body) {
        const ordered = [...sections].sort((left, right) => (left.departmentName ?? "\uffff").localeCompare(right.departmentName ?? "\uffff") ||
            left.testName.localeCompare(right.testName));
        let printed = null;
        const parts = [];
        for (const section of ordered) {
            if (section.departmentName !== null && section.departmentName !== printed) {
                parts.push(`<h2 class="department">${escape(section.departmentName)}</h2>`);
            }
            printed = section.departmentName;
            parts.push(this.section(section, body));
        }
        return parts.join("\n");
    }
    section(section, body) {
        const specimen = section.specimen === null || body?.showSpecimen === false
            ? ""
            : `<p class="specimen">Specimen ${escape(section.specimen.barcode ?? "—")}${section.specimen.collectedAt === null
                ? ""
                : ` · collected ${escape(documentStamp(section.specimen.collectedAt))}`}</p>`;
        const findings = section.kind === "QUANTITATIVE"
            ? this.quantitative(section.rows, body)
            : section.kind === "MICROBIOLOGY"
                ? this.microbiology(section.culture)
                : this.narrative(section.narrative);
        return `<section class="test">
  <div class="test-head">
    <h3>${escape(section.testName)}</h3>
    ${section.pending
            ? `<span class="awaiting">Awaiting result</span>`
            : section.verified
                ? ""
                : `<span class="unverified">Not yet verified</span>`}
  </div>
  ${section.method === null || body?.showMethod === false
            ? ""
            : `<p class="method">Method: ${escape(section.method)}</p>`}
  ${specimen}
  ${findings}
  ${this.attribution(section)}
</section>`;
    }
    attribution(section) {
        if (section.verifiedBy === null)
            return "";
        const credentials = [section.verifiedBy.designation, section.verifiedBy.registrationNumber]
            .filter((part) => Boolean(part))
            .map(escape)
            .join(", ");
        return `<p class="attribution">Verified by ${escape(section.verifiedBy.name)}${credentials === "" ? "" : ` (${credentials})`}${section.verifiedAt === null ? "" : ` on ${escape(documentStamp(section.verifiedAt))}`}</p>`;
    }
    quantitative(rows, body) {
        const units = body?.showUnits !== false;
        const ranges = body?.showReferenceRanges !== false;
        const flags = body?.showAbnormalFlags !== false;
        return `<table class="values">
  <thead>
    <tr><th>Test</th><th class="num">Value</th>${units ? "<th>Unit</th>" : ""}${ranges ? "<th>Reference</th>" : ""}</tr>
  </thead>
  <tbody>
    ${rows
            .map((row) => {
            const abnormal = flags && row.flag !== null && row.flag !== "NORMAL";
            const label = !flags || row.flag === null ? "" : FLAG_LABEL[row.flag];
            return `<tr>
      <td>${escape(row.parameter)}</td>
      <td class="num${abnormal ? " abnormal" : ""}">${escape(trimDecimal(row.value))}${label === "" ? "" : ` <span class="flag">${escape(label)}</span>`}</td>
      ${units ? `<td>${escape(row.unit ?? "—")}</td>` : ""}
      ${ranges ? `<td>${escape(row.referenceRange ?? "—")}</td>` : ""}
    </tr>`;
        })
            .join("\n")}
  </tbody>
</table>`;
    }
    microbiology(culture) {
        const header = `<table class="values">
  <tbody>
    <tr><td>Culture</td><td class="num">${escape(culture.result === null ? "Not reported" : (CULTURE_LABEL[culture.result] ?? culture.result))}</td></tr>
    ${culture.colonyCount === null ? "" : `<tr><td>Colony count</td><td class="num">${escape(culture.colonyCount)}</td></tr>`}
  </tbody>
</table>`;
        const isolates = culture.isolates
            .map((isolate) => `<div class="isolate">
  <h4><em>${escape(isolate.organism)}</em>${isolate.colonyCount === null ? "" : ` — ${escape(isolate.colonyCount)}`}</h4>
  ${isolate.susceptibilities.length === 0
            ? `<p class="empty">No antibiotics were tested against this isolate.</p>`
            : `<table class="values grid">
    <thead><tr><th>Antibiotic</th><th>Sensitivity</th><th>MIC</th></tr></thead>
    <tbody>
      ${isolate.susceptibilities
                .map((cell) => `<tr>
        <td>${escape(cell.antibiotic)}</td>
        <td><strong>${escape(SUSCEPTIBILITY_LETTER[cell.interpretation] ?? "")}</strong> — ${escape(SUSCEPTIBILITY_LABEL[cell.interpretation] ?? cell.interpretation)}</td>
        <td class="num">${escape(cell.mic ?? "—")}</td>
      </tr>`)
                .join("\n")}
    </tbody>
  </table>`}
  ${isolate.note === null ? "" : `<p class="note">${paragraphs(isolate.note)}</p>`}
</div>`)
            .join("\n");
        return `${header}
${isolates}
${culture.note === null ? "" : `<p class="note">${paragraphs(culture.note)}</p>`}`;
    }
    narrative(narrative) {
        const blocks = [
            ["Gross description", narrative.grossDescription],
            ["Microscopy", narrative.microscopy],
            ["Impression", narrative.impression],
            ["Note", narrative.note],
        ];
        return blocks
            .filter(([, text]) => text !== null && text.trim() !== "")
            .map(([heading, text]) => `<div class="prose"><h4>${escape(heading)}</h4>${paragraphs(text ?? "")}</div>`)
            .join("\n");
    }
    signatures(signatories, body) {
        if (signatories.length === 0)
            return "";
        const reserved = body === undefined ? "" : ` style="min-height:${body.signatureHeightMm.toFixed(1)}mm"`;
        return `<section class="signatures"${reserved}>
  ${signatories
            .map((signatory) => `<div class="signature">
    ${signatory.signature === null
            ? `<div class="rule"></div>`
            : `<img src="${escape(signatory.signature)}" alt="" />`}
    <p class="name">${escape(signatory.name)}</p>
    ${signatory.designation === null ? "" : `<p>${escape(signatory.designation)}</p>`}
    ${signatory.registrationNumber === null
            ? ""
            : `<p>Reg. ${escape(signatory.registrationNumber)}</p>`}
  </div>`)
            .join("\n")}
</section>`;
    }
};
ReportHtmlService = __decorate([
    Injectable()
], ReportHtmlService);
export { ReportHtmlService };
function field(label, value) {
    return `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`;
}
export function paragraphs(text) {
    return escape(text)
        .split(/\n{2,}/)
        .map((block) => `<p>${block.replace(/\n/g, "<br />")}</p>`)
        .join("");
}
export function escape(value) {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}
function barcodeSvg(value) {
    let bars;
    let modules;
    try {
        bars = code128bBars(value);
        modules = code128bModuleCount(value);
    }
    catch {
        return "";
    }
    const rects = bars
        .map((bar) => `<rect x="${String(bar.offset)}" y="0" width="${String(bar.width)}" height="20" fill="#16181d"></rect>`)
        .join("");
    return `<svg class="barcode" viewBox="0 0 ${String(modules)} 20" preserveAspectRatio="none" role="img" aria-label="${escape(value)}">${rects}</svg>`;
}
function trimDecimal(value) {
    if (!value.includes("."))
        return value;
    return value.replace(/\.?0+$/, "");
}
function titleCase(value) {
    return value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, " ");
}
const STYLES = `
  @page { size: A4; margin: 14mm 12mm 16mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
    font-size: 9.5pt;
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
  }
  .parties dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 0.5mm 4mm; align-content: start; align-items: baseline; }
  .parties .stamps { display: flex; flex-direction: column; align-items: flex-end; gap: 1mm; }
  /* Smaller type on the same lines, so the rows run level across. */
  .parties .stamps dl { font-size: 8pt; line-height: 13.775pt; gap: 0.5mm 3mm; }
  .parties .stamps dd { font-variant-numeric: tabular-nums; white-space: nowrap; }
  /* Out by its own white edge, so the bars line up with the labels
     and the page's edge. With its margins it is two rows tall. */
  .barcode { width: 42mm; height: 9mm; display: block; margin: 0.8mm -3mm 0.92mm; }
  .parties dl div { display: contents; }
  .parties dt { margin: 0; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.05em; color: #6b7280; }
  .parties dd { margin: 0; font-weight: 600; }
  /* The report number and its version are one fact and read as one line. */
  .parties .issue dd { white-space: nowrap; }
  .department {
    margin: 6mm 0 2mm;
    font-size: 10pt;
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
  .test-head h3 { margin: 0 0 1.5mm; font-size: 11pt; }
  .unverified {
    font-size: 8pt;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #9a3412;
  }
  .awaiting {
    font-size: 8pt;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #6b7280;
  }
  .method, .specimen { margin: 1mm 0; font-size: 8.5pt; color: #4a4f5a; }
  table.values { width: 100%; border-collapse: collapse; margin-top: 2mm; }
  table.values thead { display: table-header-group; }
  table.values th {
    text-align: left;
    font-size: 8pt;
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
  .flag { font-size: 8pt; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
  .isolate { margin-top: 4mm; break-inside: avoid; }
  .isolate h4 { margin: 0 0 1mm; font-size: 10pt; }
  .prose { margin-top: 4mm; break-inside: avoid-page; }
  .prose h4 {
    margin: 0 0 1mm;
    font-size: 8.5pt;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #6b7280;
  }
  .prose p { margin: 0 0 2mm; text-align: justify; }
  .attribution {
    margin: 2mm 0 0;
    font-size: 8pt;
    color: #4a4f5a;
    border-top: 0.15mm solid #e5e7eb;
    padding-top: 1mm;
  }
  .note { margin-top: 2mm; font-size: 8.5pt; color: #4a4f5a; }
  .note p { margin: 0 0 1.5mm; }
  .interim {
    margin: 3mm 0 0;
    padding: 1.5mm 2.5mm;
    border: 1px solid #d97706;
    font-size: 9pt;
    break-inside: avoid;
  }
  .empty { color: #6b7280; font-style: italic; }
  .end {
    margin: 6mm 0 0;
    text-align: center;
    font-size: 8.5pt;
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
  .signature p { margin: 0; font-size: 8.5pt; color: #4a4f5a; }
  .signature .name { font-weight: 700; font-size: 9.5pt; color: #16181d; }
  footer.note { margin-top: 8mm; padding-top: 3mm; border-top: 0.2mm solid #c9ccd4; }
`;
//# sourceMappingURL=report-html.service.js.map