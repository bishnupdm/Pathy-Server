import type { PdfRenderOptions } from "../pdf/pdf-renderer.js";
import {
  BADGE_PATHS,
  CONTACT_GLYPHS,
  CURVE_FOOTER_FIELD,
  CURVE_FOOTER_SWEEP,
  CURVE_FOOTER_VIEWBOX,
  CURVE_HEADER_FIELD,
  CURVE_HEADER_RULE_MM,
  CURVE_HEADER_SWEEP,
  CURVE_HEADER_VIEWBOX,
  DECOR_WIDTH_PERCENT,
  FOOTER_BASE_PERCENT,
  WATERMARK_PATH,
  WATERMARK_VIEWBOX,
  badges,
  contactRows,
  curveInk,
  withAlpha,
} from "./curve-theme.js";
import { footerDesign, headerDesign, isDesign } from "./designs.js";
import type { Css, Design } from "./designs.js";
import type { Alignment, ImageFit } from "./document-types.js";
import type { ChromeFooter, ChromeHeader, DocumentChrome } from "./document-chrome.js";

/**
 * The furniture, as HTML and CSS
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD.5).
 *
 * Plain functions rather than a service: this composes strings from a model
 * that is already resolved, so there is nothing to inject and nothing to
 * ask. `ReportHtmlService`, `BillHtmlService` and `ReceiptHtmlService` each
 * call these and then lay out their own body — which is what keeps one
 * header definition behind three documents.
 *
 * ## How a band repeats
 *
 * A repeating band is `position: fixed`, which a printing engine paints
 * once per page, and `.doc-frame` keeps the body clear of it on each one.
 * The page itself has **no margin**: Chromium places a fixed element inside
 * the page's content box, so a band pushed up into an `@page` margin leaves
 * page one and lands across the foot of the page before
 * (docs/UI_IMPLEMENTATION_PLAN.md §AF.3).
 *
 * A band that does not repeat is an ordinary block at the top of the body:
 * no reserved margin, no fixed positioning, page one only. That is the
 * behaviour every document in this system had before templates existed.
 *
 * ## Page numbers are not drawn here
 *
 * Chromium implements `counter(page)` only inside `@page` margin boxes,
 * which it does not implement either — so a page number cannot be composed
 * in the document. `ChromiumPdfRenderer` draws it from Puppeteer's own
 * footer template into a strip this file reserves at the very bottom
 * (`PAGE_NUMBER_STRIP_MM`). Nothing else in the document knows about it.
 */

/** The strip left at the foot of the page for "Page 1 of 3". */
export const PAGE_NUMBER_STRIP_MM = 7;

/** Between a repeated head and the first line of a page that carries on. */
const CONTINUATION_GAP_MM = 3;

/**
 * Every interpolation goes through this, without exception.
 *
 * A laboratory's tagline, a disclaimer and an address all reach here as
 * text somebody typed, and the output is fed to a real browser. The same
 * rule, and the same five replacements, as `ReportHtmlService`.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Text with its line breaks kept, as paragraphs. */
export function paragraphsOf(value: string): string {
  return value
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br />")}</p>`)
    .join("");
}

/** How much of the page the body may use, after the bands have had theirs. */
export function pageMargins(chrome: DocumentChrome): {
  top: number;
  right: number;
  bottom: number;
  left: number;
} {
  const { page, header, footer } = chrome;

  /*
   * Under a full-page letterhead no band is drawn, but both heights still
   * reserve their space — the artwork carries its own head and foot, and
   * body text must not run over them. That is exactly what the "header
   * height" and "footer height" of a letterhead screen mean.
   */
  const whole = chrome.pageImage !== null;

  // Under a whole-page letterhead the reservation is unconditional: the
  // artwork is on every page, so `repeat` has nothing left to say.
  const headerBand = header === null ? 0 : whole || header.repeat ? header.heightMm : 0;
  const footerBand = footer === null ? 0 : whole || footer.repeat ? footer.heightMm : 0;
  const numbers = footer !== null && footer.showPageNumbers ? PAGE_NUMBER_STRIP_MM : 0;

  return {
    top: page.marginTopMm + headerBand,
    right: page.marginRightMm,
    bottom: page.marginBottomMm + footerBand + numbers,
    left: page.marginLeftMm,
  };
}

