import {
  Body,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";

import { withMeta } from "../common/http/api-response.js";
import { ChargesService } from "./billing/charges.service.js";
import { PlatformInvoicesService } from "./billing/invoices.service.js";
import { PlanViewService } from "./billing/plan-view.service.js";
import { PlansService } from "./billing/plans.service.js";
import { PlatformSettingsService } from "./billing/settings.service.js";
import {
  BillingDetailsDto,
  ChoosePlanDto,
  InvoiceQueryDto,
  PaidDto,
  PlanDto,
  SettingsDto,
  SubscriptionDto,
} from "./dto/billing.dto.js";
import { CurrentOperator, OperatorMay, PlatformController } from "./operator.guard.js";
import type { Actor } from "./platform-log.service.js";
import { sendPdf } from "./send-pdf.js";

@PlatformController("settings")
export class PlatformSettingsController {
  constructor(private readonly settings: PlatformSettingsService) {}

  @Get()
  read() {
    return this.settings.read();
  }

  @OperatorMay("BILLING")
  @Put()
  save(@CurrentOperator() actor: Actor, @Body() dto: SettingsDto) {
    return this.settings.save(actor, dto);
  }

  /** Owners only: every laboratory whose trial has ended starts counting down. */
  @OperatorMay()
  @Post("start-billing")
  @HttpCode(HttpStatus.OK)
  start(@CurrentOperator() actor: Actor) {
    return this.settings.startBilling(actor);
  }
}

@PlatformController("plans")
export class PlatformPlansController {
  constructor(private readonly plans: PlansService) {}

  @Get()
  list() {
    return this.plans.list();
  }

  @OperatorMay("BILLING")
  @Post()
  create(@CurrentOperator() actor: Actor, @Body() dto: PlanDto) {
    return this.plans.create(actor, dto);
  }

  @OperatorMay("BILLING")
  @Put(":id")
  update(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PlanDto,
  ) {
    return this.plans.update(actor, id, dto);
  }
}

@PlatformController("invoices")
export class PlatformInvoicesController {
  constructor(
    private readonly invoices: PlatformInvoicesService,
    private readonly charges: ChargesService,
  ) {}

  @Get()
  async list(@Query() query: InvoiceQueryDto) {
    const { rows, meta } = await this.invoices.list(query);
    return withMeta(rows, meta);
  }

  @Get(":id/pdf")
  async pdf(@Param("id", ParseUUIDPipe) id: string, @Res() response: Response) {
    sendPdf(response, await this.invoices.pdf(id, null));
  }

  @OperatorMay("BILLING")
  @Post(":id/paid")
  @HttpCode(HttpStatus.OK)
  async paid(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PaidDto,
  ) {
    await this.charges.markPaid(actor, id, dto.reference);
    return { paid: true };
  }

  @OperatorMay("BILLING")
  @Post(":id/void")
  @HttpCode(HttpStatus.OK)
  async void(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    await this.charges.void(actor, id);
    return { cancelled: true };
  }
}

/** One laboratory's plan, as its owner sees it and with plans not on show. */
@PlatformController("laboratories/:id/plan")
export class PlatformLaboratoryPlanController {
  constructor(
    private readonly view: PlanViewService,
    private readonly charges: ChargesService,
  ) {}

  @Get()
  read(@Param("id", ParseUUIDPipe) id: string) {
    return this.view.read(id, true);
  }

  @OperatorMay("BILLING")
  @Put()
  async agree(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SubscriptionDto,
  ) {
    await this.charges.agree(actor, id, dto);
    return this.view.read(id, true);
  }

  @OperatorMay("BILLING")
  @Post("choose")
  @HttpCode(HttpStatus.OK)
  async choose(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ChoosePlanDto,
  ) {
    await this.charges.choose(actor, id, dto.planId, dto.cycle, true);
    return this.view.read(id, true);
  }

  @OperatorMay("BILLING")
  @Put("details")
  async saveDetails(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: BillingDetailsDto,
  ) {
    await this.charges.saveDetails(actor, id, dto);
    return this.view.read(id, true);
  }
}
