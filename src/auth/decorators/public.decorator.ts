import { SetMetadata } from "@nestjs/common";

export const IS_PUBLIC_KEY = "auth:isPublic";

/**
 * Opts a route out of authentication.
 *
 * Authentication is default-deny: `JwtAuthGuard` is registered globally, so
 * every route requires a valid session unless it carries this decorator.
 * Forgetting to protect a new endpoint is therefore impossible; exposing one
 * is a deliberate, greppable act.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
