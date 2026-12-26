/**
 * The one way a report or a bill prints a moment: `04/03/2026 09:15`, in
 * India time wherever the server runs. They used UTC and the server's own
 * zone, so a sample drawn at 09:15 printed 03:45.
 *
 * `labman-web/src/lib/document-time.ts` is the browser's copy: a preview and
 * its PDF are one document.
 */
const STAMP = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Kolkata",
});

export function documentStamp(value: Date): string {
  return STAMP.format(value).replace(", ", " ");
}

/** `04/03/2026`, the India date. */
export function documentDate(value: Date): string {
  return documentStamp(value).slice(0, 10);
}
