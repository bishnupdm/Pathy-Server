import {
  Body,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { CookieOptions, Request, Response } from "express";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { withMeta } from "../common/http/api-response.js";
import { PaginationQueryDto } from "../common/http/pagination.dto.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import { AgreementsService } from "./agreements.service.js";
import { AnnouncementsService } from "./announcements.service.js";
import { AgreementDto, AnnouncementDto } from "./dto/announcement.dto.js";
import {
  ErrorQueryDto,
  LaboratoryQueryDto,
  NewLaboratoryDto,
  OperatorLoginDto,
  OperatorRoleDto,
  ReportsIncludedDto,
  StarterTestsDto,
  SuspendDto,
} from "./dto/platform.dto.js";
import { CloseDto, LabIdDto } from "./dto/leaving.dto.js";
import { ResolveTicketDto, TicketQueryDto } from "./dto/ticket.dto.js";
import { ErrorsService } from "./errors.service.js";
import { LaboratoriesService } from "./laboratories.service.js";
import { ClosingService } from "./leaving/closing.service.js";
import { MetricsService } from "./metrics.service.js";
import {
  BeforeSignIn,
  CurrentOperator,
  OPERATOR_COOKIE,
  OPERATOR_COOKIE_PATH,
  OperatorMay,
  operatorToken,
  PlatformController,
} from "./operator.guard.js";
import { OperatorsService } from "./operators.service.js";
import { PlatformLogService } from "./platform-log.service.js";
import type { Actor } from "./platform-log.service.js";
import { SignupsService } from "./signups.service.js";
import { SsoService } from "./sso.service.js";
import { StarterTestsService } from "./starter-tests.service.js";
import { TeamService } from "./team.service.js";
import { TicketsService } from "./tickets.service.js";

/** What the provider's answer is checked against. Lives ten minutes. */
const SSO_COOKIE = "labman_operator_sso";
const SSO_PATH = `${OPERATOR_COOKIE_PATH}/session/sso`;

/** The admin site's own session (docs/API.md §25). */
@PlatformController("session")
export class PlatformSessionController {
  private readonly logger = new Logger(PlatformSessionController.name);
  private readonly cookie: CookieOptions;
  private readonly ssoCookie: CookieOptions;
  private readonly adminSite: string;

  constructor(
    private readonly operators: OperatorsService,
    private readonly sso: SsoService,
    config: ConfigService,
  ) {
    const { nodeEnv, platform } = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY);
    const secure = nodeEnv === "production";
    this.cookie = { httpOnly: true, secure, sameSite: "strict", path: OPERATOR_COOKIE_PATH };
    // Lax: it has to come back with the browser from the provider's own site.
    this.ssoCookie = { httpOnly: true, secure, sameSite: "lax", path: SSO_PATH };
    this.adminSite = platform.adminOrigins[0] ?? "";
  }

  /** Which door the sign-in page shows. */
  @BeforeSignIn()
  @Get("how")
  how() {
    return { how: this.sso.enabled ? "sso" : "password" };
  }

  @BeforeSignIn()
  @Get("sso")
  async startSso(@Res() response: Response) {
    if (!this.sso.enabled) throw noSso();
    try {
      const { url, keep } = await this.sso.start();
      response.cookie(SSO_COOKIE, keep, { ...this.ssoCookie, maxAge: 10 * 60_000 });
      response.redirect(url);
    } catch (error) {
      this.refuseSso(response, "failed", error);
    }
  }

  @BeforeSignIn()
  @Get("sso/callback")
  async finishSso(@Req() request: Request, @Res() response: Response) {
    if (!this.sso.enabled) throw noSso();
    const { code, state } = request.query;
    const kept = (request.cookies as Record<string, unknown> | undefined)?.[SSO_COOKIE];
    response.clearCookie(SSO_COOKIE, this.ssoCookie);
    try {
      const [a, b, c] = [code, state, kept].map((value) =>
        typeof value === "string" ? value : "",
      );
      const email = await this.sso.finish(a ?? "", b ?? "", c ?? "");
      const opened = await this.operators.signInAs(email, request.ip ?? null);
      if (opened === null) return this.refuseSso(response, "unknown", "not on the team");
      response.cookie(OPERATOR_COOKIE, opened.token, {
        ...this.cookie,
        expires: opened.expiresAt,
      });
      response.redirect(this.adminSite);
    } catch (error) {
      this.refuseSso(response, "failed", error);
    }
  }

  private refuseSso(response: Response, why: "failed" | "unknown", error: unknown): void {
    this.logger.warn(
      `Single sign-on refused: ${error instanceof Error ? error.message : String(error)}`,
    );
    response.redirect(`${this.adminSite}/?sso=${why}`);
  }

  @Get()
  current(@Req() request: Request) {
    return request.operator;
  }

  @BeforeSignIn()
  @Post()
  @HttpCode(HttpStatus.OK)
  async signIn(
    @Body() dto: OperatorLoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    // One door at a time: otherwise somebody removed from the company's own
    // accounts would still have a password here.
    if (this.sso.enabled) throw noSso("Sign in with your company account.");
    const { operator, token, expiresAt } = await this.operators.signIn(
      dto.email,
      dto.password,
      dto.code,
      request.ip ?? null,
    );
    response.cookie(OPERATOR_COOKIE, token, { ...this.cookie, expires: expiresAt });
    return operator;
  }

  @BeforeSignIn()
  @Delete()
  async signOut(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const token = operatorToken(request);
    if (token !== null) await this.operators.signOut(token);
    response.clearCookie(OPERATOR_COOKIE, this.cookie);
    return { signedOut: true };
  }
}

