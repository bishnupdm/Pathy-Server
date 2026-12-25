import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import {
  createTestingApp,
  dataOf,
  errorOf,
  httpServer,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

interface RoleView {
  id: string;
  name: string;
  description: string | null;
  permissions: string[];
}

describe("role management API", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let beta: TenantFixture;
  let adminToken: string;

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

  const login = async (fixture: TenantFixture) => {
    const response = await request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email: fixture.user.email, password: fixture.password })
      .expect(200);
    return dataOf<TokenResponse>(response).accessToken;
  };

  beforeEach(async () => {
    await truncateAll(dataSource);
    // Full catalogue: this user administers the laboratory.
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    adminToken = await login(alpha);
  });

  it("creates a role with permissions", async () => {
    const response = await request(httpServer(app))
      .post("/api/v1/roles")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Phlebotomist", permissions: ["sample:collect", "patient:read"] })
      .expect(201);

    const role = dataOf<RoleView>(response);
    expect(role.name).toBe("Phlebotomist");
    expect(role.permissions).toEqual(["patient:read", "sample:collect"]);
  });

  it("rejects an unknown permission code rather than storing it", async () => {
    // A typo that persisted would grant nothing and be invisible on the
    // role screen.
    const response = await request(httpServer(app))
      .post("/api/v1/roles")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Typo", permissions: ["patient:reed"] })
      .expect(400);

    expect(errorOf(response).message).toContain("patient:reed");
  });

  it("lists only the caller's own laboratory's roles", async () => {
    const response = await request(httpServer(app))
      .get("/api/v1/roles")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);

    const roles = dataOf<RoleView[]>(response);
    expect(roles).toHaveLength(1);
    expect(roles[0]?.id).toBe(alpha.role.id);
  });

  it("another laboratory's role is 404, never 403", async () => {
    await request(httpServer(app))
      .get(`/api/v1/roles/${beta.role.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(404);
  });

  it("cannot modify another laboratory's role", async () => {
    await request(httpServer(app))
      .patch(`/api/v1/roles/${beta.role.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Hijacked" })
      .expect(404);

    const untouched = await dataSource.query<{ name: string }[]>(
      `SELECT name FROM roles WHERE id = $1`,
      [beta.role.id],
    );
    expect(untouched[0]?.name).toBe("BETA Role");
  });

  it("refuses to delete a role that is still assigned", async () => {
    // The fixture stopped assigning its role when access moved to
    // per-member grants (migration `PerMemberPermissions`), so the
    // assignment this guard is about is written here. The guard itself is
    // unchanged: a role somebody still holds is not deleted out from under
    // them, even though holding one now grants nothing.
    await dataSource.query(
      `INSERT INTO membership_roles (tenant_id, membership_id, role_id) VALUES ($1, $2, $3)`,
      [alpha.tenant.id, alpha.membership.id, alpha.role.id],
    );

    const response = await request(httpServer(app))
      .delete(`/api/v1/roles/${alpha.role.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(400);

    expect(errorOf(response).message).toMatch(/still assigned/i);
  });

  it("stops an administrator removing their own role management", async () => {
    // Otherwise a laboratory can lock itself out: the last holder of
    // role:manage drops it and nobody can grant it back.
    const response = await request(httpServer(app))
      .put(`/api/v1/roles/${alpha.role.id}/permissions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ permissions: ["patient:read"] })
      .expect(403);

    expect(errorOf(response).message).toMatch(/your own ability to manage roles/i);
  });

  it("requires role:read to list roles", async () => {
    const reader = await seedTenant(dataSource, passwords, "GAMMA", ["patient:read"]);
    const token = await login(reader);

    await request(httpServer(app))
      .get("/api/v1/roles")
      .set("Authorization", `Bearer ${token}`)
      .expect(403);
  });

  it("role:read alone does not permit changing a role", async () => {
    const reader = await seedTenant(dataSource, passwords, "GAMMA", ["role:read"]);
    const token = await login(reader);

    await request(httpServer(app))
      .get("/api/v1/roles")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    await request(httpServer(app))
      .post("/api/v1/roles")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Nope" })
      .expect(403);
  });

  it("exposes the permission catalogue to role readers", async () => {
    const response = await request(httpServer(app))
      .get("/api/v1/permissions")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);

    const body = dataOf<{ permissions: { code: string }[] }>(response);
    expect(body.permissions.length).toBeGreaterThan(30);
    expect(body.permissions.some((p) => p.code === "result:verify")).toBe(true);
  });
});