/**
 * Whether the page gives up its margins and `.doc-frame` holds the space.
 *
 * True for page artwork, which has to reach the paper's edge, and for any
 * band painted on every page.
 */
function framed(chrome: DocumentChrome): boolean {
  return (
    chrome.pageImage !== null || chrome.header?.repeat === true || chrome.footer?.repeat === true
  );
}

/**
 * What the renderer needs that the document cannot say.
 *
 * Here rather than in each caller because every document that prints under
 * a template needs exactly this, and three copies would be three chances
 * for one to forget the page numbers the template asked for.
 */
export function pdfOptionsFor(chrome: DocumentChrome): PdfRenderOptions {
  if (chrome.footer === null || !chrome.footer.showPageNumbers) return {};
  /*
   * A letterhead has no page margin, so the number is lifted above the
   * artwork's foot, into the strip the frame keeps clear for it. A version
   * stored before this could be done goes on printing none.
   */
  const whole = chrome.pageImage !== null;
  if (whole && chrome.footer.numbersOnLetterhead !== true) return {};

  const margins = pageMargins(chrome);

  return {
    pageNumbers: {
      fontStack: chrome.fontStack,
      color: chrome.palette.secondary,
      insetMm: margins.left,
      ...(whole ? { bottomMm: margins.bottom - PAGE_NUMBER_STRIP_MM } : {}),
    },
  };
}

/**
 * The `@page` rule and the document's own tokens.
 *
 * Emitted before a document's own stylesheet so the document can override
 * anything here — the bands are chrome, and a report's table rules are not
 * this file's business.
 */
