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
  render(html: string): Promise<Buffer>;
}

/** The injection token. An interface does not survive to runtime. */
export const PDF_RENDERER = Symbol("PDF_RENDERER");