const noSso = (message = "Single sign-on is not set up.") =>
  new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message });

@PlatformController("team")
export class PlatformTeamController {
  constructor(private readonly team: TeamService) {}

  @Get()
  list() {
    return this.team.list();
  }

  @OperatorMay()
  @Put(":id/role")
  setRole(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: OperatorRoleDto,
  ) {
    return this.team.setRole(actor, id, dto.role);
  }

  @OperatorMay()
  @Post(":id/retire")
  @HttpCode(HttpStatus.OK)
  retire(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    return this.team.setActive(actor, id, false);
  }

  @OperatorMay()
  @Post(":id/restore")
  @HttpCode(HttpStatus.OK)
  restore(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    return this.team.setActive(actor, id, true);
  }
}

@PlatformController("laboratories")
export class PlatformLaboratoriesController {
  constructor(
    private readonly laboratories: LaboratoriesService,
    private readonly agreements: AgreementsService,
    private readonly closing: ClosingService,
    private readonly starter: StarterTestsService,
  ) {}

  @Get()
  async list(@Query() query: LaboratoryQueryDto) {
    const { rows, meta } = await this.laboratories.list(query);
    return withMeta(rows, meta);
  }

  @Get(":id")
  async read(@Param("id", ParseUUIDPipe) id: string) {
    const [laboratory, closure, agreements] = await Promise.all([
      this.laboratories.read(id),
      this.closing.read(id),
      this.agreements.ofLaboratory(id),
    ]);
    return { ...laboratory, closure, agreements };
  }

  @OperatorMay("SUPPORT")
  @Post(":id/approve")
  @HttpCode(HttpStatus.OK)
  approve(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    return this.laboratories.approve(actor, id);
  }

  @OperatorMay("SUPPORT")
  @Post(":id/suspend")
  @HttpCode(HttpStatus.OK)
  suspend(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SuspendDto,
  ) {
    return this.laboratories.suspend(actor, id, dto.reason);
  }

  @OperatorMay("SUPPORT")
  @Post(":id/reopen")
  @HttpCode(HttpStatus.OK)
  reopen(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    return this.laboratories.reopen(actor, id);
  }

  /** A copy of the starter list, for one that has no tests. */
  @OperatorMay("SUPPORT")
  @Post(":id/starter-tests")
  @HttpCode(HttpStatus.OK)
  giveTests(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    return this.starter.give(actor, id);
  }

  /** With thirty days' notice while anybody can sign in, and at once when nobody can. */
  @OperatorMay("SUPPORT")
  @Post(":id/close")
  @HttpCode(HttpStatus.OK)
  close(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CloseDto,
  ) {
    return this.closing.ask(actor, id, dto.labId, dto.reason);
  }

  @OperatorMay("SUPPORT")
  @Post(":id/stay")
  @HttpCode(HttpStatus.OK)
  async stay(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    await this.closing.changeMind(actor, id);
    return { staying: true };
  }

  /** Owners only, and it cannot be undone. */
  @OperatorMay()
  @Post(":id/erase")
  @HttpCode(HttpStatus.OK)
  erase(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: LabIdDto,
  ) {
    return this.closing.erase(actor, id, dto.labId);
  }

