import { HttpException, HttpStatus, Injectable } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";

import { ApiErrorCode } from "../http/api-error-code.js";
import { FeaturesService } from "./features.service.js";
import { REQUIRED_FEATURE_KEY } from "./require-feature.decorator.js";
import type { FeatureName } from "./feature.js";

/**
 * Enforces `@RequiresFeature`.
 *
 * Last in `RequestContextGuard`, after permissions, and the order is the
 * point: a caller who lacks `report:generate` is refused for lacking it and
 * never learns whether this laboratory has reports at all. Only a caller
 * who *would* have been allowed sees the upsell — which is the same
 * reasoning that makes another tenant's record a 404 rather than a 403.
 *
 * 402 rather than 501: the capability exists in this build and is switched
 * off for this deployment. A client can tell from `FEATURE_NOT_ENABLED`
 * that retrying is pointless without treating it as a bad request.
 */
@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly features: FeaturesService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<FeatureName | undefined>(
      REQUIRED_FEATURE_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!required) return true;
    const { tenantContext } = context.switchToHttp().getRequest<Request>();
    if (this.features.isEnabled(required, tenantContext)) return true;

    throw new HttpException(
      {
        code: ApiErrorCode.FEATURE_NOT_ENABLED,
        message: this.features.reasonFor(required, tenantContext) ?? "This feature is not enabled.",
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}
