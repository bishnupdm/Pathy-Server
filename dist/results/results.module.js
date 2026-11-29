var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Module } from "@nestjs/common";
import { MasterDataModule } from "../master-data/master-data.module.js";
import { OrderResultsController, ResultEntryController, ResultsController, WorklistController, } from "./results.controller.js";
import { MicrobiologyController, NarrativeController } from "./discipline.controller.js";
import { MicrobiologyService } from "./microbiology.service.js";
import { NarrativeService } from "./narrative.service.js";
import { ResultLifecycleService } from "./result-lifecycle.service.js";
import { ResultsService } from "./results.service.js";
import { WorklistService } from "./worklist.service.js";
let ResultsModule = class ResultsModule {
};
ResultsModule = __decorate([
    Module({
        imports: [MasterDataModule],
        controllers: [
            ResultEntryController,
            ResultsController,
            OrderResultsController,
            MicrobiologyController,
            NarrativeController,
            WorklistController,
        ],
        providers: [
            ResultLifecycleService,
            ResultsService,
            MicrobiologyService,
            NarrativeService,
            WorklistService,
        ],
        exports: [ResultsService],
    })
], ResultsModule);
export { ResultsModule };
//# sourceMappingURL=results.module.js.map