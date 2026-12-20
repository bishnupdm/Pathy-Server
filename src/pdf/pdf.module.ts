import { Module } from "@nestjs/common";

import { ChromiumPdfRenderer } from "./chromium-pdf.renderer.js";
import { PDF_RENDERER } from "./pdf-renderer.js";

/**
 * HTML to PDF, for whoever needs it
 * (docs/PHASES.md Phase 12.1, docs/UI_IMPLEMENTATION_PLAN.md §T.5).
 *
 * ## Why this is not part of `ReportsModule` any more
 *
 * It was, because reports were the only thing that rendered. §T.5 added a
 * second document — the bill — and the alternatives were both wrong:
 * `BillingModule` importing `ReportsModule` would make billing depend on
 * the clinical module to print a receipt, and a second renderer binding
 * would mean two Chromium instances competing for memory on a machine
 * sized for one.
 *
 * So the renderer sits where `FilesService` sits: infrastructure that
 * several modules use and none owns. **One browser, launched once**, which
 * is the property `ChromiumPdfRenderer` was built around and which a second
 * binding would quietly destroy.
 *
 * The engine stays an implementation detail. `PDF_RENDERER` resolves to
 * Chromium today; a different engine is a different binding here and
 * nothing that produces a document would know.
 */
@Module({
  providers: [ChromiumPdfRenderer, { provide: PDF_RENDERER, useExisting: ChromiumPdfRenderer }],
  exports: [PDF_RENDERER],
})
export class PdfModule {}
