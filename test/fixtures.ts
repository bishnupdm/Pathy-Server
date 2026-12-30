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
import { MembershipPermission } from "../src/roles/entities/membership-permission.entity.js";
import { Permission } from "../src/roles/entities/permission.entity.js";
import { Role } from "../src/roles/entities/role.entity.js";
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
  "expenses",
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
  "file_contents",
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
  "audit_logs",
  "lab_signups",
  "platform_audit_logs",
  "platform_sessions",
  "platform_emails",
  "data_exports",
  "laboratory_closures",
  "support_tickets",
  "platform_announcements",
  "legal_acceptances",
  "legal_documents",
  "platform_payment_links",
  "platform_invoices",
  "platform_invoice_counters",
  "billing_details",
  "subscriptions",
  "plans",
  "platform_jobs",
  "platform_operators",
  "sign_in_throttles",
  "request_counts",
  "server_errors",
  "users",
  "tenants",
];

/**
 * `permissions` is deliberately absent from that list. It is global reference
 * data seeded by migration, not tenant data — truncating it between tests
 * would empty the catalogue every role grant depends on.
 */

export interface TenantFixture {
  /**
   * The short name the suite knows this laboratory by — `ALPHA`, `BETA`.
   *
   * Not its Lab ID. `tenants.code` must be nine characters of letters and
   * digits (`ck_tenants_code_format`), so the label and the id stopped being
   * the same string; emails and role names are still built from the label,
   * which is what keeps `zara@alpha.test` readable in a spec.
   */
  label: string;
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
  // One row that is always there, put back to how a new database has it.
  await dataSource.query(`DELETE FROM "platform_settings"`);
  await dataSource.query(`INSERT INTO "platform_settings" DEFAULT VALUES`);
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
/**
 * Grant permissions straight to a membership, the way the application does.
 *
 * `grantedCodes` resolves `membership_permissions` only,
 * so this is what makes a fixture's session able to do anything. Writing
 * role grants here instead would leave every spec authenticated and
 * authorised for nothing — which is exactly what happened to the suite the
 * moment resolution moved.
 */
async function grantPermissions(
  dataSource: DataSource,
  tenantId: string,
  membershipId: string,
  permissions: readonly string[],
): Promise<void> {
  if (permissions.length === 0) return;

  const rows = await dataSource
    .getRepository(Permission)
    .find({ where: { code: In([...permissions]) } });

  await dataSource.getRepository(MembershipPermission).save(
    rows.map((permission) => ({
      tenantId,
      membershipId,
      permissionId: permission.id,
    })),
  );
}

/**
 * A conforming Lab ID that still says which fixture it is.
 *
 * `ck_tenants_code_format` holds `tenants.code` to nine characters of
 * letters and digits with at least one of each, so `ALPHA` is no longer a
 * code a laboratory can have (`src/tenant/lab-id-format.ts`). The suite does
 * **not** use the real generator here: a random id would be unreadable in a
 * failure message, and these fixtures are identified by name a dozen times a
 * file. `ALPHA` becomes `ALPHA0000` — legible, conforming, and distinct for
 * every label the suite uses.
 *
 * Anything asserting on a specific laboratory's id reads `fixture.tenant.code`
 * rather than restating the label, so this mapping stays an implementation
 * detail of the fixture.
 */
function labIdFor(label: string): string {
  return label
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 5)
    .padEnd(9, "0");
}

export async function seedTenant(
  dataSource: DataSource,
  passwords: PasswordService,
  code: string,
  permissions: readonly string[] = PERMISSION_CODES,
): Promise<TenantFixture> {
  const password = `password-for-${code}`;

  const tenant = await dataSource.getRepository(Tenant).save({
    name: `${code} Laboratories`,
    code: labIdFor(code),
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

  /**
   * A role is still created, and it grants nothing.
   *
   * Access is configured per member as of 2026-12-25 — `grantedCodes`
   * reads `membership_permissions` and never a role (migration
   * `PerMemberPermissions`). The role row stays because `roles-api.spec.ts`
   * exercises role *definition*, which is untouched, and because a fixture
   * that stopped creating one would quietly change what those cases are
   * about. **The grants below are what give this member their access.**
   */
  const role = await dataSource.getRepository(Role).save({
    tenantId: tenant.id,
    name: `${code} Role`,
    description: null,
  });

  await grantPermissions(dataSource, tenant.id, membership.id, permissions);

  const department = await dataSource.getRepository(Department).save({
    tenantId: tenant.id,
    name: "Biochemistry",
    // Same code in both tenants on purpose: uniqueness is tenant-scoped.
    code: "BIO",
    status: "ACTIVE" as const,
  });

  return {
    label: code,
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
      isOwner: false,
      reportsIncluded: true,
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
    email: `${code.toLowerCase()}@${fixture.label.toLowerCase()}.test`,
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
    name: `${fixture.label} ${code} Role`,
    description: null,
  });

  await grantPermissions(dataSource, fixture.tenant.id, membership.id, permissions);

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
  name: string;
  phone: string | null;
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
 *
 * Opened here, once for a whole file. Supertest otherwise opens a port for
 * every request, and on a Mac another program may be answering on the same one.
 */
export function httpServer(app: INestApplication): Server {
  const server = app.getHttpServer() as Server;
  if (server.address() === null) server.listen(0);
  return server;
}

/**
 * Does something with one database connection to be had, as on a small host.
 * Work that holds it and asks for another would wait for itself for ever, so
 * after a while that is a failure.
 */
export async function withOneConnection<T>(
  dataSource: DataSource,
  work: () => PromiseLike<T>,
): Promise<T> {
  const held = Array.from({ length: (dataSource.options.poolSize ?? 10) - 1 }, () =>
    dataSource.createQueryRunner(),
  );
  let timer: NodeJS.Timeout | undefined;

  try {
    for (const runner of held) await runner.connect();
    const tooLong = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("It waited for a second connection.")), 15_000);
    });
    return await Promise.race([work(), tooLong]);
  } finally {
    clearTimeout(timer);
    for (const runner of held) await runner.release();
  }
}
