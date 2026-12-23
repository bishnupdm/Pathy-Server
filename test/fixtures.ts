import type { Server } from "node:http";

import { Test as NestTest } from "@nestjs/testing";
import type { TestingModule } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import { DataSource, In } from "typeorm";

import { AppModule } from "../src/app.module.js";
import { PasswordService } from "../src/auth/password.service.js";
import { Branch } from "../src/branch/entities/branch.entity.js";
import { BranchMembership } from "../src/branch/entities/branch-membership.entity.js";
import { Department } from "../src/master-data/entities/department.entity.js";
import { MembershipRole } from "../src/roles/entities/membership-role.entity.js";
import { Permission } from "../src/roles/entities/permission.entity.js";
import { Role } from "../src/roles/entities/role.entity.js";
import { RolePermission } from "../src/roles/entities/role-permission.entity.js";
import { TenantMembership } from "../src/tenant/entities/tenant-membership.entity.js";
import { Tenant } from "../src/tenant/entities/tenant.entity.js";
import type { TenantContext } from "../src/tenant/types/tenant-context.js";
import { PERMISSION_CODES } from "../src/roles/permission-catalogue.js";
import { User } from "../src/users/entities/user.entity.js";

/** Tables emptied between tests, children before parents. */
const TABLES_IN_DELETE_ORDER = [
  "sessions",
  "number_counters",
  "report_link_accesses",
  "report_deliveries",
  "report_versions",
  "reports",
  "report_signatories",
  "critical_value_acknowledgements",
  "result_versions",
  "results",
  "narrative_result_versions",
  "narrative_results",
  "micro_susceptibilities",
  "micro_isolates",
  "micro_result_versions",
  "micro_results",
  "external_referral_events",
  "external_referrals",
  "external_test_mappings",
  "external_laboratory_branches",
  "external_laboratories",
  "sample_events",
  "sample_items",
  "samples",
  "payments",
  "invoices",
  // Document templates (docs/UI_IMPLEMENTATION_PLAN.md §AD). After the two
  // documents that stamp a version, because `invoices` and `payments` hold
  // a RESTRICT key onto `document_template_versions` — the same ordering
  // rule the rest of this list follows.
  "document_template_versions",
  "document_templates",
  "lab_branding",
  "order_items",
  "orders",
  "visits",
  "patient_delivery_consents",
  "patients",
  "files",
  "branch_memberships",
  "membership_roles",
  "role_permissions",
  "roles",
  "package_tests",
  "packages",
  "reference_ranges",
  "test_parameter_options",
  "test_parameters",
  "test_templates",
  "tests",
  "doctors",
  "containers",
  "narrative_templates",
  "sample_types",
  "departments",
  "organisms",
  "antibiotics",
  "tenant_memberships",
  "branches",
  "users",
  "tenants",
];

/**
 * `permissions` is deliberately absent from that list. It is global reference
 * data seeded by migration, not tenant data — truncating it between tests
 * would empty the catalogue every role grant depends on.
 */

export interface TenantFixture {
  tenant: Tenant;
  user: User;
  membership: TenantMembership;
  branch: Branch;
  department: Department;
  role: Role;
  context: TenantContext;
  password: string;
}

export async function createTestingApp(): Promise<TestingModule> {
  return NestTest.createTestingModule({ imports: [AppModule] }).compile();
}

export async function truncateAll(dataSource: DataSource): Promise<void> {
  await dataSource.query(
    `TRUNCATE TABLE ${TABLES_IN_DELETE_ORDER.map((t) => `"${t}"`).join(", ")} CASCADE`,
  );
}

/**
 * Builds one fully-populated laboratory: a tenant, a branch, a user with an
 * active membership and branch access, a role holding `permissions`, and one
 * piece of master data to attempt cross-tenant access against.
 *
 * Two of these, built independently, are what every isolation test compares.
 *
 * `permissions` defaults to the full catalogue so isolation tests — which are
 * about tenancy, not authorisation — are not incidentally blocked by a
 * missing grant. RBAC tests pass an explicit, narrower set.
 */
