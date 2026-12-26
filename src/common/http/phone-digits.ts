/**
 * The digits to look a phone number up by, or null when the text is not one.
 *
 * Only something written like a phone number counts: taking the digits out of
 * any search would make the patient code `P10001` match every number holding
 * 10001. Ten trailing digits at most, so "+91 98765 43210" and "09876543210"
 * both find a patient recorded as 9876543210.
 */
export function phoneDigits(search: string): string | null {
  if (!/^[\d\s+()-]+$/.test(search)) return null;
  const digits = search.replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-10) : null;
}
