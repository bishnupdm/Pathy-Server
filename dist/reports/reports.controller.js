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
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, Res, } from "@nestjs/common";
import { HEAVY, RequestCost } from "../auth/decorators/request-cost.decorator.js";
import { RequiresFeature } from "../common/features/require-feature.decorator.js";
import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import { ReportLifecycleService } from "./report-lifecycle.service.js";
import { ReportsService } from "./reports.service.js";
import { AmendReportDto, ReportQueryDto } from "./dto/report.dto.js";
let ReportsController = class ReportsController {
    reports;
    constructor(reports) {
        this.reports = reports;
    }
    preview(tenant, id) {
        return this.reports.preview(tenant, id);
    }
    async previewPdf(tenant, id, response) {
        const pdf = await this.reports.previewPdf(tenant, id);
        response
            .status(HttpStatus.OK)
            .setHeader("Content-Type", "application/pdf")
            .setHeader("Content-Length", String(pdf.length))
            .setHeader("Cache-Control", "no-store")
            .setHeader("Content-Disposition", `inline; filename="report-preview.pdf"`)
            .send(pdf);
    }
};
__decorate([
    RequirePermissions("report:read"),
    RequiresFeature("reports"),
    Get(":id/report/preview"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReportsController.prototype, "preview", null);
__decorate([
    RequirePermissions("report:read"),
    RequiresFeature("reports"),
    RequestCost(HEAVY),
    Get(":id/report/preview.pdf"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Res()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", Promise)
], ReportsController.prototype, "previewPdf", null);
ReportsController = __decorate([
    Controller({ path: "orders", version: "1" }),
    __metadata("design:paramtypes", [ReportsService])
], ReportsController);
export { ReportsController };
let ReportLifecycleController = class ReportLifecycleController {
    reports;
    constructor(reports) {
        this.reports = reports;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.reports.list(tenant, query);
        return withMeta(rows, meta);
    }
    detail(tenant, id) {
        return this.reports.detail(tenant, id);
    }
    release(tenant, id) {
        return this.reports.release(tenant, id);
    }
    amend(tenant, id, dto) {
        return this.reports.amend(tenant, id, dto);
    }
    async versionPdf(tenant, id, versionId, response) {
        const { bytes, report, version } = await this.reports.versionPdf(tenant, id, versionId);
        response
            .status(HttpStatus.OK)
            .setHeader("Content-Type", "application/pdf")
            .setHeader("Content-Length", String(bytes.length))
            .setHeader("Cache-Control", "no-store")
            .setHeader("Content-Disposition", `inline; filename="${report.reportNumber}-v${String(version.versionNumber)}.pdf"`)
            .send(bytes);
    }
};
__decorate([
    RequirePermissions("report:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, ReportQueryDto]),
    __metadata("design:returntype", Promise)
], ReportLifecycleController.prototype, "list", null);
__decorate([
    RequirePermissions("report:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReportLifecycleController.prototype, "detail", null);
__decorate([
    RequirePermissions("report:release"),
    RequiresFeature("reports"),
    Post(":id/release"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReportLifecycleController.prototype, "release", null);
__decorate([
    RequirePermissions("report:generate"),
    RequiresFeature("reports"),
    RequestCost(HEAVY),
    Post(":id/amend"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, AmendReportDto]),
    __metadata("design:returntype", void 0)
], ReportLifecycleController.prototype, "amend", null);
__decorate([
    RequirePermissions("report:read"),
    Get(":id/versions/:versionId/pdf"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Param("versionId", ParseUUIDPipe)),
    __param(3, Res()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, Object]),
    __metadata("design:returntype", Promise)
], ReportLifecycleController.prototype, "versionPdf", null);
ReportLifecycleController = __decorate([
    Controller({ path: "reports", version: "1" }),
    __metadata("design:paramtypes", [ReportLifecycleService])
], ReportLifecycleController);
export { ReportLifecycleController };
let OrderReportController = class OrderReportController {
    reports;
    constructor(reports) {
        this.reports = reports;
    }
    forOrder(tenant, id) {
        return this.reports.forOrder(tenant, id);
    }
    generate(tenant, id) {
        return this.reports.generate(tenant, id);
    }
};
__decorate([
    RequirePermissions("report:read"),
    Get(":id/report"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], OrderReportController.prototype, "forOrder", null);
__decorate([
    RequirePermissions("report:generate"),
    RequiresFeature("reports"),
    RequestCost(HEAVY),
    Post(":id/report"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], OrderReportController.prototype, "generate", null);
OrderReportController = __decorate([
    Controller({ path: "orders", version: "1" }),
    __metadata("design:paramtypes", [ReportLifecycleService])
], OrderReportController);
export { OrderReportController };
//# sourceMappingURL=reports.controller.js.map