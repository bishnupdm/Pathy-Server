import { ForbiddenException, Injectable } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import type { Request } from "express";

import { ApiErrorCode } from "../common/http/api-error-code.js";

/**
 * The person who owns the account, and nobody else there.
 *
 * Not a permission: what is behind it is between them and the business selling
 * this, and an administrator must not be able to give it away.
 */
@Injectable()
export class AccountOwnerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.switchToHttp().getRequest<Request>().tenantContext?.isOwner) return true;
    throw new ForbiddenException({
      code: ApiErrorCode.FORBIDDEN,
      message: "Only the account owner can do this.",
    });
  }
}
