import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { DataSource } from "typeorm";

import { CredentialsService } from "../auth/credentials.service.js";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import { HEAVY, RequestCost } from "../auth/decorators/request-cost.decorator.js";
import type { AuthenticatedUser } from "../auth/types/authenticated-user.js";
import { ErrorListService } from "../common/alerts/error-list.service.js";
import { withMeta } from "../common/http/api-response.js";
import { PaginationQueryDto } from "../common/http/pagination.dto.js";
import { requestIdOf } from "../common/middleware/request-id.middleware.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { AccountOwnerGuard } from "./account-owner.guard.js";
import { AgreementsService } from "./agreements.service.js";
import { ChargesService } from "./billing/charges.service.js";
import { PlatformInvoicesService } from "./billing/invoices.service.js";
import { PlanViewService } from "./billing/plan-view.service.js";
import { AcceptDto } from "./dto/announcement.dto.js";
import { BillingDetailsDto, ChoosePlanDto } from "./dto/billing.dto.js";
import { CrashDto } from "./dto/crash.dto.js";
import { ExportDto, OwnerCloseDto } from "./dto/leaving.dto.js";
import { NewTicketDto } from "./dto/ticket.dto.js";
import { ClosingService } from "./leaving/closing.service.js";
import { ExportsService } from "./leaving/exports.service.js";
import { NoticesService } from "./notices.service.js";
import { PlatformLogService } from "./platform-log.service.js";
import type { Actor } from "./platform-log.service.js";
import { sendPdf } from "./send-pdf.js";
import { TicketsService } from "./tickets.service.js";

/** What the owner of a laboratory pays for (docs/API.md §26). */
@UseGuards(AccountOwnerGuard)
@Controller({ path: "account/plan", version: "1" })
export class AccountPlanController {
  constructor(
    private readonly view: PlanViewService,
    private readonly charges: ChargesService,
    private readonly invoices: PlatformInvoicesService,
  ) {}

  @Get()
  read(@CurrentTenant() tenant: TenantContext) {
    return this.view.read(tenant.tenantId);
  }

  @Put("details")
  async saveDetails(
    @CurrentTenant() tenant: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
    @Body() dto: BillingDetailsDto,
  ) {
    await this.charges.saveDetails(ownerOf(user, request), tenant.tenantId, dto);
    return this.view.read(tenant.tenantId);
  }

  @Post("choose")
  @HttpCode(HttpStatus.OK)
  async choose(
    @CurrentTenant() tenant: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
    @Body() dto: ChoosePlanDto,
  ) {
    await this.charges.choose(ownerOf(user, request), tenant.tenantId, dto.planId, dto.cycle);
    return this.view.read(tenant.tenantId);
  }

  @Post("cancel")
  @HttpCode(HttpStatus.OK)
  async cancel(
    @CurrentTenant() tenant: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    await this.charges.cancel(ownerOf(user, request), tenant.tenantId);
    return this.view.read(tenant.tenantId);
  }

  @Post("pay")
  @HttpCode(HttpStatus.OK)
  async pay(@CurrentTenant() tenant: TenantContext, @CurrentUser() user: AuthenticatedUser) {
    return { url: await this.charges.paymentPage(tenant.tenantId, user) };
  }

  /** Back from the payment page: the message about it may not be here yet. */
  @Post("check")
  @HttpCode(HttpStatus.OK)
  async check(@CurrentTenant() tenant: TenantContext) {
    await this.charges.checkLinks(tenant.tenantId);
    return this.view.read(tenant.tenantId);
  }

  @RequestCost(HEAVY)
  @Get("invoices/:id/pdf")
  async pdf(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Res() response: Response,
  ) {
    sendPdf(response, await this.invoices.pdf(id, tenant.tenantId));
  }
}

/** What the laboratory has agreed to with the business selling this. */
@UseGuards(AccountOwnerGuard)
@Controller({ path: "account/agreements", version: "1" })
export class AccountAgreementsController {
  constructor(
    private readonly dataSource: DataSource,
    private readonly agreements: AgreementsService,
    private readonly log: PlatformLogService,
  ) {}

  @Get()
  read(@CurrentTenant() tenant: TenantContext) {
    return this.agreements.ofLaboratory(tenant.tenantId);
  }