export function chromeCss(chrome: DocumentChrome): string {
  const margins = pageMargins(chrome);
  const { header, footer, palette } = chrome;
  const frame = framed(chrome);
  const whole = chrome.pageImage !== null;
  const gap = chrome.pageImage === null && header?.repeat === true ? CONTINUATION_GAP_MM : 0;

  const numbers = footer !== null && footer.showPageNumbers ? PAGE_NUMBER_STRIP_MM : 0;

  return `
  @page {
    size: ${chrome.page.size} portrait;
    /*
     * Anything painted on every page takes the page margins to **zero**.
     *
     * Measured: with any @page margin, Chromium keeps a position:fixed
     * element inside the page's content box, so artwork can never reach
     * the paper's edge and a band can never sit in the margin. With no
     * margin both are where they are put — and nothing is left to keep the
     * body clear of them, which is what .doc-frame below is for
     * (docs/UI_IMPLEMENTATION_PLAN.md §AF.2).
     */
    margin: ${
      frame
        ? "0"
        : `${mm(margins.top)} ${mm(margins.right)} ${mm(margins.bottom)} ${mm(margins.left)}`
    };
  }
  :root {
    --doc-primary: ${palette.primary};
    --doc-secondary: ${palette.secondary};
    --doc-text: ${palette.text};
    --doc-rule: ${palette.secondary};
  }
  body { font-family: ${chrome.fontStack}; color: ${palette.text}; }
  /* The motif sits behind everything; every band and section is lifted
     above it, so it can never paint over a value somebody is reading. */
  .doc-motif {
    position: fixed;
    bottom: ${mm(margins.bottom + 4)};
    right: ${mm(margins.right)};
    width: 70mm;
    height: 70mm;
    opacity: 0.06;
    z-index: 0;
  }
  .doc-band, main, section, header, footer, table { position: relative; z-index: 1; }
${
  !frame
    ? ""
    : `  /*
   * The frame that reserves a zone on **every** page.
   *
   * A printing engine repeats thead and tfoot on each page it
   * breaks across, so two spacer rows hold the head and the foot clear
   * without anything here having to know how many pages there are or
   * where the breaks fall. That is what replaces the page margins.
   */
  .doc-frame { width: 100%; border-collapse: collapse; position: relative; z-index: 1; }
  .doc-frame > thead > tr > td { height: ${mm(margins.top + gap)}; padding: 0; }
  /* The first page has the document's own space under its head. */
  .doc-frame-start { margin-bottom: ${mm(-gap)}; }
  .doc-frame > tfoot > tr > td { height: ${mm(margins.bottom)}; padding: 0; }
  .doc-frame-body { padding: 0 ${mm(margins.right)} 0 ${mm(margins.left)}; vertical-align: top; }`
}
${chrome.theme === "CURVE" ? curveCss(chrome) : ""}
  .doc-band { box-sizing: border-box; width: 100%; overflow: hidden; break-inside: avoid; }
${
  footer === null || footer.repeat || whole
    ? ""
    : `  /* A footer printed once still ends the page, not the text: a bill's or a
     receipt's body takes what the bands leave. A millimetre short of it, or
     rounding starts a second page. */
  .sheet { min-height: ${mm(
    (chrome.page.size === "A4" ? 297 : 210) -
      margins.top -
      margins.bottom -
      (header === null || header.repeat ? 0 : header.heightMm + 3) -
      (footer.heightMm + 4) -
      1,
  )}; }`
}
  .doc-page-image {
    position: fixed;
    top: 0;
    left: 0;
    width: ${chrome.page.size === "A4" ? "210mm" : "148mm"};
    height: ${chrome.page.size === "A4" ? "297mm" : "210mm"};
    object-fit: fill;
    z-index: 0;
  }
  .doc-band img { display: block; width: 100%; height: 100%; }
  .doc-band .doc-identity { margin: 0; }
  .doc-band p { margin: 0; }
${
  header === null
    ? ""
    : `  .doc-header {
    height: ${mm(header.heightMm)};
    ${header.repeat ? `${fixedAcross(chrome)} top: ${mm(chrome.page.marginTopMm)};` : `margin-bottom: 3mm;`}
    ${header.rule ? `border-bottom: 0.5mm solid var(--doc-primary);` : ""}
    display: flex;
    align-items: center;
    ${alignmentCss(header.align)}
    gap: 5mm;
  }
  .doc-header .doc-artwork { height: 100%; object-fit: ${fitCss(header.fit)}; object-position: ${objectPosition(header.align)}; }
  .doc-header .doc-logo { max-height: ${mm(Math.max(header.heightMm - 6, 6))}; width: auto; flex: none; }
  .doc-header .doc-name { margin: 0; font-size: 15pt; font-weight: 700; color: var(--doc-primary); letter-spacing: 0.01em; line-height: 1.15; }
  .doc-header .doc-tagline { font-size: 8pt; font-style: italic; color: var(--doc-secondary); }
  .doc-header .doc-contact { font-size: 8pt; color: var(--doc-secondary); }
  .doc-header .doc-address { font-size: 8pt; color: var(--doc-secondary); }
  .doc-header .doc-stack { min-width: 0; }`
}
${
  footer === null
    ? ""
    : `  .doc-footer {
    height: ${mm(footer.heightMm)};
    ${footer.repeat ? `${fixedAcross(chrome)} bottom: ${mm(chrome.page.marginBottomMm + numbers)};` : `margin-top: 4mm;`}
    ${footer.rule ? `border-top: 0.3mm solid var(--doc-rule);` : ""}
    display: flex;
    flex-direction: column;
    justify-content: center;
    ${alignmentCss(footer.align, "items")}
    gap: 0.8mm;
    padding-top: 1.2mm;
    font-size: 7.5pt;
    color: var(--doc-secondary);
    text-align: ${textAlign(footer.align)};
  }
  .doc-footer .doc-artwork { height: 100%; width: 100%; object-fit: ${fitCss(footer.fit)}; object-position: ${objectPosition(footer.align)}; }
  .doc-footer .doc-claim { font-weight: 600; color: var(--doc-primary); }
  .doc-footer .doc-disclaimer { font-size: 7pt; font-style: italic; }`
}
`;
}

