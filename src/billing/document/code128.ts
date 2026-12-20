/*
 * ────────────────────────────────────────────────────────────────────────
 * A VERBATIM MIRROR of `labman-web/src/lib/barcode.ts`.
 *
 * Everything below this header is that file, byte for byte. It was copied
 * by a script and must only ever be re-copied, never edited here — a
 * transcription slip in `PATTERNS` produces a barcode that looks correct
 * and scans as a different number, which is the one defect in this file
 * nobody would notice by looking.
 *
 * `test/bill-document.spec.ts` reads both files and fails if they drift,
 * so "if one moves, both do" is enforced rather than merely requested —
 * the same arrangement `specimen-plan.tsx` has with `groupForCollection`.
 *
 * ## Why a copy exists at all
 *
 * The bill is rendered on the server (§T.5) and the labels in the browser,
 * and the two projects are separate top-level workspaces that `AGENTS.md`
 * forbids restructuring to share code. A third package would be that
 * restructure. So: one encoder, written once, mirrored under test.
 * ────────────────────────────────────────────────────────────────────────
 */

/**
 * Code 128-B encoding, for sample labels (docs/PHASES.md §16, Phase 10.1).
 *
 * Written rather than installed. The whole of Code 128-B is a lookup table
 * and a weighted checksum, and a dependency for it would be a supply-chain
 * surface in exchange for about eighty lines.
 *
 * ## Why subset B
 *
 * A sample barcode is its business number — `S-2026-000123` — which is
 * uppercase letters, digits and a hyphen. Subset B covers ASCII 32–127, so
 * it encodes that alphabet with no shifts and no mode switching. Subset C
 * would pack the digits two to a symbol and print narrower, at the cost of
 * switching modes mid-code; the barcode is already comfortable at label
 * width, so the simpler encoding is the better trade.
 *
 * ## What a caller gets back
 *
 * An array of module widths, alternating **bar, space, bar, space…** and
 * always starting with a bar. Each value is 1–4 modules. Rendering is the
 * caller's problem, which keeps this file free of anything visual and
 * testable on its own.
 */

/**
 * The 107 Code 128 symbol patterns, as their module widths.
 *
 * Index is the symbol value. Each entry is six widths — bar, space, bar,
 * space, bar, space — totalling 11 modules, except the stop pattern which
 * carries a seventh bar and totals 13.
 *
 * This table is the specification; it is not derived from anything and must
 * not be "tidied". `barcode.test.ts` asserts every printable symbol encodes
 * to a distinct pattern, which is what catches a transcription error here —
 * two entries accidentally made identical would let two different barcodes
 * scan the same.
 */
const PATTERNS: readonly string[] = [
  "212222",
  "222122",
  "222221",
  "121223",
  "121322",
  "131222",
  "122213",
  "122312",
  "132212",
  "221213",
  "221312",
  "231212",
  "112232",
  "122132",
  "122231",
  "113222",
  "123122",
  "123221",
  "223211",
  "221132",
  "221231",
  "213212",
  "223112",
  "312131",
  "311222",
  "321122",
  "321221",
  "312212",
  "322112",
  "322211",
  "212123",
  "212321",
  "232121",
  "111323",
  "131123",
  "131321",
  "112313",
  "132113",
  "132311",
  "211313",
  "231113",
  "231311",
  "112133",
  "112331",
  "132131",
  "113123",
  "113321",
  "133121",
  "313121",
  "211331",
  "231131",
  "213113",
  "213311",
  "213131",
  "311123",
  "311321",
  "331121",
  "312113",
  "312311",
  "332111",
  "314111",
  "221411",
  "431111",
  "111224",
  "111422",
  "121124",
  "121421",
  "141122",
  "141221",
  "112214",
  "112412",
  "122114",
  "122411",
  "142112",
  "142211",
  "241211",
  "221114",
  "413111",
  "241112",
  "134111",
  "111242",
  "121142",
  "121241",
  "114212",
  "124112",
  "124211",
  "411212",
  "421112",
  "421211",
  "212141",
  "214121",
  "412121",
  "111143",
  "111341",
  "131141",
  "114113",
  "114311",
  "411113",
  "411311",
  "113141",
  "114131",
  "311141",
  "411131",
  "211412",
  "211214",
  "211232",
  "2331112",
];

