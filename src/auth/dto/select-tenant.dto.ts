import { IsUUID } from "class-validator";

export class SelectTenantDto {
  /**
   * The laboratory to work in.
   *
   * This is the one client-supplied tenant identifier the system accepts, and
   * it is a *request to select*, never authority: it is resolved against the
   * caller's memberships and refused unless an active one exists
   * (docs/MULTI_TENANCY.md §7).
   */
  @IsUUID()
  tenantId!: string;
}
