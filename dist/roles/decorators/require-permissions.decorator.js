import { SetMetadata } from "@nestjs/common";
export const REQUIRED_PERMISSIONS_KEY = "rbac:requiredPermissions";
export const RequirePermissions = (...permissions) => SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions);
//# sourceMappingURL=require-permissions.decorator.js.map