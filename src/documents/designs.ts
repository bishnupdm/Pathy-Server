import type { ChromePalette } from "./document-chrome.js";

/**
 * The `BOLD` and `ELEGANT` designs, as styles both renderers apply
 * (docs/UI_IMPLEMENTATION_PLAN.md §AE.12).
 *
 * **The server and the browser hold this same file**, apart from the import
 * line, and `designs.test.ts` fails when they differ. The two designs share
 * one structure — marks, name, contact rows, lines — and only these styles
 * tell them apart, so neither renderer has anything to decide. A third is an
 * entry here and a thumbnail, not a third set of markup.
 */
export type Design = "BOLD" | "ELEGANT";

export function isDesign(theme: string): theme is Design {
  return theme === "BOLD" || theme === "ELEGANT";
}

/** Camel-case CSS properties. Strings only, so both sides print them alike. */
export type Css = Record<string, string>;

export interface HeaderDesign {
  band: Css;
  /** The marks and the name, together. */
  identity: Css;
  /** What each mark stands on. */
  tile: Css;
  mark: Css;
  names: Css;
  name: Css;
  tagline: Css;
  registration: Css;
  contact: Css;
  row: Css;
  icon: Css;
  /** The disc behind a contact icon, and the icon on it. */
  disc: string;
  glyph: string;
  /** Lines and bars, drawn over the band. */
  rules: readonly Css[];
}

export interface FooterDesign {
  band: Css;
  claims: Css;
  claim: Css;
  /** Added to every claim but the first. */
  divider: Css;
  contact: Css;
  note: Css;
  rules: readonly Css[];
}

const EDGE: Css = { position: "absolute", left: "0", right: "0", zIndex: "2" };

