import type { ChromeFooter, ChromeHeader, ChromePalette } from "./document-chrome.js";

/**
 * The designed letterhead, as geometry both renderers agree on
 * (docs/UI_IMPLEMENTATION_PLAN.md §AE).
 *
 * ## Why the shapes live here and not in either renderer
 *
 * `CURVE` is a drawing: a swept band across the head, discs behind the
 * contact icons, a strip of accreditation badges and a curved base at the
 * foot. The server paints it into a PDF and the browser paints it onto a
 * screen, and the two must agree to the millimetre — the whole safety
 * argument for having two renderers is that **neither composes anything**.
 *
 * So the shapes are computed once, here, as plain data: path strings,
 * percentages, viewBoxes. Each renderer turns them into its own markup and
 * decides nothing. A curve the server sweeps at 62% and the browser at 58%
 * is a preview that lies, and it is the kind of difference nobody notices
 * until a laboratory holds the paper.
 *
 * ## Nothing here reads a colour
 *
 * Every shape is returned uncoloured. The palette is applied at the point
 * of painting, because a laboratory that sets its accent expects the curve,
 * the discs and the badge rules to move together — and a geometry module
 * that baked in a fill would be a second place to ask what colour this
 * laboratory prints in.
 */

/**
 * The header's swept edge.
 *
 * Drawn in a 0–100 × 0–100 viewBox with `preserveAspectRatio="none"`, so it
 * stretches to whatever band height the laboratory chose without the maths
 * having to know what that is. Two paths: the solid field, and a lighter
 * sweep over it that gives the band its depth.
 */
export const CURVE_HEADER_VIEWBOX = "0 0 100 100";

/**
 * How much of the band's width the corner decoration may occupy.
 *
 * Content is padded away from it by the same amount, and **the two move
 * together**. The first version of this swept across the right half of the
 * band and the contact column landed on top of it — a laboratory's own
 * address printed illegibly on its own letterhead. Raising this without
 * raising the padding puts the text back under the artwork.
 */
export const DECOR_WIDTH_PERCENT = 24;

/** The teal sweep — the larger shape, filling the corner. */
export const CURVE_HEADER_SWEEP = "M100,0 L100,100 L62,100 C78,70 86,38 84,0 Z";

/** The deep wedge along its leading edge. */
export const CURVE_HEADER_FIELD = "M100,0 L100,26 C86,44 78,70 74,100 L62,100 C78,70 86,38 84,0 Z";

/** The rule along the bottom of the header band. */
export const CURVE_HEADER_RULE_MM = 0.9;

/**
 * The footer's curved base.
 *
 * Mirrored from the header so the page reads as one design rather than two
 * — the sweep rises from the left where the header's falls to it.
 */
export const CURVE_FOOTER_VIEWBOX = "0 0 100 100";

/**
 * How much of the footer band the curved base takes, from the bottom.
 *
 * The badges sit in what is left. The first version drew the curve across
 * the whole band and the badge text was swallowed by it — the same defect
 * as the header's, at the other end of the page.
 */
export const FOOTER_BASE_PERCENT = 48;

export const CURVE_FOOTER_FIELD = "M0,100 L100,100 L100,16 C68,40 30,48 0,36 Z";

export const CURVE_FOOTER_SWEEP = "M0,100 L100,100 L100,42 C70,60 32,66 0,56 Z";

/**
 * The four facts the header's contact column lists, in print order.
 *
 * Phone, email, address, website — the order the design shows and the
 * order a reader scans for. Each is paired with the glyph that labels it,
 * because an icon list with a missing glyph reads as a bullet that failed
 * to load.
 */
export type ContactGlyph = "PHONE" | "EMAIL" | "PLACE" | "WEB";

export interface ContactRow {
  glyph: ContactGlyph;
  value: string;
}

/**
 * Pair the resolved contact strings with their glyphs.
 *
 * `ChromeHeader.contact` arrives already filtered to what the laboratory
 * configured and the template shows, in that order — so this walks the
 * glyphs alongside it rather than re-deciding what is present. A laboratory
 * with no website gets three rows and three glyphs, never four with a gap.
 * `contactKinds` says which is which; position is only the fallback, for a
 * version stored before it existed.
 */
export function contactRows(header: ChromeHeader): ContactRow[] {
  const glyphs: ContactGlyph[] = ["PHONE", "EMAIL", "PLACE", "WEB"];

  return header.contact.map((value, index) => ({
    glyph: header.contactKinds?.[index] ?? glyphs[index] ?? "WEB",
    value,
  }));
}

/**
 * The glyph paths, in a 24 × 24 box.
 *
 * Drawn rather than fetched: an icon font is a network dependency, and
 * `ChromiumPdfRenderer` renders with networking off precisely so a document
 * cannot depend on a host being up.
 */
