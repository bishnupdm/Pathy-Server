import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DataSource } from "typeorm";
import request from "supertest";
import type { INestApplication } from "@nestjs/common";
import { VersioningType } from "@nestjs/common";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { MembershipRole } from "../src/roles/entities/membership-role.entity.js";
import { Role } from "../src/roles/entities/role.entity.js";
import { TenantMembership } from "../src/tenant/entities/tenant-membership.entity.js";
import { Tenant } from "../src/tenant/entities/tenant.entity.js";
import {
  createTestingApp,
  dataOf,
  errorOf,
  httpServer,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { MeResponse, TenantFixture, TenantListResponse, TokenResponse } from "./fixtures.js";

/**
 * Tenant context over HTTP (docs/PHASES.md §10).
 *
 * These exercise the boundary a client actually touches: how the active
 * tenant is chosen, what happens without one, and what happens when the
 * tenancy stops being valid mid-session.
 */
describe("tenant context over HTTP", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let beta: TenantFixture;

  const login = async (fixture: TenantFixture) => {
    const response = await request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email: fixture.user.email, password: fixture.password })
      .expect(200);

    return dataOf<TokenResponse>(response).accessToken;
  };

  beforeAll(async () => {
    const moduleRef = await createTestingApp();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix("api", { exclude: ["health"] });
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();

    dataSource = moduleRef.get(DataSource);
    passwords = moduleRef.get(PasswordService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
  });

  it("binds the tenant automatically when the user belongs to exactly one", async () => {
    const token = await login(alpha);

    const me = dataOf<MeResponse>(
      await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200),
    );

    expect(me.activeTenant?.tenantId).toBe(alpha.tenant.id);
    expect(me.activeTenant?.authorizedBranchIds).toEqual([alpha.branch.id]);
  });

  it("names the membership's role, read-only access alongside branches and permissions", async () => {
    const token = await login(alpha);

    const me = dataOf<MeResponse>(
      await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200),
    );

    // `seedTenant` assigns exactly the one role it creates.
    expect(me.activeTenant?.roles).toEqual([{ id: alpha.role.id, name: alpha.role.name }]);
  });

  it("lists every role a membership holds, alphabetically, never another tenant's", async () => {
    const second = await dataSource.getRepository(Role).save({
      tenantId: alpha.tenant.id,
      name: "Verifier",
      description: null,
    });
    await dataSource.getRepository(MembershipRole).save({
      tenantId: alpha.tenant.id,
      membershipId: alpha.membership.id,
      roleId: second.id,
    });

    const token = await login(alpha);

    const me = dataOf<MeResponse>(
      await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200),
    );

    // "ALPHA Role" sorts before "Verifier" — alphabetical, not insertion
    // order. Beta's own seeded role never appears: the join is scoped on
    // both the membership and the tenant, not on the membership alone.
    expect(me.activeTenant?.roles).toEqual([
      { id: alpha.role.id, name: alpha.role.name },
      { id: second.id, name: "Verifier" },
    ]);
  });

  it("does not choose for a user who belongs to several laboratories", async () => {
    // Give Alpha's user a membership of Beta too.
    await dataSource.getRepository(TenantMembership).save({
      tenantId: beta.tenant.id,
      userId: alpha.user.id,
      status: "ACTIVE" as const,
    });

    const token = await login(alpha);

    const me = dataOf<MeResponse>(
      await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200),
    );

    expect(me.activeTenant).toBeNull();
  });

  it("lists only the caller's own memberships, not the platform's tenants", async () => {
    const token = await login(alpha);

    const listed = dataOf<TenantListResponse>(
      await request(httpServer(app))
        .get("/api/v1/auth/tenants")
        .set("Authorization", `Bearer ${token}`)
        .expect(200),
    );

    expect(listed.tenants).toHaveLength(1);
    expect(listed.tenants[0]?.tenantId).toBe(alpha.tenant.id);
  });

  it("refuses to select a laboratory the user does not belong to", async () => {
    const token = await login(alpha);

    const response = await request(httpServer(app))
      .post("/api/v1/auth/tenants/select")
      .set("Authorization", `Bearer ${token}`)
      .send({ tenantId: beta.tenant.id })
      .expect(403);

    // The same answer a non-existent tenant gets, so a signed-in user cannot
    // enumerate the platform's laboratories.
    expect(errorOf(response).code).toBe("FORBIDDEN");
  });

  it("gives the same refusal for a tenant that does not exist at all", async () => {
    const token = await login(alpha);

    const response = await request(httpServer(app))
      .post("/api/v1/auth/tenants/select")
      .set("Authorization", `Bearer ${token}`)
      .send({ tenantId: "00000000-0000-0000-0000-000000000000" })
      .expect(403);

    expect(errorOf(response).code).toBe("FORBIDDEN");
  });

  it("revoking the membership mid-session drops the tenant context", async () => {
    const token = await login(alpha);

    await dataSource
      .getRepository(TenantMembership)
      .update({ id: alpha.membership.id }, { status: "SUSPENDED" });

    const me = dataOf<MeResponse>(
      await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200),
    );

    // The token is still valid — the user is still who they are — but the
    // tenancy behind it is not (docs/MULTI_TENANCY.md §19).
    expect(me.activeTenant).toBeNull();
  });

  it("suspending the tenant mid-session drops the tenant context", async () => {
    const token = await login(alpha);

    await dataSource.getRepository(Tenant).update({ id: alpha.tenant.id }, { status: "SUSPENDED" });

    const me = dataOf<MeResponse>(
      await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200),
    );

    // docs/MULTI_TENANCY.md §28 — a suspended laboratory keeps its data and
    // loses its access.
    expect(me.activeTenant).toBeNull();
  });

  it("the database refuses a session bound to another user's membership", async () => {
    // The composite foreign key on (membership_id, user_id) makes this
    // unwritable, not merely discouraged.
    await expect(
      dataSource.query(
        `INSERT INTO sessions (user_id, membership_id, token_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '1 day')`,
        [alpha.user.id, beta.membership.id, "a".repeat(64)],
      ),
    ).rejects.toThrow(/foreign key constraint/i);
  });

  it("health stays reachable without authentication or a tenant", async () => {
    await request(httpServer(app)).get("/health").expect(200);
  });
});