/** Browsers leave a background out of a print unless told not to. */
const PRINTED: Css = { printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" };

const CONTENT: Css = { position: "relative", zIndex: "1", margin: "0", padding: "0" };

export function headerDesign(
  design: Design,
  heightMm: number,
  palette: ChromePalette,
): HeaderDesign {
  if (design === "BOLD") {
    const ink = inkOn(palette.primary);

    return {
      band: {
        ...PRINTED,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "6mm",
        padding: "0 6mm 1.8mm",
        borderBottom: "none",
        overflow: "hidden",
        color: ink,
        background: palette.primary,
      },
      identity: { ...CONTENT, display: "flex", alignItems: "center", gap: "4mm", minWidth: "0" },
      // White, whatever the band is: a logo is drawn for paper.
      tile: {
        ...PRINTED,
        display: "flex",
        flex: "none",
        padding: "1.5mm",
        borderRadius: "1.5mm",
        background: "#ffffff",
      },
      mark: { display: "block", width: "auto", height: mm(heightMm * 0.44) },
      names: { minWidth: "0", textAlign: "left" },
      name: {
        margin: "0",
        fontSize: pt(heightMm * 0.47),
        fontWeight: "700",
        lineHeight: "1.1",
        color: ink,
      },
      tagline: { margin: "0.8mm 0 0", fontSize: "8pt", color: ink, opacity: "0.85" },
      registration: { margin: "0.6mm 0 0", fontSize: "7pt", color: ink, opacity: "0.85" },
      contact: {
        ...CONTENT,
        listStyle: "none",
        display: "flex",
        flexDirection: "column",
        gap: "1mm",
        maxWidth: "42%",
        fontSize: "7.5pt",
        textAlign: "left",
        color: ink,
      },
      row: { display: "flex", alignItems: "center", gap: "2mm" },
      icon: { width: "3.6mm", height: "3.6mm", flex: "none" },
      disc: palette.accent,
      glyph: inkOn(palette.accent),
      rules: [{ ...EDGE, ...PRINTED, bottom: "0", height: "1.8mm", background: palette.accent }],
    };
  }

  return {
    band: {
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      gap: "0.8mm",
      padding: "0 0 2.6mm",
      borderBottom: "none",
      overflow: "hidden",
      textAlign: "center",
    },
    identity: {
      ...CONTENT,
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: "0.6mm",
      maxWidth: "100%",
    },
    tile: { display: "inline-flex", flex: "none", margin: "0 1.5mm" },
    // What the words leave, with every line of them in use: an A5 header
    // holds a small mark, a taller one a larger.
    mark: {
      display: "block",
      width: "auto",
      height: mm(Math.min(Math.max(heightMm - 22, 5), heightMm * 0.34)),
    },
    names: { minWidth: "0", textAlign: "center" },
    name: {
      margin: "0",
      fontSize: pt(heightMm * 0.43),
      fontWeight: "600",
      lineHeight: "1.1",
      letterSpacing: "0.06em",
      color: palette.primary,
    },
    tagline: {
      margin: "0.3mm 0 0",
      fontSize: "8pt",
      lineHeight: "1.2",
      fontStyle: "italic",
      color: palette.secondary,
    },
    registration: {
      margin: "0.2mm 0 0",
      fontSize: "7pt",
      lineHeight: "1.2",
      color: palette.secondary,
    },
    contact: {
      ...CONTENT,
      listStyle: "none",
      display: "flex",
      flexWrap: "wrap",
      justifyContent: "center",
      gap: "0.4mm 4.5mm",
      fontSize: "7.5pt",
      lineHeight: "1.2",
      color: palette.text,
    },
    row: { display: "flex", alignItems: "center", gap: "1.4mm" },
    icon: { width: "3mm", height: "3mm", flex: "none" },
    disc: palette.accent,
    glyph: inkOn(palette.accent),
    // Thick over thin, as on engraved stationery. The footer turns them over.
    rules: [
      { ...EDGE, ...PRINTED, bottom: "1mm", height: "0.7mm", background: palette.primary },
      { ...EDGE, ...PRINTED, bottom: "0", height: "0.5mm", background: palette.accent },
    ],
  };
}

export function footerDesign(design: Design, palette: ChromePalette): FooterDesign {
  const shared = {
    claims: {
      ...CONTENT,
      listStyle: "none",
      display: "flex",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "center",
      gap: "0.8mm 5mm",
    },
    claim: { fontSize: "7.5pt", fontWeight: "700", lineHeight: "1.2", color: palette.primary },
    contact: { ...CONTENT, fontSize: "7pt", color: palette.secondary },
    note: { ...CONTENT, fontSize: "6.5pt", fontStyle: "italic", color: palette.secondary },
  } satisfies Partial<FooterDesign>;

  const band: Css = {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "1mm",
    borderTop: "none",
    overflow: "hidden",
    textAlign: "center",
  };

  if (design === "BOLD") {
    return {
      ...shared,
      band: { ...band, padding: "0 4mm 6mm" },
      divider: { borderLeft: `0.4mm solid ${palette.accent}`, paddingLeft: "5mm" },
      rules: [
        { ...EDGE, ...PRINTED, bottom: "0", height: "4mm", background: palette.primary },
        { ...EDGE, ...PRINTED, bottom: "4mm", height: "1mm", background: palette.accent },
      ],
    };
  }

  return {
    ...shared,
    band: { ...band, padding: "2.4mm 0 0" },
    claim: { ...shared.claim, fontWeight: "600", letterSpacing: "0.03em" },
    divider: { borderLeft: `0.2mm solid ${palette.accent}`, paddingLeft: "5mm" },
    rules: [
      { ...EDGE, ...PRINTED, top: "0", height: "0.5mm", background: palette.accent },
      { ...EDGE, ...PRINTED, top: "1mm", height: "0.7mm", background: palette.primary },
    ],
  };
}

/**
 * Black or white, whichever can be read on this colour.
 *
 * A laboratory may choose a pale main colour, and white type on it would
 * vanish from its own letterhead. The channel weights are WCAG's.
 */
export function inkOn(hex: string): "#ffffff" | "#16181d" {
  const channel = (from: number): number => {
    const value = Number.parseInt(hex.slice(from, from + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance > 0.19 ? "#16181d" : "#ffffff";
}

function mm(value: number): string {
  return `${value.toFixed(1)}mm`;
}

function pt(value: number): string {
  return `${value.toFixed(1)}pt`;
}
