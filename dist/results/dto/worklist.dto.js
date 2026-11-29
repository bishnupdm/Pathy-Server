var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { IsBooleanString, IsIn, IsOptional, IsUUID } from "class-validator";
import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { ORDER_PRIORITIES } from "../../database/entities/status.js";
export const WORKLIST_STAGES = ["PENDING", "IN_PROGRESS", "AWAITING_VERIFICATION"];
export class WorklistQueryDto extends PaginationQueryDto {
    branchId;
    departmentId;
    stage;
    priority;
    breached;
}
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], WorklistQueryDto.prototype, "branchId", void 0);
__decorate([
    IsOptional(),
    IsUUID("4"),
    __metadata("design:type", String)
], WorklistQueryDto.prototype, "departmentId", void 0);
__decorate([
    IsOptional(),
    IsIn([...WORKLIST_STAGES]),
    __metadata("design:type", String)
], WorklistQueryDto.prototype, "stage", void 0);
__decorate([
    IsOptional(),
    IsIn([...ORDER_PRIORITIES]),
    __metadata("design:type", String)
], WorklistQueryDto.prototype, "priority", void 0);
__decorate([
    IsOptional(),
    IsBooleanString(),
    __metadata("design:type", String)
], WorklistQueryDto.prototype, "breached", void 0);
//# sourceMappingURL=worklist.dto.js.map