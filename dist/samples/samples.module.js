var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Module } from "@nestjs/common";
import { NumberingModule } from "../numbering/numbering.module.js";
import { OrderSamplesController, SamplesController } from "./samples.controller.js";
import { SamplesService } from "./samples.service.js";
let SamplesModule = class SamplesModule {
};
SamplesModule = __decorate([
    Module({
        imports: [NumberingModule],
        controllers: [SamplesController, OrderSamplesController],
        providers: [SamplesService],
        exports: [SamplesService],
    })
], SamplesModule);
export { SamplesModule };
//# sourceMappingURL=samples.module.js.map