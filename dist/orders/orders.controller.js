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
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, } from "@nestjs/common";
import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import { OrdersService } from "./orders.service.js";
import { AddOrderItemsDto, CreateOrderDto, OrderQueryDto, SetOrderItemStatusDto, SetOrderStatusDto, UpdateOrderDto, UpdateOrderItemDto, } from "./dto/order.dto.js";
let OrdersController = class OrdersController {
    orders;
    constructor(orders) {
        this.orders = orders;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.orders.list(tenant, query);
        return withMeta(rows, meta);
    }
    summary(tenant, query) {
        return this.orders.summary(tenant, query);
    }
    money(tenant, query) {
        return this.orders.money(tenant, query);
    }
    findOne(tenant, id) {
        return this.orders.findOne(tenant, id);
    }
    create(tenant, dto) {
        return this.orders.create(tenant, dto);
    }
    update(tenant, id, dto) {
        return this.orders.update(tenant, id, dto);
    }
    setStatus(tenant, id, dto) {
        return this.orders.setStatus(tenant, id, dto.status);
    }
    cancel(tenant, id) {
        return this.orders.cancel(tenant, id);
    }
    addItems(tenant, id, dto) {
        return this.orders.addItems(tenant, id, dto);
    }
    setItemDiscount(tenant, id, itemId, dto) {
        return this.orders.setItemDiscount(tenant, id, itemId, dto.discount);
    }
    setItemStatus(tenant, id, itemId, dto) {
        return this.orders.setItemStatus(tenant, id, itemId, dto.status);
    }
};
__decorate([
    RequirePermissions("order:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, OrderQueryDto]),
    __metadata("design:returntype", Promise)
], OrdersController.prototype, "list", null);
__decorate([
    RequirePermissions("order:read"),
    Get("summary"),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, OrderQueryDto]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "summary", null);
__decorate([
    RequirePermissions("order:read", "billing:read", "business:read"),
    Get("money"),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, OrderQueryDto]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "money", null);
__decorate([
    RequirePermissions("order:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "findOne", null);
__decorate([
    RequirePermissions("order:create"),
    Post(),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CreateOrderDto]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "create", null);
__decorate([
    RequirePermissions("order:update"),
    Patch(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, UpdateOrderDto]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "update", null);
__decorate([
    RequirePermissions("order:update"),
    Put(":id/status"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetOrderStatusDto]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "setStatus", null);
__decorate([
    RequirePermissions("order:cancel"),
    Post(":id/cancel"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "cancel", null);
__decorate([
    RequirePermissions("order:update"),
    Post(":id/items"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, AddOrderItemsDto]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "addItems", null);
__decorate([
    RequirePermissions("order:update"),
    Patch(":id/items/:itemId"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Param("itemId", ParseUUIDPipe)),
    __param(3, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, UpdateOrderItemDto]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "setItemDiscount", null);
__decorate([
    RequirePermissions("order:update"),
    Put(":id/items/:itemId/status"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Param("itemId", ParseUUIDPipe)),
    __param(3, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, SetOrderItemStatusDto]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "setItemStatus", null);
OrdersController = __decorate([
    Controller({ path: "orders", version: "1" }),
    __metadata("design:paramtypes", [OrdersService])
], OrdersController);
export { OrdersController };
//# sourceMappingURL=orders.controller.js.map