export async function seedTenant(
  dataSource: DataSource,
  passwords: PasswordService,
  code: string,
  permissions: readonly string[] = PERMISSION_CODES,
): Promise<TenantFixture> {
  const password = `password-for-${code}`;

  const tenant = await dataSource.getRepository(Tenant).save({
    name: `${code} Laboratories`,
    code,
    status: "ACTIVE" as const,
  });

  const user = await dataSource.getRepository(User).save({
    email: `user@${code.toLowerCase()}.test`,
    name: `${code} User`,
    passwordHash: await passwords.hash(password),
    status: "ACTIVE" as const,
  });

  const membership = await dataSource.getRepository(TenantMembership).save({
    tenantId: tenant.id,
    userId: user.id,
    status: "ACTIVE" as const,
  });

  const branch = await dataSource.getRepository(Branch).save({
    tenantId: tenant.id,
    name: `${code} Main`,
    code: "MAIN",
    status: "ACTIVE" as const,
  });

  await dataSource.getRepository(BranchMembership).save({
    tenantId: tenant.id,
    membershipId: membership.id,
    branchId: branch.id,
  });

  const role = await dataSource.getRepository(Role).save({
    tenantId: tenant.id,
    name: `${code} Role`,
    description: null,
  });

  if (permissions.length > 0) {
    const rows = await dataSource
      .getRepository(Permission)
      .find({ where: { code: In([...permissions]) } });

    await dataSource
      .getRepository(RolePermission)
      .save(rows.map((permission) => ({ roleId: role.id, permissionId: permission.id })));
  }

  await dataSource.getRepository(MembershipRole).save({
    tenantId: tenant.id,
    membershipId: membership.id,
    roleId: role.id,
  });

  const department = await dataSource.getRepository(Department).save({
    tenantId: tenant.id,
    name: "Biochemistry",
    // Same code in both tenants on purpose: uniqueness is tenant-scoped.
    code: "BIO",
    status: "ACTIVE" as const,
  });

  return {
    tenant,
    user,
    membership,
    branch,
    department,
    role,
    password,
    context: {
      tenantId: tenant.id,
      tenantCode: tenant.code,
      userId: user.id,
      membershipId: membership.id,
      authorizedBranchIds: [branch.id],
      permissions: new Set(permissions),
    },
  };
}

export interface ColleagueFixture {
  user: User;
  membership: TenantMembership;
  role: Role;
  password: string;
}

/**
 * A second person in an existing laboratory.
 *
 * Separation of duties is not testable with one user: "a result cannot be
 * verified by the person who entered it" needs a second person who can see
 * the same branch and holds their own grants. Everything tenant-owned is
 * reused from the fixture — the same tenant, the same branch — because the
 * rule under test is about *who*, not about where.
 */
export async function seedColleague(
  dataSource: DataSource,
  passwords: PasswordService,
  fixture: TenantFixture,
  code: string,
  permissions: readonly string[] = PERMISSION_CODES,
): Promise<ColleagueFixture> {
  const password = `password-for-${code}`;

  const user = await dataSource.getRepository(User).save({
    email: `${code.toLowerCase()}@${fixture.tenant.code.toLowerCase()}.test`,
    name: `${code} User`,
    passwordHash: await passwords.hash(password),
    status: "ACTIVE" as const,
  });

  const membership = await dataSource.getRepository(TenantMembership).save({
    tenantId: fixture.tenant.id,
    userId: user.id,
    status: "ACTIVE" as const,
  });

  await dataSource.getRepository(BranchMembership).save({
    tenantId: fixture.tenant.id,
    membershipId: membership.id,
    branchId: fixture.branch.id,
  });

  const role = await dataSource.getRepository(Role).save({
    tenantId: fixture.tenant.id,
    name: `${fixture.tenant.code} ${code} Role`,
    description: null,
  });

  if (permissions.length > 0) {
    const rows = await dataSource
      .getRepository(Permission)
      .find({ where: { code: In([...permissions]) } });

    await dataSource
      .getRepository(RolePermission)
      .save(rows.map((permission) => ({ roleId: role.id, permissionId: permission.id })));
  }

  await dataSource.getRepository(MembershipRole).save({
    tenantId: fixture.tenant.id,
    membershipId: membership.id,
    roleId: role.id,
  });

  return { user, membership, role, password };
}

/**
 * Typed access to a response body.
 *
 * Supertest types `response.body` as `any`, which would spray unsafe-access
 * lint errors through every HTTP test — or, worse, invite turning those rules
 * off for test files. The project treats untyped data crossing a boundary as
 * a real risk, so the assertion is confined to these two helpers and named
 * where it happens, rather than repeated at every call site.
 */
interface SuccessEnvelope<T> {
  data: T;
}

interface ErrorEnvelope {
  error: { code: string; message: string; details?: string[] };
}

export function dataOf<T>(response: { body: unknown }): T {
  return (response.body as SuccessEnvelope<T>).data;
}

export function errorOf(response: { body: unknown }): ErrorEnvelope["error"] {
  return (response.body as ErrorEnvelope).error;
}

export interface MeResponse {
  userId: string;
  email: string;
  activeTenant: {
    tenantId: string;
    tenantCode: string;
    membershipId: string;
    authorizedBranchIds: string[];
    roles: { id: string; name: string }[];
    permissions: string[];
  } | null;
}

export interface TokenResponse {
  accessToken: string;
  tokenType: string;
  expiresIn: number;
  expiresAt: string;
}

export interface TenantListResponse {
  tenants: { membershipId: string; tenantId: string; tenantName: string; tenantCode: string }[];
}

export interface ProbeResponse {
  tenantId?: string;
  branches?: string[];
}

/**
 * The underlying HTTP server, typed.
 *
 * `app.getHttpServer()` is declared as `any`; the same reasoning as `dataOf`
 * applies — confine the assertion to one place rather than repeat it.
 */
export function httpServer(app: INestApplication): Server {
  return app.getHttpServer() as Server;
}