/** On every page, between the side margins the page no longer has. */
function fixedAcross(chrome: DocumentChrome): string {
  const { marginLeftMm, marginRightMm } = chrome.page;
  return `position: fixed; left: ${mm(marginLeftMm)}; right: ${mm(marginRightMm)}; width: auto;`;
}

/** The head, or nothing when the document has none. */
export function chromeHeaderHtml(chrome: DocumentChrome): string {
  const header = chrome.header;
  if (header === null) return "";
  // The page's own artwork is the head. Drawing a band over it would be
  // two heads on one page.
  if (chrome.pageImage !== null) return "";

  if (header.mode === "UPLOAD" || header.image !== null) {
    return `<header class="doc-band doc-header">
  <img class="doc-artwork" src="${escapeHtml(header.image ?? "")}" alt="${escapeHtml(header.name)}" />
</header>`;
  }

  const identity = `<div class="doc-stack">
  <p class="doc-name">${escapeHtml(header.name)}</p>
  ${header.tagline === null ? "" : `<p class="doc-tagline">${escapeHtml(header.tagline)}</p>`}
  ${header.address === null ? "" : `<p class="doc-address">${escapeHtml(oneLine(header.address))}</p>`}
  ${header.contact.length === 0 ? "" : `<p class="doc-contact">${header.contact.map(escapeHtml).join(" · ")}</p>`}
  ${
    header.registrationNumber === null
      ? ""
      : `<p class="doc-contact">Reg. ${escapeHtml(header.registrationNumber)}</p>`
  }
</div>`;

  if (header.theme === "CURVE") return curveHeaderHtml(chrome, header);
  if (isDesign(header.theme)) return designHeaderHtml(chrome, header, header.theme);

  const marks = [header.logo, header.secondaryLogo]
    .filter((mark): mark is string => mark !== null)
    .map((mark) => `<img class="doc-logo" src="${escapeHtml(mark)}" alt="" />`)
    .join("");

  // Three arrangements, and the middle one stacks rather than rows — a
  // centred logo with the identity beside it is not a centred logo.
  const inner =
    header.layout === "LOGO_CENTER"
      ? `<div class="doc-stack" style="display:flex;flex-direction:column;align-items:center;gap:1.5mm;text-align:center;">${marks}${identity}</div>`
      : header.layout === "LOGO_RIGHT"
        ? `${identity}${marks}`
        : `${marks}${identity}`;

  return `<header class="doc-band doc-header">${inner}</header>`;
}

/** The foot, or nothing. */
export function chromeFooterHtml(chrome: DocumentChrome): string {
  const footer = chrome.footer;
  if (footer === null) return "";
  if (chrome.pageImage !== null) return "";

  if (footer.mode === "UPLOAD" && footer.image !== null) {
    return `<footer class="doc-band doc-footer">
  <img class="doc-artwork" src="${escapeHtml(footer.image)}" alt="" />
</footer>`;
  }

  if (footer.theme === "CURVE") return curveFooterHtml(chrome, footer);
  if (isDesign(footer.theme)) return designFooterHtml(chrome, footer, footer.theme);

  // Nothing is inferred. An empty footer is the correct rendering for a
  // laboratory that has configured no claims — never a seeded one.
  const lines = footer.lines.map((line) => `<p class="doc-claim">${escapeHtml(line)}</p>`);

  if (footer.contact.length > 0) {
    lines.push(`<p>${footer.contact.map(escapeHtml).join(" · ")}</p>`);
  }

  if (footer.disclaimer !== null) {
    lines.push(`<p class="doc-disclaimer">${escapeHtml(oneLine(footer.disclaimer))}</p>`);
  }

  if (lines.length === 0) return "";

  return `<footer class="doc-band doc-footer">${lines.join("")}</footer>`;
}

