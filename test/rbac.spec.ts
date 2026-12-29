import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Controller, Get, VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { Test as NestTest } from "@nestjs/testing";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { AppModule } from "../src/app.module.js";
import { PasswordService } from "../src/auth/password.service.js";
import { RequirePermissions } from "../src/roles/decorators/require-permissions.decorator.js";
import { Permission } from "../src/roles/entities/permission.entity.js";
import { PERMISSION_CATALOGUE } from "../src/roles/permission-catalogue.js";
import { PermissionService, grantedCodes } from "../src/roles/permission.service.js";
import { CurrentTenant } from "../src/tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../src/tenant/types/tenant-context.js";
import { dataOf, errorOf, httpServer, seedTenant, truncateAll } from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

/** Stands in for the laboratory endpoints of Phase 6 onwards. */
@Controller({ path: "rbac-probe", version: "1" })
class RbacProbeController {
  @RequirePermissions("patient:read")
  @Get("read")
  read() {
    return { ok: true };
  }

  @RequirePermissions("patient:create")
  @Get("create")
  create() {
    return { ok: true };
  }

  /** Requires *both* — the decorator means ALL, not ANY. */
  @RequirePermissions("patient:read", "result:verify")
  @Get("both")
  both() {
    return { ok: true };
  }

  /** No permission declared: session and tenant still required. */
  @Get("open")
  open(@CurrentTenant() tenant: TenantContext) {
    return { tenantId: tenant.tenantId };
  }
}

