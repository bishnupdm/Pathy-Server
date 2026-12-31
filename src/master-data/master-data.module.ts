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
import { UnitsService } from "./units.service.js";

/**
 * Laboratory configuration (docs/PHASES.md §12, Phase 11.1).
 *
 * Thirteen resources, all tenant-owned. Nothing here queries a raw
 * repository: every read and write goes through `TenantScopedRepository`,
 * so isolation is a property of the data layer rather than something
 * thirteen controllers have to remember.
 *
 * The last four — test templates, organisms, antibiotics and narrative
 * templates — are Phase 11.1: the master data every result shape depends
 * on, settled before any result exists so that settling it later does not
 * mean migrating records Phase 11 exists to make unalterable.
 */
@Module({
  controllers: [
    DepartmentsController,
    SampleTypesController,
    ContainersController,
    TestsController,
    TestParametersController,
    TestTemplatesController,
    PackagesController,
    DoctorsController,
    // Result configuration (docs/PHASES.md Phase 11.1)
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
    UnitsService,
  ],
  // Two services are exported for Phase 11.2, both because a result is
  // interpreted by master data rather than by the results module deciding
  // for itself. `FormulaService` stays the only thing that evaluates a
  // formula, and `ReferenceRangesService` the only thing that decides which
  // range applied to a patient on a date. `UnitsService` joined them for the
  // unit chosen on the result sheet (docs/UI_IMPLEMENTATION_PLAN.md §BM).
  //
  // The other three are for the admin site, which edits the list new
  // laboratories are given through the same services (`platform/master-data/`).
  exports: [
    CatalogueService,
    FormulaService,
    ReferenceRangesService,
    UnitsService,
    TestsService,
    TestParametersService,
    TestImportService,
  ],
})
export class MasterDataModule {}