/**
 * The designed theme's own rules.
 *
 * Sized in millimetres against the band heights the laboratory chose, so a
 * 28mm header on A5 and a 38mm one on A4 both lay out correctly without
 * this file knowing which document it is in. `chrome-bands.tsx` mirrors
 * every one of these numbers.
 */
function curveCss(chrome: DocumentChrome): string {
  const header = chrome.header;
  const footer = chrome.footer;

  return `
  .curve-header, .curve-footer { overflow: visible; }
  .curve-field {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 0;
  }
  .curve-header {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 8mm;
    border-bottom: none;
    /* Content stops where the artwork starts. These two numbers are one
       decision — see DECOR_WIDTH_PERCENT. */
    padding-right: ${String(DECOR_WIDTH_PERCENT)}%;
  }
  /* The corner decoration, and only the corner. */
  .curve-header .curve-field { left: auto; width: ${String(DECOR_WIDTH_PERCENT + 6)}%; }
${
  header === null
    ? ""
    : `  .curve-header::after {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: ${CURVE_HEADER_RULE_MM.toFixed(1)}mm;
    background: ${chrome.palette.accent};
    z-index: 2;
  }
  .curve-header .curve-mark { height: auto; max-height: ${(header.heightMm * 0.6).toFixed(1)}mm; width: auto; flex: none; }
  .curve-title { font-size: ${(header.heightMm * 0.46).toFixed(1)}pt; }`
}
  .curve-identity {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 3.5mm;
    min-width: 0;
  }
  .curve-name { min-width: 0; }
  .curve-title {
    margin: 0;
    font-weight: 700;
    line-height: 1.05;
    letter-spacing: -0.01em;
    color: ${chrome.palette.primary};
  }
  .curve-tagline {
    margin: 0.6mm 0 0;
    font-size: 7.5pt;
    font-style: italic;
    color: ${chrome.palette.accent};
  }
  .curve-contact {
    position: relative;
    z-index: 1;
    margin: 0 0 0 auto;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 0.9mm;
    font-size: 7.5pt;
    color: ${chrome.palette.text};
  }
  .curve-contact li { display: flex; align-items: center; gap: 2mm; }
  .curve-glyph { width: 3.4mm; height: 3.4mm; flex: none; }
  .curve-footer {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
    gap: 0.8mm;
    border-top: none;
    /* The badges sit above the base, never on it.
     *
     * In millimetres, **not** a percentage: CSS resolves percentage
     * padding against the containing block's *width* even on the block
     * axis, so 48% of a 186mm-wide band was 89mm of padding inside a
     * 26mm one — which pushed the badges clean out of the band. The base
     * height below is a percentage because that is an absolutely
     * positioned element's height, which does resolve against the height.
     */
    padding-top: 1.6mm;
    padding-bottom: ${footer === null ? "0" : ((footer.heightMm * FOOTER_BASE_PERCENT) / 100).toFixed(1)}mm;
  }
  .curve-footer .curve-field { top: auto; height: ${String(FOOTER_BASE_PERCENT)}%; }
${
  footer === null
    ? ""
    : `  .curve-footer::before {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 0.4mm;
    background: ${chrome.palette.accent};
    z-index: 2;
  }`
}
  .curve-badges {
    position: relative;
    z-index: 1;
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7mm;
  }
  /* A hairline between badges, never after the last — the design reads as
     three items in one strip rather than three separate marks. */
  .curve-badges li + li { border-left: 0.2mm solid ${withAlpha(chrome.palette.accent, 0.45)}; padding-left: 7mm; }
  .curve-badges li { display: flex; align-items: center; gap: 2mm; }
  .curve-badges b { display: block; font-size: 7.5pt; font-weight: 700; line-height: 1.15; color: ${chrome.palette.primary}; white-space: nowrap; }
  .curve-badges i { display: block; font-size: 7.5pt; font-style: normal; font-weight: 700; line-height: 1.15; color: ${chrome.palette.primary}; white-space: nowrap; }
  .curve-foot-contact { position: relative; z-index: 1; margin: 0; font-size: 7pt; color: ${chrome.palette.secondary}; }
  .curve-foot-note { position: relative; z-index: 1; margin: 0; font-size: 6.5pt; font-style: italic; color: ${chrome.palette.secondary}; }
`;
}

