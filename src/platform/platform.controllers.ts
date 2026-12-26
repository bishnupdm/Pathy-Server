import {
  Body,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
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

import { withMeta } from "../common/http/api-response.js";
import { PaginationQueryDto } from "../common/http/pagination.dto.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import {
  LaboratoryQueryDto,
  NewLaboratoryDto,
  OperatorLoginDto,
  ReportsIncludedDto,
  SuspendDto,
} from "./dto/platform.dto.js";
import { LaboratoriesService } from "./laboratories.service.js";
import {
  BeforeSignIn,
  CurrentOperator,
  OPERATOR_COOKIE,
  OPERATOR_COOKIE_PATH,
  operatorToken,
  PlatformController,
} from "./operator.guard.js";
import { OperatorsService } from "./operators.service.js";
import { PlatformLogService } from "./platform-log.service.js";
import type { Actor } from "./platform-log.service.js";
import { SignupsService } from "./signups.service.js";

/** The admin site's own session (docs/API.md §25). */
@PlatformController("session")
export class PlatformSessionController {
  private readonly cookie: CookieOptions;

  constructor(
    private readonly operators: OperatorsService,
    config: ConfigService,
  ) {
    this.cookie = {
      httpOnly: true,
      secure: config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).nodeEnv === "production",
      sameSite: "strict",
      path: OPERATOR_COOKIE_PATH,
    };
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

@PlatformController("laboratories")
export class PlatformLaboratoriesController {
  constructor(private readonly laboratories: LaboratoriesService) {}

  @Get()
  async list(@Query() query: LaboratoryQueryDto) {
    const { rows, meta } = await this.laboratories.list(query);
    return withMeta(rows, meta);
  }

  @Post(":id/approve")
  @HttpCode(HttpStatus.OK)
  approve(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    return this.laboratories.approve(actor, id);
  }

  @Post(":id/suspend")
  @HttpCode(HttpStatus.OK)
  suspend(
    @CurrentOperator() actor: Actor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SuspendDto,
  ) {
    return this.laboratories.suspend(actor, id, dto.reason);
  }

  @Post(":id/reopen")
  @HttpCode(HttpStatus.OK)
  reopen(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    return this.laboratories.reopen(actor, id);
  }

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

  @Get()
  list() {
    return this.signups.invitations();
  }

  @Post()
  create(@CurrentOperator() actor: Actor, @Body() dto: NewLaboratoryDto) {
    return this.signups.invite(actor, dto);
  }

  @Post(":id/send-again")
  @HttpCode(HttpStatus.OK)
  async sendAgain(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    await this.signups.sendAgain(actor, id);
    return { sent: true };
  }

  @Delete(":id")
  async cancel(@CurrentOperator() actor: Actor, @Param("id", ParseUUIDPipe) id: string) {
    await this.signups.cancel(actor, id);
    return { cancelled: true };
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
