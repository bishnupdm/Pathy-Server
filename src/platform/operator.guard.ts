import {
  applyDecorators,
  Controller,
  createParamDecorator,
  ForbiddenException,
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
import { addressCheck } from "./operator-addresses.js";
import { OperatorsService } from "./operators.service.js";
import type { OperatorPermission } from "./operator-access.js";
import type { Operator } from "./operators.service.js";
import type { Actor } from "./platform-log.service.js";

export const OPERATOR_COOKIE = "labman_operator";
export const OPERATOR_COOKIE_PATH = "/api/v1/platform";

const BEFORE_SIGN_IN = "platform:before-sign-in";
/** The one kind of platform route that needs no operator: signing in and out. */
export const BeforeSignIn = () => SetMetadata(BEFORE_SIGN_IN, true);

export const OPERATOR_MAY = "platform:operator-may";
/**
 * What it takes to use a route: any one of these. An owner always may, so
 * `@OperatorMay()` alone means owners only.
 */
export const OperatorMay = (...permissions: OperatorPermission[]) =>
  SetMetadata(OPERATOR_MAY, permissions);

export const ANY_OPERATOR = "platform:any-operator";
/** For what is the caller's own, or leaves out by itself what they may not see. */
export const AnyOperator = () => SetMetadata(ANY_OPERATOR, true);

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
  private readonly allowsAddress: (address: string | undefined) => boolean;

  constructor(
    private readonly reflector: Reflector,
    private readonly operators: OperatorsService,
    config: ConfigService,
  ) {
    const { platform } = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY);
    this.origins = platform.adminOrigins;
    this.allowsAddress = addressCheck(platform.operatorAddresses);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const origin = request.header("origin");
    // A browser names the origin on every request but a plain read of its own.
    const known = origin === undefined ? request.method === "GET" : this.origins.includes(origin);
    if (this.origins.length === 0 || !known || !this.allowsAddress(request.ip)) {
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

    // A route that says nothing is an owner's, rather than open by accident.
    const handler = context.getHandler();
    const may = this.reflector.get<OperatorPermission[] | undefined>(OPERATOR_MAY, handler);
    if (
      operator.role !== "OWNER" &&
      !this.reflector.get<boolean | undefined>(ANY_OPERATOR, handler) &&
      !may?.some((permission) => operator.permissions.includes(permission))
    ) {
      throw new ForbiddenException({
        code: ApiErrorCode.FORBIDDEN,
        message: "Your access does not include this. Ask an owner.",
      });
    }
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

/** Everything about the caller, for a route that answers them differently. */
export const Me = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const { operator } = context.switchToHttp().getRequest<Request>();
  if (!operator) throw new UnauthorizedException({ code: ApiErrorCode.UNAUTHENTICATED });
  return operator;
});

export function operatorToken(request: Request): string | null {
  const value = (request.cookies as Record<string, unknown> | undefined)?.[OPERATOR_COOKIE];
  return typeof value === "string" && value !== "" ? value : null;
}
