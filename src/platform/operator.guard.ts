import {
  applyDecorators,
  Controller,
  createParamDecorator,
  Injectable,
  NotFoundException,
  SetMetadata,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";

import { Public } from "../auth/decorators/public.decorator.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import { OperatorsService } from "./operators.service.js";
import type { Operator } from "./operators.service.js";
import type { Actor } from "./platform-log.service.js";

export const OPERATOR_COOKIE = "labman_operator";
export const OPERATOR_COOKIE_PATH = "/api/v1/platform";

const BEFORE_SIGN_IN = "platform:before-sign-in";
/** The one kind of platform route that needs no operator: signing in and out. */
export const BeforeSignIn = () => SetMetadata(BEFORE_SIGN_IN, true);

declare module "express" {
  interface Request {
    operator?: Operator;
  }
}

/**
 * Lets operators in and nobody else.
 *
 * A laboratory's access token is not looked at. The laboratories' application
 * is on a neighbouring address, so the browser would attach this cookie to a
 * request made from there too: a request naming any origin but the admin
 * site's is refused before the cookie is read.
 */
@Injectable()
export class OperatorGuard implements CanActivate {
  private readonly origins: readonly string[];

  constructor(
    private readonly reflector: Reflector,
    private readonly operators: OperatorsService,
    config: ConfigService,
  ) {
    this.origins = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).platform.adminOrigins;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const origin = request.header("origin");
    // A browser names the origin on every request but a plain read of its own.
    const known = origin === undefined ? request.method === "GET" : this.origins.includes(origin);
    if (this.origins.length === 0 || !known) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Not found." });
    }

    if (this.reflector.get<boolean | undefined>(BEFORE_SIGN_IN, context.getHandler())) return true;

    const token = operatorToken(request);
    const operator = token === null ? null : await this.operators.resolve(token);
    if (!operator) {
      throw new UnauthorizedException({
        code: ApiErrorCode.UNAUTHENTICATED,
        message: "Sign in to the admin site.",
      });
    }
    request.operator = operator;
    return true;
  }
}

/**
 * Every platform controller is declared with this, never with `@Controller`:
 * it takes the route out of laboratory sign-in and puts the guard above on it
 * in one step, so neither can be done without the other.
 */
export const PlatformController = (path: string) =>
  applyDecorators(
    Controller({ path: path === "" ? "platform" : `platform/${path}`, version: "1" }),
    Public(),
    UseGuards(OperatorGuard),
  );

export const CurrentOperator = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const request = context.switchToHttp().getRequest<Request>();
  const operator = request.operator;
  if (!operator) throw new UnauthorizedException({ code: ApiErrorCode.UNAUTHENTICATED });
  return {
    operatorId: operator.id,
    name: operator.name,
    ipAddress: request.ip ?? null,
  } satisfies Actor;
});

export function operatorToken(request: Request): string | null {
  const value = (request.cookies as Record<string, unknown> | undefined)?.[OPERATOR_COOKIE];
  return typeof value === "string" && value !== "" ? value : null;
}
