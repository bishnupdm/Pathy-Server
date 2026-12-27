/**
 * A phone number as WhatsApp addresses it: the country, then the number, and
 * digits only. Null where it cannot be told which number was meant.
 *
 * Numbers are stored as they were typed, and most are typed without a country.
 * Those are Indian. One written with `+` or `00` is taken at its word.
 */
export function whatsappNumber(phone: string | null): string | null {
  const typed = (phone ?? "").trim();
  const digits = typed.replace(/\D/g, "");

  if (typed.startsWith("+") || digits.startsWith("00")) {
    const whole = digits.replace(/^00/, "");
    return whole.length >= 8 && whole.length <= 15 ? whole : null;
  }
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return null;
}