// -------------------------------------------------------- bold and elegant

/**
 * `BOLD` and `ELEGANT`: one structure, told apart by `designs.ts`.
 * `design-bands.tsx` writes the same elements in the same order.
 */
function designHeaderHtml(chrome: DocumentChrome, header: ChromeHeader, design: Design): string {
  const look = headerDesign(design, header.heightMm, chrome.palette);

  const marks = [header.logo, header.secondaryLogo]
    .filter((mark): mark is string => mark !== null)
    .map(
      (mark) =>
        `<span ${css(look.tile)}><img src="${escapeHtml(mark)}" alt="" ${css(look.mark)} /></span>`,
    )
    .join("");

  const rows = contactRows(header)
    .map(
      (row) => `<li ${css(look.row)}>
    ${discIcon(CONTACT_GLYPHS[row.glyph], look.disc, look.glyph, css(look.icon))}
    <span>${escapeHtml(row.value)}</span>
  </li>`,
    )
    .join("");

  return `<header class="doc-band doc-header" ${css(look.band)}>
  <div ${css(look.identity)}>
    ${marks === "" ? "" : `<div style="display:flex;align-items:center;gap:2mm;">${marks}</div>`}
    <div ${css(look.names)}>
      <p ${css(look.name)}>${escapeHtml(header.name)}</p>
      ${header.tagline === null ? "" : `<p ${css(look.tagline)}>${escapeHtml(header.tagline)}</p>`}
      ${
        header.registrationNumber === null
          ? ""
          : `<p ${css(look.registration)}>Reg. ${escapeHtml(header.registrationNumber)}</p>`
      }
    </div>
  </div>
  ${rows === "" ? "" : `<ul ${css(look.contact)}>${rows}</ul>`}
  ${look.rules.map((rule) => `<span ${css(rule)}></span>`).join("")}
</header>`;
}

function designFooterHtml(chrome: DocumentChrome, footer: ChromeFooter, design: Design): string {
  const look = footerDesign(design, chrome.palette);

  // Only what the laboratory wrote, as in every design.
  const claims = footer.lines
    .map(
      (line, index) =>
        `<li ${css(index === 0 ? look.claim : { ...look.claim, ...look.divider })}>${escapeHtml(line)}</li>`,
    )
    .join("");

  return `<footer class="doc-band doc-footer" ${css(look.band)}>
  ${look.rules.map((rule) => `<span ${css(rule)}></span>`).join("")}
  ${claims === "" ? "" : `<ul ${css(look.claims)}>${claims}</ul>`}
  ${footer.contact.length === 0 ? "" : `<p ${css(look.contact)}>${footer.contact.map(escapeHtml).join(" · ")}</p>`}
  ${footer.disclaimer === null ? "" : `<p ${css(look.note)}>${escapeHtml(oneLine(footer.disclaimer))}</p>`}
</footer>`;
}

/**
 * A white-on-colour icon, or whatever ink reads on the disc.
 *
 * The disc is drawn around the icon at the icon's own size, so nothing is
 * moved or scaled: Chromium drops a transformed path from the second page on
 * when the band holding it repeats, and the disc came out blank.
 */
function discIcon(path: string, disc: string, glyph: string, attributes: string): string {
  return `<svg viewBox="-5.143 -5.143 34.286 34.286" aria-hidden="true" ${attributes}>
      <circle cx="12" cy="12" r="17.143" fill="${escapeHtml(disc)}" />
      <path d="${path}" fill="${glyph}" />
    </svg>`;
}

