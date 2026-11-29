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
import { ResultsService } from "./results.service.js";
import { WorklistService } from "./worklist.service.js";
import { AcknowledgeCriticalValueDto, AmendResultsDto, RejectResultsDto, SaveResultsDto, SubmitResultsDto, } from "./dto/result.dto.js";
import { WorklistQueryDto } from "./dto/worklist.dto.js";
let ResultEntryController = class ResultEntryController {
    results;
    constructor(results) {
        this.results = results;
    }
    entrySheet(tenant, id) {
        return this.results.entrySheet(tenant, id);
    }
    saveDraft(tenant, id, dto) {
        return this.results.saveDraft(tenant, id, dto);
    }
    submit(tenant, id, dto) {
        return this.results.submit(tenant, id, dto);
    }
    review(tenant, id) {
        return this.results.review(tenant, id);
    }
    verify(tenant, id) {
        return this.results.verify(tenant, id);
    }
    reject(tenant, id, dto) {
        return this.results.reject(tenant, id, dto);
    }
    amend(tenant, id, dto) {
        return this.results.amend(tenant, id, dto);
    }
};
__decorate([
    RequirePermissions("result:read"),
    Get(":id/results"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ResultEntryController.prototype, "entrySheet", null);
__decorate([
    RequirePermissions("result:enter"),
    Post(":id/results"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SaveResultsDto]),
    __metadata("design:returntype", void 0)
], ResultEntryController.prototype, "saveDraft", null);
__decorate([
    RequirePermissions("result:enter", "result:submit"),
    Post(":id/results/submit"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SubmitResultsDto]),
    __metadata("design:returntype", void 0)
], ResultEntryController.prototype, "submit", null);
__decorate([
    RequirePermissions("result:verify"),
    Post(":id/results/review"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ResultEntryController.prototype, "review", null);
__decorate([
    RequirePermissions("result:verify"),
    Post(":id/results/verify"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ResultEntryController.prototype, "verify", null);
__decorate([
    RequirePermissions("result:verify"),
    Post(":id/results/reject"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, RejectResultsDto]),
    __metadata("design:returntype", void 0)
], ResultEntryController.prototype, "reject", null);
__decorate([
    RequirePermissions("result:enter", "result:submit"),
    Post(":id/results/amend"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, AmendResultsDto]),
    __metadata("design:returntype", void 0)
], ResultEntryController.prototype, "amend", null);
ResultEntryController = __decorate([
    Controller({ path: "order-items", version: "1" }),
    __metadata("design:paramtypes", [ResultsService])
], ResultEntryController);
export { ResultEntryController };
let WorklistController = class WorklistController {
    worklist;
    constructor(worklist) {
        this.worklist = worklist;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.worklist.list(tenant, query);
        return withMeta(rows, meta);
    }
};
__decorate([
    RequirePermissions("result:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, WorklistQueryDto]),
    __metadata("design:returntype", Promise)
], WorklistController.prototype, "list", null);
WorklistController = __decorate([
    Controller({ path: "worklist", version: "1" }),
    __metadata("design:paramtypes", [WorklistService])
], WorklistController);
export { WorklistController };
let ResultsController = class ResultsController {
    results;
    constructor(results) {
        this.results = results;
    }
    findOne(tenant, id) {
        return this.results.findOne(tenant, id);
    }
    acknowledge(tenant, id, dto) {
        return this.results.acknowledgeCritical(tenant, id, dto);
    }
};
__decorate([
    RequirePermissions("result:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ResultsController.prototype, "findOne", null);
__decorate([
    RequirePermissions("result:enter"),
    Post(":id/acknowledge"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, AcknowledgeCriticalValueDto]),
    __metadata("design:returntype", void 0)
], ResultsController.prototype, "acknowledge", null);
ResultsController = __decorate([
    Controller({ path: "results", version: "1" }),
    __metadata("design:paramtypes", [ResultsService])
], ResultsController);
export { ResultsController };
let OrderResultsController = class OrderResultsController {
    results;
    constructor(results) {
        this.results = results;
    }
    listForOrder(tenant, id) {
        return this.results.listForOrder(tenant, id);
    }
};
__decorate([
    RequirePermissions("result:read"),
    Get(":id/results"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], OrderResultsController.prototype, "listForOrder", null);
OrderResultsController = __decorate([
    Controller({ path: "orders", version: "1" }),
    __metadata("design:paramtypes", [ResultsService])
], OrderResultsController);
export { OrderResultsController };
//# sourceMappingURL=results.controller.js.map