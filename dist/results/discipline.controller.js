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
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, } from "@nestjs/common";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import { MicrobiologyService } from "./microbiology.service.js";
import { NarrativeService } from "./narrative.service.js";
import { RejectResultsDto } from "./dto/result.dto.js";
import { AmendMicroResultDto, SaveMicroResultDto, SubmitMicroResultDto } from "./dto/micro.dto.js";
import { AmendNarrativeResultDto, ApplyNarrativeTemplateDto, SaveNarrativeResultDto, SubmitNarrativeResultDto, } from "./dto/narrative.dto.js";
let MicrobiologyController = class MicrobiologyController {
    micro;
    constructor(micro) {
        this.micro = micro;
    }
    sheet(tenant, id) {
        return this.micro.sheet(tenant, id);
    }
    save(tenant, id, dto) {
        return this.micro.save(tenant, id, dto);
    }
    submit(tenant, id, dto) {
        return this.micro.submit(tenant, id, dto);
    }
    review(tenant, id) {
        return this.micro.review(tenant, id);
    }
    verify(tenant, id) {
        return this.micro.verify(tenant, id);
    }
    reject(tenant, id, dto) {
        return this.micro.reject(tenant, id, dto.reason);
    }
    amend(tenant, id, dto) {
        return this.micro.amend(tenant, id, dto);
    }
};
__decorate([
    RequirePermissions("result:read"),
    Get(":id/micro-result"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], MicrobiologyController.prototype, "sheet", null);
__decorate([
    RequirePermissions("result:enter"),
    Post(":id/micro-result"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SaveMicroResultDto]),
    __metadata("design:returntype", void 0)
], MicrobiologyController.prototype, "save", null);
__decorate([
    RequirePermissions("result:enter", "result:submit"),
    Post(":id/micro-result/submit"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SubmitMicroResultDto]),
    __metadata("design:returntype", void 0)
], MicrobiologyController.prototype, "submit", null);
__decorate([
    RequirePermissions("result:verify"),
    Post(":id/micro-result/review"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], MicrobiologyController.prototype, "review", null);
__decorate([
    RequirePermissions("result:verify"),
    Post(":id/micro-result/verify"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], MicrobiologyController.prototype, "verify", null);
__decorate([
    RequirePermissions("result:verify"),
    Post(":id/micro-result/reject"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, RejectResultsDto]),
    __metadata("design:returntype", void 0)
], MicrobiologyController.prototype, "reject", null);
__decorate([
    RequirePermissions("result:enter", "result:submit"),
    Post(":id/micro-result/amend"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, AmendMicroResultDto]),
    __metadata("design:returntype", void 0)
], MicrobiologyController.prototype, "amend", null);
MicrobiologyController = __decorate([
    Controller({ path: "order-items", version: "1" }),
    __metadata("design:paramtypes", [MicrobiologyService])
], MicrobiologyController);
export { MicrobiologyController };
let NarrativeController = class NarrativeController {
    narrative;
    constructor(narrative) {
        this.narrative = narrative;
    }
    sheet(tenant, id) {
        return this.narrative.sheet(tenant, id);
    }
    save(tenant, id, dto) {
        return this.narrative.save(tenant, id, dto);
    }
    applyTemplate(tenant, id, dto) {
        return this.narrative.applyTemplate(tenant, id, dto);
    }
    submit(tenant, id, dto) {
        return this.narrative.submit(tenant, id, dto);
    }
    review(tenant, id) {
        return this.narrative.review(tenant, id);
    }
    verify(tenant, id) {
        return this.narrative.verify(tenant, id);
    }
    reject(tenant, id, dto) {
        return this.narrative.reject(tenant, id, dto.reason);
    }
    amend(tenant, id, dto) {
        return this.narrative.amend(tenant, id, dto);
    }
};
__decorate([
    RequirePermissions("result:read"),
    Get(":id/narrative-result"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], NarrativeController.prototype, "sheet", null);
__decorate([
    RequirePermissions("result:enter"),
    Post(":id/narrative-result"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SaveNarrativeResultDto]),
    __metadata("design:returntype", void 0)
], NarrativeController.prototype, "save", null);
__decorate([
    RequirePermissions("result:enter"),
    Post(":id/narrative-result/apply-template"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, ApplyNarrativeTemplateDto]),
    __metadata("design:returntype", void 0)
], NarrativeController.prototype, "applyTemplate", null);
__decorate([
    RequirePermissions("result:enter", "result:submit"),
    Post(":id/narrative-result/submit"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SubmitNarrativeResultDto]),
    __metadata("design:returntype", void 0)
], NarrativeController.prototype, "submit", null);
__decorate([
    RequirePermissions("result:verify"),
    Post(":id/narrative-result/review"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], NarrativeController.prototype, "review", null);
__decorate([
    RequirePermissions("result:verify"),
    Post(":id/narrative-result/verify"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], NarrativeController.prototype, "verify", null);
__decorate([
    RequirePermissions("result:verify"),
    Post(":id/narrative-result/reject"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, RejectResultsDto]),
    __metadata("design:returntype", void 0)
], NarrativeController.prototype, "reject", null);
__decorate([
    RequirePermissions("result:enter", "result:submit"),
    Post(":id/narrative-result/amend"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, AmendNarrativeResultDto]),
    __metadata("design:returntype", void 0)
], NarrativeController.prototype, "amend", null);
NarrativeController = __decorate([
    Controller({ path: "order-items", version: "1" }),
    __metadata("design:paramtypes", [NarrativeService])
], NarrativeController);
export { NarrativeController };
//# sourceMappingURL=discipline.controller.js.map