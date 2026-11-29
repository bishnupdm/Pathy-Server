import { SetMetadata } from "@nestjs/common";

export const REQUIRED_PERMISSIONS_KEY = "rbac:requiredPermissions";

/**
 * Declares the permissions a route requires.
 *
 *   @RequirePermissions("patient:create")
 *   @Post()
 *   create(...) { … }
 *
 * **All** listed permissions are required, not any. A route asking for two is
 * asking for both; the opposite convention makes it easy to write a route
 * that grants more than its author intended.
 *
 * A route with no decorator requires no permission — but it still requires a
 * valid session and an active tenant, which the rest of the guard chain
 * enforces. Permissions are not default-deny because there is no sensible
 * default permission to demand; the decorator is how a route states its own.
 */
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions);
