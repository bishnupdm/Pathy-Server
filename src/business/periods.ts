/** Calendar arithmetic on `YYYY-MM-DD`, in UTC so no clock change can skip a day. */

export type Granularity = "day" | "week" | "month";

const DAY = 86_400_000;
const at = (iso: string): Date => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
const isoOf = (date: Date): string => date.toISOString().slice(0, 10);

/** Both ends counted. */
export const spanDays = (from: string, to: string): number =>
  Math.round((at(to).getTime() - at(from).getTime()) / DAY) + 1;

export const dayBefore = (iso: string, days: number): string =>
  isoOf(new Date(at(iso).getTime() - days * DAY));

/** Few enough points to read: days for a month, weeks for half a year. */
export function granularityFor(from: string, to: string): Granularity {
  const days = spanDays(from, to);
  if (days <= 31) return "day";
  return days <= 184 ? "week" : "month";
}

/** Where each bucket starts, as `date_trunc` has it: weeks begin on Monday. */
export function bucketStarts(from: string, to: string, by: Granularity): string[] {
  const cursor = at(from);
  const last = at(to);
  if (by === "week") cursor.setUTCDate(cursor.getUTCDate() - ((cursor.getUTCDay() + 6) % 7));
  if (by === "month") cursor.setUTCDate(1);

  const starts: string[] = [];
  while (cursor <= last) {
    starts.push(isoOf(cursor));
    if (by === "month") cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + (by === "week" ? 7 : 1));
  }
  return starts;
}
