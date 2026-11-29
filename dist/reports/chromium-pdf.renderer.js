var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var ChromiumPdfRenderer_1;
import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
let ChromiumPdfRenderer = ChromiumPdfRenderer_1 = class ChromiumPdfRenderer {
    logger = new Logger(ChromiumPdfRenderer_1.name);
    executablePath;
    timeout;
    browser = null;
    constructor(config) {
        const app = config.getOrThrow(APP_CONFIG_KEY);
        this.executablePath = app.reports.chromiumPath;
        this.timeout = app.reports.renderTimeoutMs;
    }
    async render(html) {
        const browser = await this.launch();
        const page = await browser.newPage();
        try {
            await page.setContent(html, { waitUntil: "load", timeout: this.timeout });
            await page.emulateMediaType("print");
            const pdf = await page.pdf({
                format: "A4",
                preferCSSPageSize: true,
                printBackground: true,
                timeout: this.timeout,
            });
            return Buffer.from(pdf);
        }
        finally {
            await page.close().catch(() => undefined);
        }
    }
    async onModuleDestroy() {
        const browser = this.browser;
        this.browser = null;
        if (browser === null)
            return;
        await browser.then((instance) => instance.close()).catch(() => undefined);
    }
    async launch() {
        this.browser ??= this.start();
        try {
            return await this.browser;
        }
        catch (error) {
            this.browser = null;
            throw error;
        }
    }
    async start() {
        const puppeteer = await import("puppeteer");
        const options = {
            args: ["--no-sandbox", "--disable-dev-shm-usage"],
            ...(this.executablePath === "" ? {} : { executablePath: this.executablePath }),
        };
        try {
            return await puppeteer.default.launch(options);
        }
        catch (error) {
            const detail = error instanceof Error ? error.message.split("\n")[0] : "";
            this.logger.error(`Could not start Chromium for report rendering: ${detail ?? ""}`);
            throw new ServiceUnavailableException({
                code: ApiErrorCode.SERVICE_UNAVAILABLE,
                message: "Reports cannot be rendered because no Chromium is available. " +
                    "Install Puppeteer's browser, or point PDF_CHROMIUM_PATH at one.",
            });
        }
    }
};
ChromiumPdfRenderer = ChromiumPdfRenderer_1 = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [ConfigService])
], ChromiumPdfRenderer);
export { ChromiumPdfRenderer };
//# sourceMappingURL=chromium-pdf.renderer.js.map