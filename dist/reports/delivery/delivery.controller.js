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
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, Req, Res, } from "@nestjs/common";
import { Public } from "../../auth/decorators/public.decorator.js";
import { RequiresFeature } from "../../common/features/require-feature.decorator.js";
import { withMeta } from "../../common/http/api-response.js";
import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import { DeliveryService } from "./delivery.service.js";
import { ReportLinkService } from "./report-link.service.js";
import { CreateDeliveryDto, DeliveryQueryDto } from "../dto/delivery.dto.js";
let ReportDeliveryController = class ReportDeliveryController {
    deliveries;
    links;
    constructor(deliveries, links) {
        this.deliveries = deliveries;
        this.links = links;
    }
    channels(tenant, id) {
        return this.deliveries.channelsFor(tenant, id);
    }
    forReport(tenant, id) {
        return this.deliveries.forReport(tenant, id);
    }
    create(tenant, id, dto) {
        return this.deliveries.create(tenant, id, dto);
    }
    whatsappMessage(tenant, id) {
        return this.deliveries.whatsappMessage(tenant, id);
    }
};
__decorate([
    RequirePermissions("report:read"),
    Get(":id/delivery-channels"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReportDeliveryController.prototype, "channels", null);
__decorate([
    RequirePermissions("report:read"),
    Get(":id/deliveries"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReportDeliveryController.prototype, "forReport", null);
__decorate([
    RequirePermissions("report:deliver"),
    RequiresFeature("reports"),
    Post(":id/deliveries"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, CreateDeliveryDto]),
    __metadata("design:returntype", void 0)
], ReportDeliveryController.prototype, "create", null);
__decorate([
    RequirePermissions("report:deliver"),
    RequiresFeature("reports"),
    Post(":id/whatsapp-message"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReportDeliveryController.prototype, "whatsappMessage", null);
ReportDeliveryController = __decorate([
    Controller({ path: "reports", version: "1" }),
    __metadata("design:paramtypes", [DeliveryService,
        ReportLinkService])
], ReportDeliveryController);
export { ReportDeliveryController };
let DeliveriesController = class DeliveriesController {
    deliveries;
    links;
    constructor(deliveries, links) {
        this.deliveries = deliveries;
        this.links = links;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.deliveries.list(tenant, query);
        return withMeta(rows, meta);
    }
    retry(tenant, id) {
        return this.deliveries.retry(tenant, id);
    }
    accesses(tenant, id) {
        return this.links.accessesFor(tenant, id);
    }
};
__decorate([
    RequirePermissions("report:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, DeliveryQueryDto]),
    __metadata("design:returntype", Promise)
], DeliveriesController.prototype, "list", null);
__decorate([
    RequirePermissions("report:deliver"),
    RequiresFeature("reports"),
    Post(":id/retry"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], DeliveriesController.prototype, "retry", null);
__decorate([
    RequirePermissions("report:read"),
    Get(":id/accesses"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], DeliveriesController.prototype, "accesses", null);
DeliveriesController = __decorate([
    Controller({ path: "deliveries", version: "1" }),
    __metadata("design:paramtypes", [DeliveryService,
        ReportLinkService])
], DeliveriesController);
export { DeliveriesController };
let ReportLinkController = class ReportLinkController {
    links;
    constructor(links) {
        this.links = links;
    }
    async open(token, request, response) {
        const { bytes, filename } = await this.links.open(token, {
            ip: request.ip ?? null,
            userAgent: request.get("user-agent") ?? null,
        });
        response
            .status(HttpStatus.OK)
            .setHeader("Content-Type", "application/pdf")
            .setHeader("Content-Length", String(bytes.length))
            .setHeader("Cache-Control", "no-store, private")
            .setHeader("X-Robots-Tag", "noindex, nofollow")
            .setHeader("Content-Disposition", `inline; filename="${filename}"`)
            .send(bytes);
    }
};
__decorate([
    Public(),
    Get(":token"),
    __param(0, Param("token")),
    __param(1, Req()),
    __param(2, Res()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, Object]),
    __metadata("design:returntype", Promise)
], ReportLinkController.prototype, "open", null);
ReportLinkController = __decorate([
    Controller({ path: "r", version: "1" }),
    __metadata("design:paramtypes", [ReportLinkService])
], ReportLinkController);
export { ReportLinkController };
//# sourceMappingURL=delivery.controller.js.map