  @Post("accept")
  @HttpCode(HttpStatus.OK)
  async accept(
    @CurrentTenant() { tenantId }: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
    @Body() dto: AcceptDto,
  ) {
    const actor = ownerOf(user, request);
    await this.dataSource.transaction(async (manager) => {
      await this.agreements.accept(manager, tenantId, { ...user, ...actor }, dto.documentIds);
      await this.log.record(manager, actor, "agreement.accepted", { tenantId, subject: user.name });
    });
    return this.agreements.ofLaboratory(tenantId);
  }
}

/** Taking the laboratory's data away, and closing it. */
@UseGuards(AccountOwnerGuard)
@Controller({ path: "account/data", version: "1" })
export class AccountDataController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly downloads: ExportsService,
    private readonly closing: ClosingService,
  ) {}

  @Get()
  async read(@CurrentTenant() { tenantId }: TenantContext) {
    const [closure, months] = await Promise.all([
      this.closing.read(tenantId),
      this.downloads.months(tenantId),
    ]);
    return { closure, months };
  }

  @RequestCost(HEAVY)
  @Post("export")
  @HttpCode(HttpStatus.OK)
  async export(
    @CurrentTenant() { tenantId }: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
    @Body() dto: ExportDto,
  ) {
    await this.credentials.confirmed(user.userId, dto.password);
    return this.downloads.begin(ownerOf(user, request), tenantId, user, dto.month);
  }

  @Post("close")
  @HttpCode(HttpStatus.OK)
  async close(
    @CurrentTenant() { tenantId }: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
    @Body() dto: OwnerCloseDto,
  ) {
    await this.credentials.confirmed(user.userId, dto.password);
    return this.closing.ask(ownerOf(user, request), tenantId, dto.labId, dto.reason);
  }

  @Post("stay")
  @HttpCode(HttpStatus.OK)
  async stay(
    @CurrentTenant() { tenantId }: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    await this.closing.changeMind(ownerOf(user, request), tenantId);
    return { staying: true };
  }
}

/** Everybody in the laboratory sees these, so there is no owner guard. */
@Controller({ path: "account/notices", version: "1" })
export class AccountNoticesController {
  constructor(private readonly notices: NoticesService) {}

  @Get()
  read(@CurrentTenant() tenant: TenantContext) {
    return this.notices.read(tenant);
  }
}

/**
 * Asking for help. No permission and no owner guard: whoever met the problem is
 * who can describe it.
 */
@Controller({ path: "account/tickets", version: "1" })
export class AccountTicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get()
  async list(
    @CurrentTenant() tenant: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PaginationQueryDto,
  ) {
    const { rows, meta } = await this.tickets.ofLaboratory(tenant, user, query);
    return withMeta(rows, meta);
  }

  @Post()
  raise(
    @CurrentTenant() tenant: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: NewTicketDto,
  ) {
    return this.tickets.raise(tenant, user, dto);
  }
}

/** A screen that stopped working, told by the browser itself. Everybody's can. */
@Controller({ path: "account/crashes", version: "1" })
export class AccountCrashesController {
  private readonly logger = new Logger(AccountCrashesController.name);

  constructor(private readonly errors: ErrorListService) {}

  /** Heavy, so that one browser cannot fill the list. */
  @RequestCost(HEAVY)
  @Post()
  record(@CurrentTenant() tenant: TenantContext, @Req() request: Request, @Body() dto: CrashDto) {
    const reference = requestIdOf(request);
    const where = `Screen ${pageOf(dto.page)}`;
    this.errors.list({ ...dto, where, labId: tenant.tenantCode, requestId: reference });
    this.logger.warn(`${where} [${tenant.tenantCode}] [${reference}] ${dto.kind} ${dto.place}`);
    return { reference };
  }
}

/** The page and not whose record was open: only plain words of an address are kept. */
const pageOf = (path: string): string =>
  `/${path
    .split("/")
    .filter(Boolean)
    .map((part) => (/^[a-z]+(-[a-z]+)*$/.test(part) ? part : "[id]"))
    .join("/")}`;

const ownerOf = (user: AuthenticatedUser, request: Request): Actor => ({
  operatorId: null,
  name: user.name,
  ipAddress: request.ip ?? null,
});
