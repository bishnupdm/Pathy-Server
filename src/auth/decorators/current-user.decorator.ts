import { createParamDecorator } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import type { Request } from "express";

import type { AuthenticatedUser } from "../types/authenticated-user.js";

/**
 * Injects the authenticated caller into a handler.
 *
 *   @Get("me")
 *   me(@CurrentUser() user: AuthenticatedUser) { … }
 *
 * Only ever populated by `JwtAuthGuard`, so a handler that receives one can
 * rely on the session having been verified. On a `@Public()` route it is
 * undefined — which is why the return type is nullable and callers must say
 * what they do about that.
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser | undefined =>
    context.switchToHttp().getRequest<Request>().user,
);
