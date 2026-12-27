/** One payment page, for one charge. */
export interface NewPaymentLink {
  /** Different for every link, at most 40 characters. */
  readonly reference: string;
  /** Rupees and paise, as PostgreSQL wrote it: "1180.00". */
  readonly total: string;
  readonly description: string;
  readonly payer: { readonly name: string; readonly email: string };
  readonly returnTo: string;
  readonly expiresAt: Date;
}

export interface ProviderPayment {
  readonly linkId: string;
  readonly paymentId: string;
}

/**
 * Whoever collects the money. A second one is a second class and a different
 * binding in `PlatformModule`, never a change to what calls it.
 */
export interface PaymentProvider {
  available(): boolean;
  createLink(link: NewPaymentLink): Promise<{ id: string; url: string }>;
  /** The payment made through a link, or null while nobody has paid. */
  paymentFor(linkId: string): Promise<string | null>;
  cancelLink(linkId: string): Promise<void>;
  /** What a message says was paid, or null when it is about something else. */
  read(body: Buffer, signature: string | undefined): ProviderPayment | null;
}

export const PAYMENT_PROVIDER = Symbol("PAYMENT_PROVIDER");

/** A message that did not come from the provider. */
export class ForgedMessageError extends Error {}