/** A style attribute. The values are this software's and a checked colour. */
function css(style: Css): string {
  const body = Object.entries(style)
    .map(([key, value]) => `${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${value}`)
    .join(";");
  return `style="${escapeHtml(body)}"`;
}

// ------------------------------------------------------------ curve theme

/**
 * The designed header: a swept field, the mark, and an icon contact list
 * (docs/UI_IMPLEMENTATION_PLAN.md §AE).
 *
 * Every shape comes from `curve-theme.ts` and every colour from the
 * palette, so this function decides nothing — which is what lets
 * `chrome-bands.tsx` paint the same band on screen without the two drifting.
 *
 * The field is absolutely positioned behind the content and the content
 * sits above it, rather than the field being a background image: a
 * background cannot be given its own `preserveAspectRatio`, and the sweep
 * has to stretch to whatever band height the laboratory chose.
 */
function curveHeaderHtml(chrome: DocumentChrome, header: ChromeHeader): string {
  const ink = curveInk(chrome.palette);
  const rows = contactRows(header);

  const mark =
    header.logo === null
      ? ""
      : `<img class="curve-mark" src="${escapeHtml(header.logo)}" alt="" />`;

  const contact = rows
    .map(
      (row) => `<li>
    ${discIcon(CONTACT_GLYPHS[row.glyph], ink.disc, "#ffffff", 'class="curve-glyph"')}
    <span>${escapeHtml(row.value)}</span>
  </li>`,
    )
    .join("");

  return `<header class="doc-band doc-header curve-header">
  <svg class="curve-field" viewBox="${CURVE_HEADER_VIEWBOX}" preserveAspectRatio="none" aria-hidden="true">
    <!-- Sweep first, wedge over it: the teal is the larger shape and the
         deep wedge reads as its leading edge. Reversing these hides the
         wedge entirely, and the browser's mirror draws them in this same
         order — a difference here would be two different letterheads. -->
    <path d="${CURVE_HEADER_SWEEP}" fill="${escapeHtml(ink.sweep)}" />
    <path d="${CURVE_HEADER_FIELD}" fill="${escapeHtml(ink.field)}" />
  </svg>
  <div class="curve-identity">
    ${mark}
    <div class="curve-name">
      <p class="curve-title">${escapeHtml(header.name)}</p>
      ${header.tagline === null ? "" : `<p class="curve-tagline">${escapeHtml(header.tagline)}</p>`}
    </div>
  </div>
  ${contact === "" ? "" : `<ul class="curve-contact">${contact}</ul>`}
</header>`;
}

/**
 * The designed footer: an accreditation strip over a curved base.
 *
 * The strip draws **only the claims the laboratory wrote**. An
 * unconfigured laboratory gets the base and nothing on it, which is the
 * correct document — the design this came from carries NABL and ISO
 * badges, and shipping those as defaults would assert two accreditations
 * on behalf of every tenant that installs this software.
 */
function curveFooterHtml(chrome: DocumentChrome, footer: ChromeFooter): string {
  const ink = curveInk(chrome.palette);
  const strip = badges(footer);

  const marks = strip
    .map(
      (badge) => `<li>
    ${discIcon(BADGE_PATHS[badge.glyph], ink.disc, "#ffffff", 'class="curve-glyph"')}
    <span>
      <b>${escapeHtml(badge.lines[0])}</b>
      ${badge.lines[1] === "" ? "" : `<i>${escapeHtml(badge.lines[1])}</i>`}
    </span>
  </li>`,
    )
    .join("");

  const contact =
    footer.contact.length === 0
      ? ""
      : `<p class="curve-foot-contact">${footer.contact.map(escapeHtml).join(" · ")}</p>`;

  const disclaimer =
    footer.disclaimer === null
      ? ""
      : `<p class="curve-foot-note">${escapeHtml(oneLine(footer.disclaimer))}</p>`;

  return `<footer class="doc-band doc-footer curve-footer">
  <svg class="curve-field" viewBox="${CURVE_FOOTER_VIEWBOX}" preserveAspectRatio="none" aria-hidden="true">
    <!-- Sweep first, field over it — the same order as the header. -->
    <path d="${CURVE_FOOTER_SWEEP}" fill="${escapeHtml(ink.sweep)}" />
    <path d="${CURVE_FOOTER_FIELD}" fill="${escapeHtml(ink.field)}" />
  </svg>
  ${marks === "" ? "" : `<ul class="curve-badges">${marks}</ul>`}
  ${contact}
  ${disclaimer}
</footer>`;
}