describe("RBAC", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let permissions: PermissionService;

  beforeAll(async () => {
    const moduleRef = await NestTest.createTestingModule({
      imports: [AppModule],
      controllers: [RbacProbeController],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix("api", { exclude: ["health"] });
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();

    dataSource = moduleRef.get(DataSource);
    passwords = moduleRef.get(PasswordService);
    permissions = moduleRef.get(PermissionService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await truncateAll(dataSource);
  });

  const login = async (fixture: TenantFixture) => {
    const response = await request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email: fixture.user.email, password: fixture.password })
      .expect(200);
    return dataOf<TokenResponse>(response).accessToken;
  };

  describe("the permission catalogue", () => {
    it("every catalogued code is seeded in the database", async () => {
      // Guards against the migration and the catalogue drifting apart: the
      // migration inlines its data on purpose, so nothing else would notice.
      const rows = await dataSource.getRepository(Permission).find();
      const seeded = new Set(rows.map((row) => row.code));

      for (const permission of PERMISSION_CATALOGUE) {
        expect(seeded.has(permission.code), `${permission.code} not seeded`).toBe(true);
      }
    });
  });

  describe("permission guard", () => {
    it("allows a caller holding the required permission", async () => {
      const lab = await seedTenant(dataSource, passwords, "ALPHA", ["patient:read"]);
      const token = await login(lab);

      await request(httpServer(app))
        .get("/api/v1/rbac-probe/read")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
    });

    it("refuses a caller without it, naming what is missing", async () => {
      const lab = await seedTenant(dataSource, passwords, "ALPHA", ["patient:read"]);
      const token = await login(lab);

      const response = await request(httpServer(app))
        .get("/api/v1/rbac-probe/create")
        .set("Authorization", `Bearer ${token}`)
        .expect(403);

      expect(errorOf(response).code).toBe("FORBIDDEN");
      expect(errorOf(response).message).toContain("patient:create");
    });

    it("requires ALL declared permissions, not any", async () => {
      const lab = await seedTenant(dataSource, passwords, "ALPHA", ["patient:read"]);
      const token = await login(lab);

      // Holds patient:read but not result:verify.
      await request(httpServer(app))
        .get("/api/v1/rbac-probe/both")
        .set("Authorization", `Bearer ${token}`)
        .expect(403);
    });

    it("allows once every declared permission is held", async () => {
      const lab = await seedTenant(dataSource, passwords, "ALPHA", [
        "patient:read",
        "result:verify",
      ]);
      const token = await login(lab);

      await request(httpServer(app))
        .get("/api/v1/rbac-probe/both")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
    });

    it("a route declaring no permission still needs a session and a tenant", async () => {
      await request(httpServer(app)).get("/api/v1/rbac-probe/open").expect(401);

      const lab = await seedTenant(dataSource, passwords, "ALPHA", []);
      const token = await login(lab);
      await request(httpServer(app))
        .get("/api/v1/rbac-probe/open")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
    });
  });

  describe("revocation", () => {
    it("removing a permission takes effect on the next request", async () => {
      const lab = await seedTenant(dataSource, passwords, "ALPHA", ["patient:read"]);
      const token = await login(lab);

      await request(httpServer(app))
        .get("/api/v1/rbac-probe/read")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);

      // An administrator strips the grant. Written straight to the table
      // the resolver reads: access is granted to the membership itself as of
      // 2026-12-25 (migration `PerMemberPermissions`).
      await dataSource.query(`DELETE FROM membership_permissions WHERE membership_id = $1`, [
        lab.membership.id,
      ]);

      // Same unexpired token — permissions are resolved per request, never
      // carried in it (docs/MULTI_TENANCY.md §19).
      await request(httpServer(app))
        .get("/api/v1/rbac-probe/read")
        .set("Authorization", `Bearer ${token}`)
        .expect(403);
    });

    it("a role still assigned grants nothing", async () => {
      // The fixture creates a role and grants the member nothing through it.
      // This is the property that replaced "unassigning the role removes its
      // permissions": a role is not the authority any more, so one that is
      // still held, still assigned and still carrying grants confers
      // nothing at all (migration `PerMemberPermissions`).
      const lab = await seedTenant(dataSource, passwords, "ALPHA", []);
      const token = await login(lab);

      const probe = await dataSource.query<{ id: string }[]>(
        `SELECT id FROM permissions WHERE code = 'patient:read'`,
      );
      await dataSource.query(
        `INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)`,
        [lab.role.id, probe[0]?.id],
      );
      await dataSource.query(
        `INSERT INTO membership_roles (tenant_id, membership_id, role_id) VALUES ($1, $2, $3)`,
        [lab.tenant.id, lab.membership.id, lab.role.id],
      );

      await request(httpServer(app))
        .get("/api/v1/rbac-probe/read")
        .set("Authorization", `Bearer ${token}`)
        .expect(403);
    });
  });

  describe("permissions are tenant-scoped", () => {
    const held = async (membershipId: string, tenantId: string) => {
      const [row] = await dataSource.query<{ codes: string[] }[]>(
        `SELECT ${grantedCodes("$1", "$2")} AS "codes"`,
        [membershipId, tenantId],
      );
      return row?.codes;
    };

    it("a grant in one laboratory does not apply in another", async () => {
      // The completion criterion: Tenant Membership + Branch Access +
      // Permission. The same person may verify results at one laboratory and
      // only read them at another.
      const alpha = await seedTenant(dataSource, passwords, "ALPHA", ["result:verify"]);
      const beta = await seedTenant(dataSource, passwords, "BETA", ["patient:read"]);

      expect(await held(alpha.membership.id, alpha.tenant.id)).toEqual(["result:verify"]);
      expect(await held(beta.membership.id, beta.tenant.id)).toEqual(["patient:read"]);
    });

    it("a membership resolves no permissions under the wrong tenant id", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA", ["result:verify"]);
      const beta = await seedTenant(dataSource, passwords, "BETA", ["patient:read"]);

      expect(await held(alpha.membership.id, beta.tenant.id)).toEqual([]);
    });
  });

  describe("branch-aware checks", () => {
    it("refuses an unauthorised branch even when the permission is held", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA", ["sample:collect"]);
      const beta = await seedTenant(dataSource, passwords, "BETA", ["sample:collect"]);

      expect(() =>
        permissions.assertInBranch(alpha.context, beta.branch.id, "sample:collect"),
      ).toThrow(/not authorised to act in that branch/i);
    });

    it("refuses an authorised branch when the permission is missing", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA", ["sample:read"]);

      expect(() =>
        permissions.assertInBranch(alpha.context, alpha.branch.id, "sample:collect"),
      ).toThrow(/missing required permission/i);
    });

    it("allows only when both hold", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA", ["sample:collect"]);

      expect(() =>
        permissions.assertInBranch(alpha.context, alpha.branch.id, "sample:collect"),
      ).not.toThrow();
    });
  });
});
