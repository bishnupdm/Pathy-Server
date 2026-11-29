import { SetMetadata, createParamDecorator } from "@nestjs/common";
export const TENANT_OPTIONAL_KEY = "tenant:optional";
export const TenantOptional = () => SetMetadata(TENANT_OPTIONAL_KEY, true);
export const CurrentTenant = createParamDecorator((_data, context) => context.switchToHttp().getRequest().tenantContext);
//# sourceMappingURL=tenant.decorators.js.map