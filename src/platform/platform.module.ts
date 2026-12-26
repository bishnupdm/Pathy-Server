import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { LaboratoriesService } from "./laboratories.service.js";
import { OperatorGuard } from "./operator.guard.js";
import { OperatorsService } from "./operators.service.js";
import {
  PlatformInvitationsController,
  PlatformLaboratoriesController,
  PlatformLogController,
  PlatformSessionController,
} from "./platform.controllers.js";
import { PlatformLogService } from "./platform-log.service.js";
import { SignupsController } from "./signups.controller.js";
import { SignupsService } from "./signups.service.js";

/**
 * Selling the system rather than using it (docs/SAAS_PLAN.md).
 *
 * No laboratory module imports this one.
 */
@Module({
  imports: [AuthModule],
  controllers: [
    SignupsController,
    PlatformSessionController,
    PlatformLaboratoriesController,
    PlatformInvitationsController,
    PlatformLogController,
  ],
  providers: [
    PlatformLogService,
    OperatorsService,
    OperatorGuard,
    SignupsService,
    LaboratoriesService,
  ],
})
export class PlatformModule {}