/**
 * The motif behind the body.
 *
 * Fixed, so it repeats on every page, and `z-index: 0` with every band and
 * section above it — a watermark that painted over a reference range would
 * be worse than no watermark at all.
 */
/**
 * The frame that keeps every page's head and foot clear, opened and closed
 * around the document's own body (docs/UI_IMPLEMENTATION_PLAN.md §AF.3).
 *
 * Two functions rather than one wrapper because each document composes
 * its own body and nothing here should have to know the shape of a
 * report, a bill or a receipt.
 *
 * Both answer with nothing when nothing repeats, so a document that calls
 * them unconditionally is unchanged — which is how every other chrome
 * helper behaves.
 */
export function chromeFrameOpen(chrome: DocumentChrome): string {
  if (!framed(chrome)) return "";

  // The spacer rows carry no content: their height is the whole point,
  // and `thead` / `tfoot` are what make a printing engine repeat them.
  return `<table class="doc-frame">
  <thead><tr><td></td></tr></thead>
  <tfoot><tr><td></td></tr></tfoot>
  <tbody><tr><td class="doc-frame-body"><div class="doc-frame-start"></div>`;
}

export function chromeFrameClose(chrome: DocumentChrome): string {
  if (!framed(chrome)) return "";
  return `</td></tr></tbody></table>`;
}

export function chromePageImageHtml(chrome: DocumentChrome): string {
  if (chrome.pageImage === null) return "";

  // `position: fixed`, so a printing engine paints it on **every** page —
  // the same mechanism a repeating band uses. Full bleed: the artwork was
  // designed as the page, so it is not inset by the document's margins.
  return `<img class="doc-page-image" src="${escapeHtml(chrome.pageImage)}" alt="" />`;
}

export function chromeWatermarkHtml(chrome: DocumentChrome): string {
  if (!chrome.body.showWatermark) return "";

  return `<svg class="doc-motif" viewBox="${WATERMARK_VIEWBOX}" aria-hidden="true">
  <path d="${WATERMARK_PATH}" fill="none" stroke="${escapeHtml(chrome.palette.accent)}" stroke-width="1.6" />
</svg>`;
}

// ---------------------------------------------------------------- helpers

/** One decimal place is the precision the column stores. */
function mm(value: number): string {
  return `${value.toFixed(1)}mm`;
}

function fitCss(fit: ImageFit): string {
  return fit === "COVER" ? "cover" : fit === "FILL" ? "fill" : "contain";
}

function textAlign(align: Alignment): string {
  return align === "LEFT" ? "left" : align === "RIGHT" ? "right" : "center";
}

function objectPosition(align: Alignment): string {
  return `${textAlign(align)} center`;
}

function alignmentCss(align: Alignment, axis: "content" | "items" = "content"): string {
  const value = align === "LEFT" ? "flex-start" : align === "RIGHT" ? "flex-end" : "center";
  return axis === "items" ? `align-items: ${value};` : `justify-content: ${value};`;
}

/**
 * An address on one line, for a band whose height is fixed.
 *
 * A multi-line address in a 24mm header pushes the contact row out of the
 * band and into the body. The text is the laboratory's; the shape is the
 * band's.
 */
function oneLine(value: string): string {
  return value.replace(/\s*\n\s*/g, ", ").trim();
}
