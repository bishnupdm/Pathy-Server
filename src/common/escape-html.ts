/**
 * Every interpolation goes through this, without exception.
 *
 * A laboratory's tagline, a disclaimer and an address all reach here as
 * text somebody typed, and the output is fed to a real browser. The same
 * rule, and the same five replacements, as `ReportHtmlService`.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
