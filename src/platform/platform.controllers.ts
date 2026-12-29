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
  LogQueryDto,
  NewLaboratoryDto,
  OperatorLoginDto,
  ReportsIncludedDto,
  SuspendDto,
} from "./dto/platform.dto.js";
import { CloseDto, LabIdDto } from "./dto/leaving.dto.js";
import {
  ConfirmedDto,
  NewOperatorDto,
  OperatorAccessDto,
  OperatorNameDto,
  OwnAuthenticatorDto,
  OwnPasswordDto,
  SetupDto,
  SetupTokenDto,
} from "./dto/team.dto.js";
import { ResolveTicketDto, TicketQueryDto } from "./dto/ticket.dto.js";
import { ErrorsService } from "./errors.service.js";
import { LaboratoriesService } from "./laboratories.service.js";
import { ClosingService } from "./leaving/closing.service.js";
import { MasterListsService } from "./master-data/master-lists.service.js";
import { forEyesOf, MetricsService } from "./metrics.service.js";
import { OperatorAccountService } from "./operator-account.service.js";
import {
  AnyOperator,
  BeforeSignIn,
  CurrentOperator,
  Me,
  OPERATOR_COOKIE,
  OPERATOR_COOKIE_PATH,
  OperatorMay,
  operatorToken,
  PlatformController,
} from "./operator.guard.js";
import { OperatorsService } from "./operators.service.js";
import type { OpenedSession, Operator } from "./operators.service.js";
import { PlatformLogService } from "./platform-log.service.js";
import type { Actor } from "./platform-log.service.js";
import { SignupsService } from "./signups.service.js";
import { SsoService } from "./sso.service.js";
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
    private readonly account: OperatorAccountService,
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

  @AnyOperator()
  @Get()
  current(@Me() me: Operator) {
    return me;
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
    const { email, password, code } = dto;
    return this.keep(
      response,
      await this.operators.signIn(email, password, code, request.ip ?? null),
    );
  }

  /** What the page behind an owner's link shows: whose it is, and the key for their app. */
  @BeforeSignIn()
  @Post("setup/check")
  @HttpCode(HttpStatus.OK)
  readLink(@Body() dto: SetupTokenDto) {
    if (this.sso.enabled) throw noSso("Sign in with your company account.");
    return this.account.readLink(dto.token);
  }

  /** Signs them in as well: they have just given a password and a code. */
  @BeforeSignIn()
  @Post("setup")
  @HttpCode(HttpStatus.OK)
  async useLink(
    @Body() dto: SetupDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (this.sso.enabled) throw noSso("Sign in with your company account.");
    return this.keep(response, await this.account.useLink(dto, request.ip ?? null));
  }

  private keep(response: Response, { operator, token, expiresAt }: OpenedSession): Operator {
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

/** Their own name and sign-in. What they may do is never theirs to change. */
@PlatformController("account")
export class PlatformAccountController {
  constructor(
    private readonly account: OperatorAccountService,
    private readonly sso: SsoService,
  ) {}

  @AnyOperator()
  @Get()
  async read(@Me() me: Operator, @Req() request: Request) {
    return {
      how: this.sso.enabled ? "sso" : "password",
      sessions: await this.account.sessions(me.id, operatorToken(request)),
    };
  }

  @AnyOperator()
  @Put()
  async rename(@CurrentOperator() actor: Actor, @Body() dto: OperatorNameDto) {
    await this.account.rename(actor, dto.name);
    return { name: dto.name };
  }

  @AnyOperator()
  @Put("password")
  async changePassword(
    @CurrentOperator() actor: Actor,
    @Req() request: Request,
    @Body() dto: OwnPasswordDto,
  ) {
    if (this.sso.enabled) throw noSso("You sign in with your company account.");
    await this.account.changePassword(actor, operatorToken(request), dto);
    return { changed: true };
  }

  @AnyOperator()
  @Post("authenticator")
  @HttpCode(HttpStatus.OK)
  newAuthenticator(@Me() me: Operator) {
    if (this.sso.enabled) throw noSso("You sign in with your company account.");
    return this.account.newAuthenticator(me.email);
  }

  @AnyOperator()
  @Put("authenticator")
  async changeAuthenticator(
    @CurrentOperator() actor: Actor,
    @Req() request: Request,
    @Body() dto: OwnAuthenticatorDto,
  ) {
    if (this.sso.enabled) throw noSso("You sign in with your company account.");
    await this.account.changeAuthenticator(actor, operatorToken(request), dto);
    return { changed: true };
  }

  @AnyOperator()
  @Delete("sessions")
  async signOutOthers(@CurrentOperator() actor: Actor, @Req() request: Request) {
    await this.account.signOutOthers(actor, operatorToken(request));
    return { signedOut: true };
  }
}

/** Owners only, all of it. Letting somebody in takes a code from the owner's own phone. */
@PlatformController("team")
export class PlatformTeamController {
  constructor(
    private readonly team: TeamService,
    private readonly operators: OperatorsService,
  ) {}

  @OperatorMay()
  @Get()
  list() {
    return this.team.list();
  }

  @OperatorMay()
  @Get(":id")
  read(@Param("id", ParseUUIDPipe) id: string) {
    return this.team.read(id);
  }

  @OperatorMay()
  @Post()
  async add(@CurrentOperator() actor: Actor, @Req() request: Request, @Body() dto: NewOperatorDto) {
    await this.confirm(request, dto.code);
    return this.team.add(actor, dto);
  }

  @OperatorMay()
  @Put(":id")
  async change(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
    @Body() dto: OperatorAccessDto,
  ) {
    const promoted = dto.role === "OWNER" && (await this.team.read(id)).role !== "OWNER";
    if (promoted) await this.confirm(request, dto.code);
    return this.team.change(actor, id, dto, promoted);
  }

  @OperatorMay()
  @Post(":id/link")
  @HttpCode(HttpStatus.OK)
  async newLink(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
    @Body() dto: ConfirmedDto,
  ) {
    await this.confirm(request, dto.code);
    return this.team.newLink(actor, id);
  }

  @OperatorMay()
  @Post(":id/retire")
  @HttpCode(HttpStatus.OK)
  retire(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    return this.team.retire(actor, id);
  }

  @OperatorMay()
  @Post(":id/restore")
  @HttpCode(HttpStatus.OK)
  async restore(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
    @Body() dto: ConfirmedDto,
  ) {
    await this.confirm(request, dto.code);
    return this.team.restore(actor, id);
  }

  private confirm(request: Request, code = ""): Promise<void> {
    return this.operators.confirm(request.operator?.id ?? "", operatorToken(request), code);
  }
}

@PlatformController("laboratories")
export class PlatformLaboratoriesController {
  constructor(
    private readonly laboratories: LaboratoriesService,
    private readonly agreements: AgreementsService,
    private readonly closing: ClosingService,
    private readonly master: MasterListsService,
  ) {}

  @OperatorMay("laboratories:view")
  @Get()
  async list(@Query() query: LaboratoryQueryDto) {
    const { rows, meta } = await this.laboratories.list(query);
    return withMeta(rows, meta);
  }

  @OperatorMay("laboratories:view")
  @Get(":id")
  async read(@Param("id", ParseUUIDPipe) id: string) {
    const [laboratory, closure, agreements] = await Promise.all([
      this.laboratories.read(id),
      this.closing.read(id),
      this.agreements.ofLaboratory(id),
    ]);
    return { ...laboratory, closure, agreements };
  }

  @OperatorMay("laboratories:manage")
  @Post(":id/approve")
  @HttpCode(HttpStatus.OK)
  approve(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    return this.laboratories.approve(actor, id);
  }

  @OperatorMay("laboratories:manage")
  @Post(":id/suspend")
  @HttpCode(HttpStatus.OK)
  suspend(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SuspendDto,
  ) {
    return this.laboratories.suspend(actor, id, dto.reason);
  }

  @OperatorMay("laboratories:manage")
  @Post(":id/reopen")
  @HttpCode(HttpStatus.OK)
  reopen(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    return this.laboratories.reopen(actor, id);
  }

  /** A copy of the master test list, for one that has no tests. */
  @OperatorMay("laboratories:manage")
  @Post(":id/starter-tests")
  @HttpCode(HttpStatus.OK)
  giveTests(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    return this.master.give(actor, id);
  }

  /** With thirty days' notice while anybody can sign in, and at once when nobody can. */
  @OperatorMay("laboratories:manage")
  @Post(":id/close")
  @HttpCode(HttpStatus.OK)
  close(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CloseDto,
  ) {
    return this.closing.ask(actor, id, dto.labId, dto.reason);
  }

  @OperatorMay("laboratories:manage")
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

  @OperatorMay("laboratories:manage", "billing:manage")
  @Put(":id/reports")
  setReports(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ReportsIncludedDto,
  ) {
    return this.laboratories.setReports(actor, id, dto.included);
  }
}

/** Laboratories an operator created, until their owner opens the email. */
@PlatformController("invitations")
export class PlatformInvitationsController {
  constructor(private readonly signups: SignupsService) {}

  @OperatorMay("laboratories:view")
  @Get()
  list() {
    return this.signups.invitations();
  }

  @OperatorMay("laboratories:manage")
  @Post()
  create(@CurrentOperator() actor: Actor, @Body() dto: NewLaboratoryDto) {
    return this.signups.invite(actor, dto);
  }

  @OperatorMay("laboratories:manage")
  @Post(":id/send-again")
  @HttpCode(HttpStatus.OK)
  async sendAgain(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    await this.signups.sendAgain(actor, id);
    return { sent: true };
  }

  @OperatorMay("laboratories:manage")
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

  @OperatorMay("errors:view")
  @Get()
  async list(@Query() query: ErrorQueryDto) {
    const { rows, meta } = await this.errors.list(query);
    return withMeta(rows, meta);
  }

  @OperatorMay("errors:manage")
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

  @OperatorMay("tickets:view")
  @Get()
  async list(@Query() query: TicketQueryDto) {
    const { rows, meta } = await this.tickets.list(query);
    return withMeta(rows, meta);
  }

  @OperatorMay("tickets:manage")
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

  @OperatorMay("announcements:view")
  @Get()
  async list(@Query() query: PaginationQueryDto) {
    const { rows, meta } = await this.announcements.list(query);
    return withMeta(rows, meta);
  }

  @OperatorMay("announcements:manage")
  @Post()
  create(@CurrentOperator() actor: Actor, @Body() dto: AnnouncementDto) {
    return this.announcements.create(actor, dto);
  }

  @OperatorMay("announcements:manage")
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

  @OperatorMay("agreements:view")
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

  /** The first page, so it is everybody's, less what they may not see. */
  @AnyOperator()
  @Get()
  async read(@Me() me: Operator) {
    return forEyesOf(me, await this.metrics.read());
  }

  /** What is waiting, for the menu. One they may not see is left out, not zero. */
  @AnyOperator()
  @Get("waiting")
  waiting(@Me() me: Operator) {
    return this.metrics.waiting(me.permissions);
  }
}

@PlatformController("log")
export class PlatformLogController {
  constructor(private readonly log: PlatformLogService) {}

  @OperatorMay("log:view")
  @Get()
  async list(@Query() query: LogQueryDto) {
    const { rows, meta } = await this.log.list(query);
    return withMeta(rows, meta);
  }
}
