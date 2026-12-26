/**
 * HTML to PDF (docs/PHASES.md Phase 12.1).
 *
 * One interface, for the same reason `StorageProvider` is one: the engine
 * is an implementation detail of rendering, and nothing that produces a
 * report should have to know which browser is installed or whether one is
 * installed at all.
 *
 * It takes **complete, self-contained HTML** — every image inlined, no
 * scripts, no network. An implementation is entitled to render with
 * networking disabled, and `ReportHtmlService` produces documents that need
 * none.
 */
export interface PdfRenderer {
  render(html: string, options?: PdfRenderOptions): Promise<Buffer>;
}

/**
 * The one thing a document cannot say for itself.
 *
 * Chromium implements `counter(page)` only inside `@page` margin boxes,
 * which it does not implement either — so "Page 2 of 5" cannot be composed
 * in the HTML however the stylesheet is written. It is the single reason
 * this interface takes options at all, and it is deliberately narrow: an
 * engine draws the number, and the document still decides everything else.
 *
 * `document-chrome.html.ts` reserves the strip it is drawn into
 * (`PAGE_NUMBER_STRIP_MM`), so the two cannot disagree about where the foot
 * of the page ends.
 */
export interface PdfRenderOptions {
  pageNumbers?: {
    /** The same stack the document is set in, so the strip matches it. */
    fontStack: string;
    /** The document's secondary ink. */
    color: string;
    /** Left and right insets, matching the document's own page margins. */
    insetMm: number;
    /** Up from the paper's edge. Left out, the strip is at the very foot. */
    bottomMm?: number;
  };
}

/** The injection token. An interface does not survive to runtime. */
export const PDF_RENDERER = Symbol("PDF_RENDERER");
