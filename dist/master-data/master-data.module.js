var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Module } from "@nestjs/common";
import { CatalogueService } from "./catalogue.service.js";
import { AntibioticsController } from "./controllers/antibiotics.controller.js";
import { ContainersController } from "./controllers/containers.controller.js";
import { DepartmentsController } from "./controllers/departments.controller.js";
import { DoctorsController } from "./controllers/doctors.controller.js";
import { NarrativeTemplatesController } from "./controllers/narrative-templates.controller.js";
import { OrganismsController } from "./controllers/organisms.controller.js";
import { PackagesController } from "./controllers/packages.controller.js";
import { SampleTypesController } from "./controllers/sample-types.controller.js";
import { TestParametersController } from "./controllers/test-parameters.controller.js";
import { TestTemplatesController } from "./controllers/test-templates.controller.js";
import { TestsController } from "./controllers/tests.controller.js";
import { FormulaService } from "./formula.service.js";
import { PackagesService } from "./packages.service.js";
import { ReferenceRangesService } from "./reference-ranges.service.js";
import { TestImportService } from "./test-import.service.js";
import { TestParametersService } from "./test-parameters.service.js";
import { TestsService } from "./tests.service.js";
let MasterDataModule = class MasterDataModule {
};
MasterDataModule = __decorate([
    Module({
        controllers: [
            DepartmentsController,
            SampleTypesController,
            ContainersController,
            TestsController,
            TestParametersController,
            TestTemplatesController,
            PackagesController,
            DoctorsController,
            OrganismsController,
            AntibioticsController,
            NarrativeTemplatesController,
        ],
        providers: [
            CatalogueService,
            TestsService,
            TestParametersService,
            TestImportService,
            ReferenceRangesService,
            PackagesService,
            FormulaService,
        ],
        exports: [
            CatalogueService,
            FormulaService,
            ReferenceRangesService,
            TestsService,
            TestParametersService,
            TestImportService,
        ],
    })
], MasterDataModule);
export { MasterDataModule };
//# sourceMappingURL=master-data.module.js.map