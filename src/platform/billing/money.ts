const CURRENCY = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** `"1180.00"` as `₹1,180.00`. `Intl` reads the string's digits exactly. */
export const rupees = (amount: string): string => CURRENCY.format(amount as unknown as number);
