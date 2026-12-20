/**
 * The document a bill renders from
 * (docs/UI_IMPLEMENTATION_PLAN.md §T.5, register item B-18).
 *
 * The same shape rule as `ReportDocument`, for the same reason: **flat and
 * already resolved**. Every name is a string, every image is a data URI,
 * every amount is the decimal string PostgreSQL derived, and nothing here
 * is an entity. The renderer cannot lazily load a relation, cannot reach
 * the database and cannot do arithmetic, so what it produces depends on the
 * model rather than on the moment it ran.
 *
 * That matters here for the reason it matters for a report: this is a
 * document that leaves the building. A patient keeps it, and a cash desk is
 * asked about it weeks later.
 *
 * ## It is not a `ReportDocument`
 *
 * Deliberately a separate model rather than a shared base. A report is A4,
 * clinical, signed by a pathologist and versioned; a bill is A5, financial,
 * attributed to whoever took the money, and reissued rather than amended.
 * The two have a letterhead in common and nothing else, and a shared
 * supertype would be a place for one document's concerns to leak into the
 * other's layout.
 */

/** The laboratory, as the bill names it. */
export interface BillBranch {
  /** `legal_name` where set, the branch name otherwise. */
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  /** The letterhead, inlined. Null when the branch has not uploaded one. */
  letterhead: string | null;
  footer: string | null;
}

export interface BillPatient {
  name: string;
  code: string;
  gender: string;
  /** "28 y", "7 m", "—". Already computed; the renderer does no arithmetic. */
  age: string;
  /** True when the age was derived from a stated age rather than a birth date. */
  ageIsEstimated: boolean;
  phone: string | null;
}

export interface BillIdentityBlock {
  /** `invoices.invoice_number` — the bill number, and the barcode's content. */
  number: string;
  raisedAt: Date;
  /** `ISSUED`, `PARTIALLY_PAID`, `PAID`, `CANCELLED`. */
  status: string;
}

export interface BillOrder {
  number: string;
  placedAt: Date;
  /**
   * The referring doctor, which is the **visit's** property rather than the
   * order's or the invoice's (`docs/DATABASE.md`'s inheritance chain).
   * "Self" is a real answer and is rendered as one; null means the visit
   * could not be read.
   */
  referringDoctor: string | null;
  visitNumber: string | null;
}

/**
 * One charged line.
 *
 * `serial` is a position in the printed list, not an identifier — a
 * cancelled line keeps its place so the paper and the screen agree about
 * what was struck through.
 */
export interface BillLine {
  serial: number;
  label: string;
  /** A package charge, whose contained tests follow it carrying no money. */
  isPackage: boolean;
  /** True for a test printed underneath the package that paid for it. */
  included: boolean;
  price: string;
  discount: string;
  netAmount: string;
  cancelled: boolean;
  departmentName: string | null;
}

/**
 * What one department's work came to — register item B-22.
 *
 * **Charged figures only.** There is deliberately no paid or balance column
 * here: money is received against an **invoice**, not against a department,
 * and `payments` carries no allocation. Splitting a part payment across
 * departments would be an invention, and a bill that showed an invented
 * figure beside six real ones is worse than one that shows six.
 */
export interface BillDepartmentTotal {
  /** Null for lines whose test names no department, and for package charges. */
  departmentId: string | null;
  /** "Haematology", or "Unassigned" / "Packages" where there is none. */
  name: string;
  price: string;
  discount: string;
  netAmount: string;
}

export interface BillTotals {
  subtotal: string;
  discount: string;
  tax: string;
  total: string;
  paid: string;
  balance: string;
  /**
   * The total and the amount received, written out
   * (`amount-in-words.ts`).
   *
   * Resolved here rather than in the browser so the sentence and the digits
   * it transcribes are produced once, from one figure.
   */
  totalInWords: string;
  paidInWords: string;
}

export interface BillPayment {
  number: string;
  amount: string;
  /** "Cash", "UPI", "Card", "Bank transfer", "Other" — already labelled. */
  method: string;
  reference: string | null;
  paidAt: Date;
  /** Who took it — register item B-21. Null where the row predates the column. */
  receivedBy: string | null;
  /** A voided payment stays in the history; it is struck through, not removed. */
  voided: boolean;
}

export interface BillDocument {
  branch: BillBranch;
  patient: BillPatient;
  bill: BillIdentityBlock;
  order: BillOrder;
  lines: readonly BillLine[];
  departments: readonly BillDepartmentTotal[];
  totals: BillTotals;
  /**
   * Completed payments only.
   *
   * A voided payment belongs in the invoice's history on screen — that is
   * the whole point of voiding rather than deleting — but not on the paper
   * handed to a patient, which states what was received and is not a ledger.
   */
  payments: readonly BillPayment[];
  /** When this rendering was made. Printed, so a paper copy can be dated. */
  generatedAt: Date;
  /**
   * The banner across the page.
   *
   * "CANCELLED" for a withdrawn invoice. A cancelled bill still renders —
   * somebody has to be able to see what was withdrawn — and it says so in
   * a way no photocopy loses.
   */
  watermark: string | null;
}
