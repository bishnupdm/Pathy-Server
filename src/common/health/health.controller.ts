import { Controller, Get, HttpStatus, Res, VERSION_NEUTRAL } from "@nestjs/common";
import type { Response } from "express";

import { Public } from "../../auth/decorators/public.decorator.js";
import { RequestCost } from "../../auth/decorators/request-cost.decorator.js";

import { HealthService } from "./health.service.js";
import type { HealthReport } from "./health.service.js";

/**
 * Operational health endpoint.
 *
 * Served at `/health` — outside the `/api` prefix and unversioned — because
 * load balancers, container orchestrators and uptime monitors need one URL
 * that survives every future API version (`VERSION_NEUTRAL`).
 *
 * Status code and body both carry the verdict: 200 when every dependency is
 * up, 503 when one is not, with the report itself in the body either way so
 * a probe failure says which dependency broke. `passthrough` lets the status
 * be set while the response still flows through the envelope interceptor.
 *
 * `@Public()` because a monitor has no credentials — and a health check that
 * required them would report the authentication system's health rather than
 * the service's. It exposes no data beyond liveness and dependency state.
 *
 * Never counted against the request limit: it has to answer when everything
 * else is refusing.
 */
@Public()
@RequestCost(0)
@Controller({ path: "health", version: VERSION_NEUTRAL })
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  async check(@Res({ passthrough: true }) response: Response): Promise<HealthReport> {
    const report = await this.healthService.check();

    response.status(report.status === "ok" ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);

    return report;
  }
}
