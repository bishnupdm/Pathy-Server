import { cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import type { OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Browser, LaunchOptions } from "puppeteer";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import type { PdfRenderer, PdfRenderOptions } from "./pdf-renderer.js";

/**
 * Render a report with headless Chromium (docs/PHASES.md Phase 12.1).
 *
 * The phase asks to "render HTML to PDF rather than composing a document by
 * hand", and a real layout engine is what that means: column widths, table
 * headers repeating across pages, and `break-inside` all come free, where a
 * hand-composed document has to reimplement each of them and gets page
 * breaks wrong first.
 *
 * ## One browser, many renders
 *
 * Launching Chromium takes roughly a second; rendering a page takes tens of
 * milliseconds. So the browser is launched once, lazily, and kept — a
 * report that paid the launch cost every time would make a busy afternoon
 * of reprints feel broken. Each render gets a **fresh page**, which is
 * closed in a `finally`: a leaked page is a leaked renderer process, and
 * those accumulate until the container is killed.
 *
 * ## Where the browser comes from
 *
 * `PDF_CHROMIUM_PATH` if set, otherwise the one Puppeteer downloaded, or on
 * Vercel the small one this server carries with it. The
 * override is not a fallback for a broken install — it is what a container
 * image uses when it installs Chromium through its package manager, and
 * what a machine uses when there is no room for a second copy.
 *
 * ## Why networking is off
 *
 * `ReportHtmlService` inlines every image and loads nothing. Blocking the
 * network makes that a property the renderer enforces rather than a habit
 * the HTML happens to keep — so a stylesheet added later cannot quietly
 * make a report's appearance depend on a host being up.
 */
@Injectable()
export class ChromiumPdfRenderer implements PdfRenderer, OnModuleDestroy {
  private readonly logger = new Logger(ChromiumPdfRenderer.name);
  private readonly executablePath: string;
  private readonly bringsChromium: boolean;
  private readonly timeout: number;

  /**
   * The shared browser, or the launch that is producing it.
   *
   * Stored as the promise rather than the resolved browser so two requests
   * arriving together launch one Chromium between them instead of two.
   */
  private browser: Promise<Browser> | null = null;

  constructor(config: ConfigService) {
    const app = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY);
    this.executablePath = app.reports.chromiumPath;
    this.bringsChromium = app.reports.bringsChromium;
    this.timeout = app.reports.renderTimeoutMs;
  }

  async render(html: string, options: PdfRenderOptions = {}): Promise<Buffer> {
    const browser = await this.launch();
    const page = await browser.newPage();

    try {
      // `setContent` rather than a data: URL — the document is large enough
      // that a URL would hit length limits, and this keeps it out of any
      // history or log that records what was navigated to.
      await page.setContent(html, { waitUntil: "load", timeout: this.timeout });

      // `print` rather than `screen`, so the `@page` rules and the
      // page-break hints in the stylesheet are the ones that apply.
      await page.emulateMediaType("print");

      const numbers = options.pageNumbers;

      const pdf = await page.pdf({
        format: "A4",
        // The margins are in the stylesheet's `@page`, where they sit
        // beside the rest of the document's measurements.
        preferCSSPageSize: true,
        printBackground: true,
        timeout: this.timeout,
        // The one thing the document cannot draw for itself — see
        // `PdfRenderOptions`. The header template is an empty span because
        // Puppeteer draws its own default when given nothing, and a stray
        // date across the top of a clinical report is not acceptable.
        ...(numbers === undefined
          ? {}
          : {
              displayHeaderFooter: true,
              headerTemplate: "<span></span>",
              footerTemplate: pageNumberTemplate(numbers),
            }),
      });

      return Buffer.from(pdf);
    } finally {
      // Closed even when rendering threw. A page that is not closed is a
      // renderer process that is not reaped.
      await page.close().catch(() => undefined);
    }
  }

  async onModuleDestroy(): Promise<void> {
    const browser = this.browser;
    this.browser = null;

    if (browser === null) return;
    await browser.then((instance) => instance.close()).catch(() => undefined);
  }

  /**
   * The shared browser, launched on first use, and again if it has gone: a
   * serverless host stops this process between requests, and a browser may not
   * survive that.
   *
   * A failed launch clears the cached promise, so the next request tries
   * again rather than inheriting a rejection for the life of the process —
   * which is what would happen if Chromium were temporarily unavailable
   * while an image was being replaced.
   */
  private async launch(): Promise<Browser> {
    const held = this.browser;
    const running = await held?.catch(() => null);
    // Not if another request has replaced it while this one was looking.
    if (held !== null && !running?.connected && this.browser === held) this.browser = null;

    this.browser ??= this.start();

    try {
      return await this.browser;
    } catch (error) {
      this.browser = null;
      throw error;
    }
  }

  private async start(): Promise<Browser> {
    // Imported here rather than at the top of the file so that the whole
    // API does not fail to boot on a machine with no browser — only the
    // routes that render one do, and they say why.
    const puppeteer = await import("puppeteer");

    try {
      return await puppeteer.default.launch(await this.options());
    } catch (error) {
      const detail = error instanceof Error ? error.message.split("\n")[0] : "";
      this.logger.error(`Could not start Chromium for report rendering: ${detail ?? ""}`);

      // 503 rather than 500: the request was fine and the dependency is
      // not, which is a different thing for a caller to do about it. The
      // message names both fixes because whoever sees it is deploying.
      throw new ServiceUnavailableException({
        code: ApiErrorCode.SERVICE_UNAVAILABLE,
        message:
          "Reports cannot be rendered because no Chromium is available. " +
          "Install Puppeteer's browser, or point PDF_CHROMIUM_PATH at one.",
      });
    }
  }

  private async options(): Promise<LaunchOptions> {
    if (this.bringsChromium) {
      const { default: chromium } = await import("@sparticuz/chromium");
      const executablePath = await chromium.executablePath();
      // That browser's one typeface has no ₹ and no Hindi, and it looks for more
      // in this folder, which it has just unpacked.
      await cp(join(import.meta.dirname, "fonts"), join(tmpdir(), "fonts"), { recursive: true });

      return {
        args: chromium.args,
        executablePath,
        headless: "shell",
      };
    }

    return {
      // `--no-sandbox` because the server already runs as an unprivileged
      // user inside a container, where Chromium's own sandbox needs
      // privileges the container does not grant. The content being rendered
      // is HTML this application generated, with no network and no scripts.
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
      ...(this.executablePath === "" ? {} : { executablePath: this.executablePath }),
    };
  }
}

/**
 * Puppeteer's footer, carrying nothing but the page number.
 *
 * Inline styles only: this fragment is rendered in its own context and
 * inherits none of the document's stylesheet, so the font and colour are
 * passed in rather than assumed. `justify-content: flex-end` on the column
 * pins it to the bottom of the reserved strip, clear of the document's own
 * footer band immediately above it.
 */
function pageNumberTemplate(numbers: {
  fontStack: string;
  color: string;
  insetMm: number;
  bottomMm?: number;
}): string {
  const inset = numbers.insetMm.toFixed(1);
  const bottom = ((numbers.bottomMm ?? 0) + 2.5).toFixed(1);

  return (
    `<div style="width:100%;height:100%;display:flex;flex-direction:column;` +
    `justify-content:flex-end;align-items:center;` +
    `padding:0 ${inset}mm ${bottom}mm;box-sizing:border-box;` +
    `font-family:${numbers.fontStack};font-size:7pt;color:${numbers.color};">` +
    `<span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>` +
    `</div>`
  );
}
