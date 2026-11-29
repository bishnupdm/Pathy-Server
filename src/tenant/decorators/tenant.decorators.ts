import { SetMetadata, createParamDecorator } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import type { Request } from "express";

import type { TenantContext } from "../types/tenant-context.js";

export const TENANT_OPTIONAL_KEY = "tenant:optional";

/**
 * Allows an authenticated route to run without an active tenant.
 *
 * Tenant context is default-required, mirroring authentication: a new
 * endpoint is tenant-scoped unless it says otherwise, so the failure mode of
 * forgetting is a refusal rather than a leak.
 *
 * Only the handful of endpoints that exist *before* a tenant is chosen use
 * this — identity, listing selectable laboratories, selecting one, signing
 * out.
 */
export const TenantOptional = () => SetMetadata(TENANT_OPTIONAL_KEY, true);

/**
 * Injects the request's tenant context.
 *
 * Populated by `TenantContextGuard`, so on a normal route it is always
 * present. On a `@TenantOptional()` or `@Public()` route it may be
 * undefined, which is why the type says so.
 */
export const CurrentTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): TenantContext | undefined =>
    context.switchToHttp().getRequest<Request>().tenantContext,
);