  @OperatorMay("SUPPORT", "BILLING")
  @Put(":id/reports")
  setReports(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ReportsIncludedDto,
  ) {
    return this.laboratories.setReports(actor, id, dto.included);
  }
}

/** Whose test list a new laboratory gets its own copy of. */
@PlatformController("starter-tests")
export class PlatformStarterTestsController {
  constructor(private readonly starter: StarterTestsService) {}

  @Get()
  read() {
    return this.starter.read();
  }

  /** Owners only: that laboratory's prices go to every new one. */
  @OperatorMay()
  @Put()
  choose(@CurrentOperator() actor: Actor, @Body() dto: StarterTestsDto) {
    return this.starter.choose(actor, dto.tenantId);
  }
}

/** Laboratories an operator created, until their owner opens the email. */
@PlatformController("invitations")
export class PlatformInvitationsController {
  constructor(private readonly signups: SignupsService) {}

  @Get()
  list() {
    return this.signups.invitations();
  }

  @OperatorMay("SUPPORT")
  @Post()
  create(@CurrentOperator() actor: Actor, @Body() dto: NewLaboratoryDto) {
    return this.signups.invite(actor, dto);
  }

  @OperatorMay("SUPPORT")
  @Post(":id/send-again")
  @HttpCode(HttpStatus.OK)
  async sendAgain(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    await this.signups.sendAgain(actor, id);
    return { sent: true };
  }

  @OperatorMay("SUPPORT")
  @Delete(":id")
  async cancel(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    await this.signups.cancel(actor, id);
    return { cancelled: true };
  }
}

/** What broke, and for which laboratory (`ErrorListService` writes it). */
@PlatformController("errors")
export class PlatformErrorsController {
  constructor(private readonly errors: ErrorsService) {}

  @Get()
  async list(@Query() query: ErrorQueryDto) {
    const { rows, meta } = await this.errors.list(query);
    return withMeta(rows, meta);
  }

  @OperatorMay("SUPPORT")
  @Post(":id/resolve")
  @HttpCode(HttpStatus.OK)
  async resolve(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    await this.errors.resolve(actor, id);
    return { resolved: true };
  }
}

/** What laboratories asked for help with. */
@PlatformController("tickets")
export class PlatformTicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get()
  async list(@Query() query: TicketQueryDto) {
    const { rows, meta } = await this.tickets.list(query);
    return withMeta(rows, meta);
  }

  @OperatorMay("SUPPORT")
  @Post(":id/resolve")
  @HttpCode(HttpStatus.OK)
  async resolve(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ResolveTicketDto,
  ) {
    await this.tickets.resolve(actor, id, dto.answer);
    return { resolved: true };
  }
}

/** Telling every laboratory something, or one of them. */
@PlatformController("announcements")
export class PlatformAnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  @Get()
  async list(@Query() query: PaginationQueryDto) {
    const { rows, meta } = await this.announcements.list(query);
    return withMeta(rows, meta);
  }

  @OperatorMay("SUPPORT")
  @Post()
  create(@CurrentOperator() actor: Actor, @Body() dto: AnnouncementDto) {
    return this.announcements.create(actor, dto);
  }

  @OperatorMay("SUPPORT")
  @Post(":id/end")
  @HttpCode(HttpStatus.OK)
  async end(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    await this.announcements.end(actor, id);
    return { ended: true };
  }
}

/** The terms, the privacy policy and the data agreement. */
@PlatformController("agreements")
export class PlatformAgreementsController {
  constructor(private readonly agreements: AgreementsService) {}

  @Get()
  list() {
    return this.agreements.list();
  }

  /** Owners only: it is what the business is bound by. */
  @OperatorMay()
  @Post()
  publish(@CurrentOperator() actor: Actor, @Body() dto: AgreementDto) {
    return this.agreements.publish(actor, dto);
  }
}

/** How the business is doing, and whom to telephone. */
@PlatformController("metrics")
export class PlatformMetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get()
  read() {
    return this.metrics.read();
  }
}

@PlatformController("log")
export class PlatformLogController {
  constructor(private readonly log: PlatformLogService) {}

  @Get()
  async list(@Query() query: PaginationQueryDto) {
    const { rows, meta } = await this.log.list(query);
    return withMeta(rows, meta);
  }
}
