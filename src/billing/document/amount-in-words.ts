/**
 * A money amount, written out (docs/UI_IMPLEMENTATION_PLAN.md §T.5).
 *
 * ## This is a transcription, not a calculation
 *
 * `AGENTS.md` and `docs/DATABASE.md` §2 forbid money arithmetic in
 * JavaScript, and nothing here performs any. The input is the decimal
 * string PostgreSQL derived — `invoices.total`, `payments.amount` — and it
 * is taken apart **by string position**: the rupees are the characters
 * before the point and the paise are the two after it. Nothing is added,
 * multiplied, rounded or parsed to a float.
 *
 * `Number` appears exactly twice, each time on a slice of **at most three
 * characters** that has already been isolated by string work, purely to
 * index a lookup table of names. A three-digit integer is not money and
 * cannot lose precision; converting the whole amount, which could, is what
 * the rule exists to prevent.
 *
 * ## Why the server writes it and the browser does not
 *
 * The words appear on a document a patient keeps. If the browser composed
 * them, two things that must agree — the figure and its transcription —
 * would be produced in different places from different code, and the
 * sentence on the paper could outlive a change to the digits above it.
 * `BillDocumentService` resolves both together, which is the same reason
 * every other value on the document is settled before rendering begins.
 *
 * ## Indian numbering
 *
 * Thousand, lakh, crore, arab — not million and billion. This is the
 * convention of the laboratories this system is for, and it is the one a
 * bill is read in.
 */

const ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
] as const;

const TENS = [
  "",
  "",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
] as const;

/**
 * The Indian scale, smallest first.
 *
 * The first group is three digits and every later one is two, which is what
 * makes 1,23,45,678 read "one crore twenty-three lakh forty-five thousand
 * six hundred and seventy-eight".
 */
const SCALES = ["", "thousand", "lakh", "crore", "arab", "kharab"] as const;

/** 0–999, from a slice of at most three characters. */
function underThousand(group: string): string {
  const value = Number(group);
  if (value === 0) return "";

  const hundreds = Math.floor(value / 100);
  const rest = value % 100;

  const parts: string[] = [];
  // `?? ""` throughout: `noUncheckedIndexedAccess` is on, and the indices
  // here are already bounded by the `Number(group)` of at most three
  // characters above. An empty string rather than a non-null assertion, so
  // a table edited badly produces a visibly missing word rather than a
  // crash on a document somebody is waiting for.
  if (hundreds > 0) parts.push(`${ONES[hundreds] ?? ""} hundred`);

  if (rest > 0) {
    // "and" only after a hundred — "one hundred and five", but "five".
    if (hundreds > 0) parts.push("and");
    if (rest < 20) parts.push(ONES[rest] ?? "");
    else {
      const ten = TENS[Math.floor(rest / 10)] ?? "";
      const one = rest % 10;
      parts.push(one === 0 ? ten : `${ten}-${ONES[one] ?? ""}`);
    }
  }

  return parts.join(" ");
}

/**
 * A run of digits, written out.
 *
 * Split from the right: the last three characters, then successive pairs.
 * All string work — `slice`, never division.
 */
function digitsInWords(digits: string): string {
  const trimmed = digits.replace(/^0+/, "");
  if (trimmed === "") return "zero";

  const groups: string[] = [];
  let rest = trimmed;

  groups.push(rest.slice(-3));
  rest = rest.slice(0, -3);

  while (rest.length > 0) {
    groups.push(rest.slice(-2));
    rest = rest.slice(0, -2);
  }

  if (groups.length > SCALES.length) {
    // Beyond kharab there is no agreed name, and a bill that large is a
    // data error rather than a transcription problem. The digits stand.
    return trimmed;
  }

  // Most significant first, each with its scale, empty groups dropped.
  return groups
    .map((group, index) => {
      const words = underThousand(group);
      if (words === "") return "";
      const scale = SCALES[index] ?? "";
      return scale === "" ? words : `${words} ${scale}`;
    })
    .filter((part) => part !== "")
    .reverse()
    .join(" ");
}

/**
 * `"1250.50"` → `"One thousand two hundred and fifty rupees and fifty paise
 * only"`.
 *
 * Sentence case, because it is a sentence on a document rather than a
 * heading. A zero amount is "Zero rupees only" rather than empty — a bill
 * for nothing still has to say what it is for.
 */
export function amountInWords(amount: string): string {
  // The server sends NUMERIC as a plain decimal string; anything else is
  // not an amount this was given and is returned untouched rather than
  // silently transcribed as something else.
  if (!/^-?\d+(\.\d+)?$/.test(amount)) return amount;

  const negative = amount.startsWith("-");
  const unsigned = negative ? amount.slice(1) : amount;

  // The regex above guarantees at least one digit before the point, so the
  // `?? ""` is the type system's requirement rather than a real case.
  const [rupees = "", fraction = ""] = unsigned.split(".");
  // NUMERIC(12, 2) — two places. Padded rather than parsed, so "5.5" and
  // "5.50" transcribe identically.
  const paise = `${fraction}00`.slice(0, 2);

  const parts = [digitsInWords(rupees), "rupees"];
  if (paise !== "00") parts.push("and", digitsInWords(paise), "paise");
  parts.push("only");

  const sentence = parts.join(" ");
  const cased = sentence.charAt(0).toUpperCase() + sentence.slice(1);

  return negative ? `Minus ${cased.charAt(0).toLowerCase()}${cased.slice(1)}` : cased;
}
