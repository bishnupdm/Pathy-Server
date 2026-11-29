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
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, } from "@nestjs/common";
import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import { SamplesService } from "./samples.service.js";
import { CollectSampleDto, ReceiveSampleDto, RejectSampleDto, SampleQueryDto, } from "./dto/sample.dto.js";
let SamplesController = class SamplesController {
    samples;
    constructor(samples) {
        this.samples = samples;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.samples.list(tenant, query);
        return withMeta(rows, meta);
    }
    findOne(tenant, id) {
        return this.samples.findOne(tenant, id);
    }
    listEvents(tenant, id) {
        return this.samples.listEvents(tenant, id);
    }
    collect(tenant, id, dto) {
        return this.samples.collect(tenant, id, dto);
    }
    receive(tenant, id, dto) {
        return this.samples.receive(tenant, id, dto);
    }
    reject(tenant, id, dto) {
        return this.samples.reject(tenant, id, dto);
    }
};
__decorate([
    RequirePermissions("sample:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, SampleQueryDto]),
    __metadata("design:returntype", Promise)
], SamplesController.prototype, "list", null);
__decorate([
    RequirePermissions("sample:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], SamplesController.prototype, "findOne", null);
__decorate([
    RequirePermissions("sample:read"),
    Get(":id/events"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], SamplesController.prototype, "listEvents", null);
__decorate([
    RequirePermissions("sample:collect"),
    Post(":id/collect"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, CollectSampleDto]),
    __metadata("design:returntype", void 0)
], SamplesController.prototype, "collect", null);
__decorate([
    RequirePermissions("sample:receive"),
    Post(":id/receive"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, ReceiveSampleDto]),
    __metadata("design:returntype", void 0)
], SamplesController.prototype, "receive", null);
__decorate([
    RequirePermissions("sample:reject"),
    Post(":id/reject"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, RejectSampleDto]),
    __metadata("design:returntype", void 0)
], SamplesController.prototype, "reject", null);
SamplesController = __decorate([
    Controller({ path: "samples", version: "1" }),
    __metadata("design:paramtypes", [SamplesService])
], SamplesController);
export { SamplesController };
let OrderSamplesController = class OrderSamplesController {
    samples;
    constructor(samples) {
        this.samples = samples;
    }
    listForOrder(tenant, id) {
        return this.samples.listForOrder(tenant, id);
    }
};
__decorate([
    RequirePermissions("sample:read"),
    Get(":id/samples"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], OrderSamplesController.prototype, "listForOrder", null);
OrderSamplesController = __decorate([
    Controller({ path: "orders", version: "1" }),
    __metadata("design:paramtypes", [SamplesService])
], OrderSamplesController);
export { OrderSamplesController };
//# sourceMappingURL=samples.controller.js.map