export const CONTACT_GLYPHS: Record<ContactGlyph, string> = {
  PHONE:
    "M6.6 10.8c1.4 2.8 3.8 5.2 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.2.4 2.4.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z",
  EMAIL:
    "M4 5h16c.6 0 1 .4 1 1v12c0 .6-.4 1-1 1H4c-.6 0-1-.4-1-1V6c0-.6.4-1 1-1zm8 7.2L5.2 7h13.6L12 12.2z",
  PLACE:
    "M12 2c3.9 0 7 3.1 7 7 0 5.2-7 13-7 13S5 14.2 5 9c0-3.9 3.1-7 7-7zm0 9.5A2.5 2.5 0 1 0 12 6.5a2.5 2.5 0 0 0 0 5z",
  WEB: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.9 9h-3a15.6 15.6 0 0 0-1.2-5.4A8 8 0 0 1 18.9 11zM12 4.2c.8 1.2 1.6 3.4 1.8 6.8h-3.6c.2-3.4 1-5.6 1.8-6.8zM5.1 11a8 8 0 0 1 4.2-5.4A15.6 15.6 0 0 0 8.1 11h-3zm0 2h3a15.6 15.6 0 0 0 1.2 5.4A8 8 0 0 1 5.1 13zm6.9 6.8c-.8-1.2-1.6-3.4-1.8-6.8h3.6c-.2 3.4-1 5.6-1.8 6.8zm2.7-1.4a15.6 15.6 0 0 0 1.2-5.4h3a8 8 0 0 1-4.2 5.4z",
};

/**
 * The three badge slots along the foot, in print order.
 *
 * `ChromeFooter.lines` is already filtered to the claims the laboratory
 * wrote (`DocumentTemplatesService.snapshotOf`), so an unconfigured
 * laboratory produces an empty list and the strip draws nothing. That is
 * the whole of "this software asserts no accreditation on anybody's
 * behalf": there is no code path that invents one.
 */
export const BADGE_GLYPHS = ["CHECK", "AWARD", "PULSE"] as const;
export type BadgeGlyph = (typeof BADGE_GLYPHS)[number];

export const BADGE_PATHS: Record<BadgeGlyph, string> = {
  CHECK:
    "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.3 14.1L6.5 11.9l1.6-1.6 2.6 2.6 5.2-5.2 1.6 1.6-6.8 6.8z",
  AWARD:
    "M12 2a6 6 0 1 1 0 12 6 6 0 0 1 0-12zm0 2.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6zM8 15.3l-1.4 6.4L12 19l5.4 2.7-1.4-6.4a8 8 0 0 1-8 0z",
  PULSE:
    "M12 21S3 14.4 3 8.8A4.8 4.8 0 0 1 12 6a4.8 4.8 0 0 1 9 2.8C21 14.4 12 21 12 21zm-5.6-9.6h3l1.3-2.6 2 4.6 1.4-2h3",
};

/** What a badge slot shows: the glyph, and the two lines beside it. */
export interface Badge {
  glyph: BadgeGlyph;
  /** The claim, as the laboratory wrote it. Wrapped onto two lines. */
  lines: [string, string];
}

/**
 * Split the configured claims into badges.
 *
 * The design sets each badge over two lines — "NABL Accredited /
 * Laboratory", "ISO 15189:2012 / Certified". Splitting on the **last**
 * space rather than the middle keeps the qualifier on the second line,
 * which is how every example in the design reads. A single word takes the
 * first line and leaves the second empty rather than being hyphenated.
 */
export function badges(footer: ChromeFooter): Badge[] {
  return footer.lines.slice(0, BADGE_GLYPHS.length).map((line, index) => {
    const split = line.lastIndexOf(" ");
    const lines: [string, string] =
      split === -1 ? [line, ""] : [line.slice(0, split), line.slice(split + 1)];

    return { glyph: BADGE_GLYPHS[index] ?? "CHECK", lines };
  });
}

/**
 * A translucent form of the accent, for the field behind the sweep.
 *
 * Returned as an `rgb(...)` with alpha rather than a blend, so a laboratory
 * that picks a near-white accent still gets a band it can see the edge of.
 */
export function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  const r = Number.parseInt(value.slice(0, 2), 16);
  const g = Number.parseInt(value.slice(2, 4), 16);
  const b = Number.parseInt(value.slice(4, 6), 16);

  // A malformed colour cannot reach here — a CHECK constraint and a DTO
  // both refuse anything that is not six hex digits — but a NaN would
  // paint nothing at all, so it falls back to the ink rather than vanishing.
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return hex;

  return `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${String(alpha)})`;
}

/** The watermark motif behind the body — hexagons in the accent, very faint. */
export const WATERMARK_VIEWBOX = "0 0 120 120";

export const WATERMARK_PATH =
  "M60 8 L95 28 L95 68 L60 88 L25 68 L25 28 Z M60 28 L78 38 L78 58 L60 68 L42 58 L42 38 Z";

/** The ink a `CURVE` band paints with, derived once from the palette. */
export interface CurveInk {
  field: string;
  sweep: string;
  rule: string;
  name: string;
  value: string;
  disc: string;
}

export function curveInk(palette: ChromePalette): CurveInk {
  return {
    field: palette.primary,
    sweep: withAlpha(palette.accent, 0.92),
    rule: palette.accent,
    name: palette.primary,
    value: palette.text,
    disc: palette.accent,
  };
}
