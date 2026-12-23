var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
import { Inject, Injectable } from "@nestjs/common";
import { DocumentChromeService } from "../documents/document-chrome.service.js";
import { pdfOptionsFor } from "../documents/document-chrome.html.js";
import { Order } from "../orders/entities/order.entity.js";
import { Report } from "./entities/report.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { ReportDocumentService } from "./report-document.service.js";
import { ReportHtmlService } from "./report-html.service.js";
import { PDF_RENDERER } from "../pdf/pdf-renderer.js";
const PREVIEW_WATERMARK = "PREVIEW";
let ReportsService = class ReportsService {
    repositories;
    documents;
    html;
    chrome;
    pdf;
    constructor(repositories, documents, html, chrome, pdf) {
        this.repositories = repositories;
        this.documents = documents;
        this.html = html;
        this.chrome = chrome;
        this.pdf = pdf;
    }
    async preview(context, orderId) {
        const order = await this.repositories.for(Order, context).findByIdOrFail(orderId);
        const [document, chrome, report] = await Promise.all([
            this.documents.forOrder(context, orderId, { watermark: PREVIEW_WATERMARK }),
            this.chrome.forBranch(context, order.branchId, "REPORT"),
            this.reportFor(context, orderId),
        ]);
        return { ...document, report, chrome };
    }
    async reportFor(context, orderId) {
        const report = await this.repositories
            .for(Report, context)
            .findOne({ where: { orderId }, relations: { currentVersion: true } });
        if (report === null)
            return null;
        return {
            number: report.reportNumber,
            version: report.currentVersion?.versionNumber ?? 1,
            releasedAt: null,
        };
    }
    async previewPdf(context, orderId) {
        const { chrome, ...document } = await this.preview(context, orderId);
        return this.pdf.render(this.html.render(document, chrome), pdfOptionsFor(chrome));
    }
};
ReportsService = __decorate([
    Injectable(),
    __param(4, Inject(PDF_RENDERER)),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        ReportDocumentService,
        ReportHtmlService,
        DocumentChromeService, Object])
], ReportsService);
export { ReportsService };
//# sourceMappingURL=reports.service.js.map