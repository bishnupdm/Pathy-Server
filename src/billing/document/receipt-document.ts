/**
 * The document a payment receipt renders from
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD.6).
 *
 * The same shape rule as `ReportDocument` and `BillDocument`: **flat and
 * already resolved**. Every amount is the decimal string PostgreSQL
 * derived, every date is a `Date`, nothing is an entity and the renderer
 * can neither query nor calculate.
 *
 * ## A receipt is not a bill
 *
 * A bill states what is owed and lists what was charged; a receipt
 * acknowledges **one payment** against it. The distinction is the whole
 * reason this is a third model rather than a flag on the second:
 *
 * - A receipt names one payment. A bill lists every payment.
 * - A receipt cannot exist without money having changed hands. A bill
 *   exists the moment an invoice is raised, paid or not.
 * - A receipt's "balance" is the balance **after this payment**, which is a
 *   different figure from the invoice's current balance whenever a later
 *   payment has been taken.
 *
 * Confusing the two is the defect this model exists to make impossible: a
 * receipt that showed the current balance would tell a patient who paid in
 * two instalments that their first receipt was wrong.
 */

export interface ReceiptPatient {
  name: string;
  code: string;
  gender: string;
  /** "28 y", "7 m", "—". Already computed; the renderer does no arithmetic. */
  age: string;
  ageIsEstimated: boolean;
  phone: string | null;
}

/** The payment this receipt acknowledges. */
export interface ReceiptPayment {
  /** `payments.payment_number` — the receipt number, server-assigned. */
  number: string;
  amount: string;
  /** "Cash", "UPI", "Card", "Bank transfer", "Other" — already labelled. */
  method: string;
  /** A UPI reference, a card approval code, a cheque number. */
  reference: string | null;
  paidAt: Date;
  /** Who took it. Null where the row predates the column. */
  receivedBy: string | null;
  /** A voided payment still has a receipt; it is stamped, not hidden. */
  voided: boolean;
}

/** The invoice the money was received against. */
export interface ReceiptInvoice {
  number: string;
  raisedAt: Date;
  status: string;
  total: string;
  /**
   * What had been received **before** this payment, and what was still
   * owing **after** it.
   *
   * Both summed in SQL over the invoice's completed payments, ordered by
   * when the money changed hands. Never computed here — a receipt is a
   * financial document and `docs/DATABASE.md` §2 is explicit that nothing
   * totals money in JavaScript.
   */
  previouslyPaid: string;
  balanceAfter: string;
}

export interface ReceiptOrder {
  number: string;
  placedAt: Date;
  visitNumber: string | null;
  referringDoctor: string | null;
}

/** The laboratory, as the receipt names it. The same block a bill carries. */
export interface ReceiptBranch {
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  letterhead: string | null;
  footer: string | null;
}

export interface ReceiptDocument {
  branch: ReceiptBranch;
  patient: ReceiptPatient;
  payment: ReceiptPayment;
  invoice: ReceiptInvoice;
  order: ReceiptOrder;
  /** The amount received, written out. Composed on the server — §T.7 note 3. */
  amountInWords: string;
  generatedAt: Date;
  /** "VOID" across a reversed payment. Null for an ordinary receipt. */
  watermark: string | null;
}
