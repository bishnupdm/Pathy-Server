import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Environment that has to be in place **before the application is imported**.
 *
 * `ConfigModule.forRoot` validates `process.env` while
 * `src/config/configuration.ts` is being imported — not when the testing
 * module is built. Anything a suite assigns in `beforeAll` is therefore read
 * far too late and silently ignored: the values are already validated and
 * cached by then, and nothing complains.
 *
 * That is not theoretical. Phases 12.1 and 12.2 both set `FILE_STORAGE_ROOT`
 * in `beforeAll` and both were quietly writing their PDFs into the working
 * directory's `var/storage` instead of a temporary directory they then
 * deleted.
 *
 * ESM evaluates a module's imports in declaration order, so a suite that
 * imports this file **first** gets these values into `process.env` before
 * anything reaches `configuration.ts`. Keep it first, and keep it free of
 * application imports.
 */

/** A storage root per test process, never the working directory. */
export const STORAGE_ROOT = mkdtempSync(join(tmpdir(), "labman-test-storage-"));

process.env.FILE_STORAGE_ROOT = STORAGE_ROOT;

/**
 * A browser to render with, or null.
 *
 * Puppeteer's own download is often absent — a container supplies Chromium
 * through its package manager, and a development machine already has one — so
 * the suites that need a real PDF locate it here and skip whole when there is
 * none, rather than passing silently.
 */
function chromium(): string | null {
  const configured = process.env.PDF_CHROMIUM_PATH?.trim();
  if (configured && existsSync(configured)) return configured;

  for (const candidate of [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  ]) {
    if (existsSync(candidate)) return candidate;
  }

  return null;
}

export const CHROMIUM = chromium();

if (CHROMIUM !== null) process.env.PDF_CHROMIUM_PATH = CHROMIUM;
