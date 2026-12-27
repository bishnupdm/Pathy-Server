import { timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { RawBodyRequest } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request, Response } from "express";

import { Public } from "../auth/decorators/public.decorator.js";
import { ErrorListService } from "../common/alerts/error-list.service.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import { DeliveryWorkerService } from "../reports/delivery/delivery-worker.service.js";
import { AGREEMENT_KINDS, AgreementsService } from "./agreements.service.js";
import { ChargesService } from "./billing/charges.service.js";
import { ForgedMessageError, PAYMENT_PROVIDER } from "./billing/payment-provider.js";
import type { PaymentProvider } from "./billing/payment-provider.js";
import { PlansService } from "./billing/plans.service.js";
import { PlatformSettingsService } from "./billing/settings.service.js";
import { AgreementVersionDto } from "./dto/announcement.dto.js";
import { ExportsService } from "./leaving/exports.service.js";
import { PlatformWorkerService } from "./platform-worker.service.js";
import { SignupsService } from "./signups.service.js";

/** The price page. */
@Public()
@Controller({ path: "plans", version: "1" })
export class PublicPlansController {
  constructor(
    private readonly plans: PlansService,
    private readonly settings: PlatformSettingsService,
    private readonly signups: SignupsService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  async list() {
    const [plans, settings] = await Promise.all([this.plans.onSale(), this.settings.read()]);
    const { trialDays } = this.config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).platform;
    return {
      plans,
      taxRate: settings.sellerGstin === null ? null : settings.taxRate,
      trialDays,
      signupOpen: this.signups.open(),
      contact: { email: settings.sellerEmail, phone: settings.sellerPhone },
    };
  }
}

/** The words somebody signing up agrees to: /legal/terms, /legal/data-agreement. */
@Public()
@Controller({ path: "legal", version: "1" })
export class PublicLegalController {
  constructor(private readonly agreements: AgreementsService) {}

  @Get()
  list() {
    return this.agreements.current();
  }

  @Get(":kind")
  read(@Param("kind") kind: string, @Query() query: AgreementVersionDto) {
    const known = AGREEMENT_KINDS.find((one) => one === kind.toUpperCase().replaceAll("-", "_"));
    if (!known) throw notHere();
    return this.agreements.read(known, query.version ?? null);
  }
}

/** What the payment company tells this server. Trusted for its signature alone. */
@Public()
@Controller({ path: "webhooks/razorpay", version: "1" })
export class PaymentWebhookController {
  constructor(
    private readonly charges: ChargesService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  /** Anything but a 2xx and they send it again, which is what a failure needs. */
  @Post()
  @HttpCode(HttpStatus.OK)
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Headers("x-razorpay-signature") signature?: string,
  ) {
    if (!this.provider.available() || request.rawBody === undefined) throw notHere();
    try {
      const paid = this.provider.read(request.rawBody, signature);
      if (paid) await this.charges.paidThrough(paid.linkId, paid.paymentId);
      return { received: true };
    } catch (error) {
      if (!(error instanceof ForgedMessageError)) throw error;
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: "The signature does not match.",
      });
    }
  }
}

/** A laboratory's own data, for whoever holds the ticket (`ExportsService`). */
@Public()
@Controller({ path: "exports", version: "1" })
export class ExportDownloadController {
  constructor(
    private readonly downloads: ExportsService,
    private readonly errors: ErrorListService,
  ) {}

  @Get(":ticket")
  async download(@Param("ticket") ticket: string, @Res() response: Response) {
    const { name, parts } = await this.downloads.open(ticket);
    response.set({
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${name}"`,
    });
    try {
      await pipeline(Readable.from(parts, { objectMode: false }), response);
    } catch (error) {
      // Cut off, so that the browser says it failed rather than keeping half.
      response.destroy();
      if ((error as { code?: string }).code === "ERR_STREAM_PREMATURE_CLOSE") return;
      new Logger(ExportDownloadController.name).error("A download failed", (error as Error).stack);
      this.errors.record({ where: "Data download", error });
    }
  }
}

/**
 * Runs the background work once, for a host with no process that stays up
 * (docs/DEPLOYMENT.md). `Authorization: Bearer <CRON_SECRET>`, as Vercel sends.
 */
@Public()
@Controller({ path: "jobs/run", version: "1" })
export class JobsController {
  private readonly secret: Buffer;

  constructor(
    private readonly worker: PlatformWorkerService,
    private readonly deliveries: DeliveryWorkerService,
    config: ConfigService,
  ) {
    this.secret = Buffer.from(
      `Bearer ${config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).platform.cronSecret}`,
    );
  }

  @Get()
  async run(@Headers("authorization") authorization = "") {
    const given = Buffer.from(authorization);
    const set = this.secret.length > "Bearer ".length;
    if (!set || given.length !== this.secret.length || !timingSafeEqual(given, this.secret)) {
      throw notHere();
    }
    // Reports waiting to be emailed, where nothing stays running to send them.
    await this.deliveries.drain();
    return this.worker.runAll();
  }
}

const notHere = () =>
  new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Not found." });
