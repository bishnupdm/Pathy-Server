/**
 * The vocabulary of a document template
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD).
 *
 * Every one of these is a CHECK constraint in the migration as well as a
 * union here, for the reason every other status list in this schema is: a
 * value the database refuses cannot be written by a service that forgot to
 * validate it.
 */

/**
 * The three documents a laboratory issues.
 *
 * Three, not one with variations. A report is A4, clinical, versioned and
 * signed by a pathologist; a bill is financial and reissued rather than
 * amended; a receipt acknowledges one payment against one invoice. They
 * share a letterhead and nothing else — which is exactly what
 * `bill-document.ts` already says about the first two, and the reason this
 * list is a discriminator rather than a flag.
 */
export const DOCUMENT_TYPES = ["REPORT", "INVOICE", "RECEIPT"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/**
 * How the head of a document is produced.
 *
 * `UPLOAD` is artwork the laboratory already has — a designer's letterhead,
 * scanned or exported. `BUILT` composes one from the branding: logo, name,
 * tagline, contact block. `NONE` is the laboratory that prints on
 * pre-printed stationery and wants the space left empty.
 *
 * The third is not an oversight and must not be removed: a lab feeding
 * pre-printed sheets through the printer needs the header height reserved
 * and nothing drawn in it, and "upload a blank image" is not an answer.
 *
 * `FULL_PAGE` is the fourth, and it is a **page**, not a band: one A4
 * image carrying head, watermark and foot together, painted behind the
 * whole sheet. A laboratory that already has designed artwork should not
 * have to cut it in half to use it. Under it the band heights stop being
 * places to draw and become places to keep clear — see
 * `A4_ASPECT` for what such an image is checked against.
 *
 * Only `header_mode` takes it. The footer has no separate say once the
 * artwork covers the page, and a second mode to keep in step with the
 * first would be a second place to ask what this document looks like.
 */
export const CHROME_MODES = ["NONE", "BUILT", "UPLOAD", "FULL_PAGE"] as const;
export type ChromeMode = (typeof CHROME_MODES)[number];

/** The header a laboratory designed here, which a letterhead covers. */
export const DESIGN_HEADER_MODES = ["NONE", "BUILT", "UPLOAD"] as const;
export type DesignHeaderMode = (typeof DESIGN_HEADER_MODES)[number];

/** How an uploaded header or footer image fills the band reserved for it. */
export const IMAGE_FITS = ["CONTAIN", "COVER", "FILL"] as const;
export type ImageFit = (typeof IMAGE_FITS)[number];

export const ALIGNMENTS = ["LEFT", "CENTER", "RIGHT"] as const;
export type Alignment = (typeof ALIGNMENTS)[number];

/** Where the logo sits relative to the typeset identity, in `BUILT` mode. */
export const HEADER_LAYOUTS = ["LOGO_LEFT", "LOGO_CENTER", "LOGO_RIGHT"] as const;
export type HeaderLayout = (typeof HEADER_LAYOUTS)[number];

/**
 * How a `BUILT` band is composed.
 *
 * `CLASSIC` is the typeset block §AD shipped — a mark beside a stack of
 * lines. `CURVE` is the designed letterhead: a coloured band with a swept
 * edge, the mark at the left, an icon contact list at the right, and an
 * accreditation strip along the foot. `BOLD` sets everything on a solid
 * band and `ELEGANT` centres it between fine lines (`designs.ts`).
 *
 * A theme is a **layout**, never a palette. The colours and the band
 * heights are columns of their own, and a theme that carried its own would
 * be a second place to ask what colour this laboratory prints in.
 */
export const DOCUMENT_THEMES = ["CLASSIC", "CURVE", "BOLD", "ELEGANT"] as const;
export type DocumentTheme = (typeof DOCUMENT_THEMES)[number];

export const PAGE_SIZES = ["A4", "A5"] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

/**
 * The size a report's results print in, in pixels. Its other sizes, such as the
 * headings, move with it. The head and the foot do not: they are fitted to bands
 * measured in millimetres.
 *
 * `usual` is what every report was before there was a choice: 9.5pt.
 */
export const TEXT_SIZE_PX = { min: 10, max: 18, usual: 12.7 } as const;

/**
 * Where the patient's block stops growing. Its three columns fill an A5 page
 * already, and past 16px on A4 a long name prints over the dates.
 *
 * Both are mirrored in the browser's `features/document-templates/types.ts`,
 * under test.
 */
export const TEXT_BLOCK_MAX_PX = { A4: 16, A5: 12.7 } as const;

/**
 * The fonts a document may be set in.
 *
 * A closed list, and every one of them is a stack of families that are
 * already on the machine. **Nothing here is fetched.** `ChromiumPdfRenderer`
 * renders with networking off and `ReportHtmlService` loads nothing, and a
 * web font would quietly make a document's appearance depend on a host
 * being up — the one property that rendering was built to not have.
 *
 * The practical consequence is that this list is short and will stay short.
 * A laboratory wanting its brand typeface is asking for an embedded font
 * file, which is a different feature with its own licensing question.
 */
export const DOCUMENT_FONTS = ["HELVETICA", "ARIAL", "TIMES", "GEORGIA", "SYSTEM"] as const;
export type DocumentFont = (typeof DOCUMENT_FONTS)[number];

export const FONT_STACKS: Record<DocumentFont, string> = {
  HELVETICA: `"Helvetica Neue", Helvetica, Arial, sans-serif`,
  ARIAL: `Arial, "Helvetica Neue", Helvetica, sans-serif`,
  TIMES: `"Times New Roman", Times, Georgia, serif`,
  GEORGIA: `Georgia, "Times New Roman", Times, serif`,
  SYSTEM: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`,
};

/**
 * A colour, as this system stores one: `#rrggbb`, lower case.
 *
 * Narrow on purpose. The value is interpolated into a stylesheet that a
 * browser renders, and the set of strings CSS will accept there includes
 * several that are not colours at all. Six hex digits cannot be anything
 * else, which is why the CHECK in the migration says the same thing.
 */
export const HEX_COLOR = /^#[0-9a-f]{6}$/;

/**
 * The geometry a laboratory may ask for, in millimetres.
 *
 * Bounded at both ends because both ends are failures a preview does not
 * make obvious: a 2mm header cannot hold a logo, and a 90mm one leaves a
 * report with no room for results on the first page. The floor is 0 only
 * for a band that is switched off entirely.
 */
export const BAND_HEIGHT_MM = { min: 0, max: 80 } as const;

/** A letterhead's clear space: a band and a margin together. */
export const LETTERHEAD_SPACE_MM = { min: 0, max: 120 } as const;

/**
 * What `CURVE` prints in when the laboratory has chosen nothing.
 *
 * A deep navy for the name and headings, a teal accent for the band, the
 * icon discs and the badge rules. Both are overridden the moment a
 * laboratory sets its own, which is the whole point of the theme being a
 * layout rather than a look.
 */
export const CURVE_DEFAULT_PRIMARY = "#0f3c4c";
export const CURVE_DEFAULT_ACCENT = "#17b3a3";
export const MARGIN_MM = { min: 3, max: 40 } as const;

/**
 * What a full-page letterhead is measured against.
 *
 * A4 is 210 × 297, so a portrait page is 0.7071 wide for every 1 tall. The
 * tolerance is deliberately loose: artwork exported at 1240 × 1754 or
 * 2480 × 3508 lands within a fraction of a percent, while a slide, a logo
 * or a landscape scan does not come close. Refusing those early is kinder
 * than letting a laboratory discover the stretch on paper.
 */
export const A4_ASPECT = 210 / 297;
export const A4_ASPECT_TOLERANCE = 0.03;
