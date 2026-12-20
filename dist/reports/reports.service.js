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
import { ReportDocumentService } from "./report-document.service.js";
import { ReportHtmlService } from "./report-html.service.js";
import { PDF_RENDERER } from "../pdf/pdf-renderer.js";
const PREVIEW_WATERMARK = "PREVIEW";
let ReportsService = class ReportsService {
    documents;
    html;
    pdf;
    constructor(documents, html, pdf) {
        this.documents = documents;
        this.html = html;
        this.pdf = pdf;
    }
    async preview(context, orderId) {
        return this.documents.forOrder(context, orderId, { watermark: PREVIEW_WATERMARK });
    }
    async previewPdf(context, orderId) {
        const document = await this.preview(context, orderId);
        return this.pdf.render(this.html.render(document));
    }
};
ReportsService = __decorate([
    Injectable(),
    __param(2, Inject(PDF_RENDERER)),
    __metadata("design:paramtypes", [ReportDocumentService,
        ReportHtmlService, Object])
], ReportsService);
export { ReportsService };
//# sourceMappingURL=reports.service.js.map