/** Symbol value that opens a subset-B code. */
export const START_B = 104;

/** Symbol value that closes any code. */
export const STOP = 106;

/** The checksum is taken modulo this. */
const MODULUS = 103;

/** Subset B maps ASCII 32–127 onto symbol values 0–95. */
const ASCII_OFFSET = 32;
const MIN_CODE = 32;
const MAX_CODE = 127;

/**
 * Quiet zone either side, in modules.
 *
 * Ten is the specification's minimum. Without it a scanner has no way to
 * find the edge of the code, and a barcode printed hard against a label
 * border is the classic reason a label "sometimes" reads.
 */
export const QUIET_ZONE_MODULES = 10;

/** Thrown for a value subset B cannot represent. */
export class BarcodeError extends Error {}

/**
 * The symbol values for `value`, including start, checksum and stop.
 *
 * Exported for the test, which asserts the checksum against a hand-computed
 * example rather than trusting the implementation to check itself.
 */
export function code128bSymbols(value: string): number[] {
  if (value.length === 0) throw new BarcodeError("A barcode needs a value.");

  const data: number[] = [];

  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;

    if (code < MIN_CODE || code > MAX_CODE) {
      throw new BarcodeError(
        `"${character}" cannot be encoded in Code 128-B, which covers ASCII 32 to 127.`,
      );
    }

    data.push(code - ASCII_OFFSET);
  }

  /*
   * The checksum is a position-weighted sum: the start symbol counts once,
   * then each data symbol is multiplied by its 1-based position. Getting the
   * weighting wrong produces a barcode that looks right and scans as
   * nothing, which is why the test computes one by hand.
   */
  let checksum = START_B;
  data.forEach((symbol, index) => {
    checksum += symbol * (index + 1);
  });

  return [START_B, ...data, checksum % MODULUS, STOP];
}

/**
 * Module widths for `value`, alternating bar and space, starting with a bar.
 *
 * The quiet zones are **not** included — they are a layout concern, and a
 * caller that renders into a padded box would otherwise double them. Use
 * `QUIET_ZONE_MODULES` when laying out.
 */
export function code128bWidths(value: string): number[] {
  return code128bSymbols(value).flatMap((symbol) => {
    const pattern = PATTERNS[symbol];

    // Unreachable for symbols this module produces; a guard rather than a
    // non-null assertion, so a bad table entry fails loudly instead of
    // rendering a barcode with a gap in it.
    if (pattern === undefined) throw new BarcodeError(`No pattern for symbol ${String(symbol)}.`);

    return [...pattern].map(Number);
  });
}

/**
 * Total width in modules, quiet zones included.
 *
 * `11n + 13 + 2·quiet`: every symbol is 11 modules except the stop pattern,
 * which is 13.
 */
export function code128bModuleCount(value: string): number {
  const symbols = code128bSymbols(value);
  return (symbols.length - 1) * 11 + 13 + QUIET_ZONE_MODULES * 2;
}

/**
 * The bars only, as `{ offset, width }` in modules from the left quiet zone.
 *
 * Rendering a barcode as a run of rectangles rather than one path keeps the
 * SVG readable and lets a renderer round each bar to the device pixel grid
 * independently — which is what stops thin bars disappearing at low print
 * resolution.
 */
export function code128bBars(value: string): { offset: number; width: number }[] {
  const widths = code128bWidths(value);
  const bars: { offset: number; width: number }[] = [];

  let offset = QUIET_ZONE_MODULES;

  widths.forEach((width, index) => {
    // Even indices are bars, odd are spaces — the sequence always opens
    // with a bar.
    if (index % 2 === 0) bars.push({ offset, width });
    offset += width;
  });

  return bars;
}
