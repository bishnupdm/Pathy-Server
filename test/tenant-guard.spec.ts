import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Controller, Get, VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { Test as NestTest } from "@nestjs/testing";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { AppModule } from "../src/app.module.js";
import { PasswordService } from "../src/auth/password.service.js";
import { TenantMembership } from "../src/tenant/entities/tenant-membership.entity.js";
import { CurrentTenant } from "../src/tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../src/tenant/types/tenant-context.js";
import { dataOf, errorOf, httpServer, seedTenant, truncateAll } from "./fixtures.js";
import type { ProbeResponse, TenantFixture, TokenResponse } from "./fixtures.js";

/**
 * A stand-in for the laboratory endpoints of Phases 6 onwards.
 *
 * It declares nothing: no `@Public()`, no `@TenantOptional()`. That is the
 * point — it is an ordinary endpoint, and the question is whether the
 * defaults protect it on their own.
 */
@Controller({ path: "probe", version: "1" })
class TenantProbeController {
  @Get()
  read(@CurrentTenant() tenant: TenantContext | undefined) {
    return { tenantId: tenant?.tenantId, branches: tenant?.authorizedBranchIds };
  }
}

describe("default-deny tenant context", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let beta: TenantFixture;

  beforeAll(async () => {
    const moduleRef = await NestTest.createTestingModule({
      imports: [AppModule],
      controllers: [TenantProbeController],
    }).compile();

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

  const login = async (fixture: TenantFixture) => {
    const response = await request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email: fixture.user.email, password: fixture.password })
      .expect(200);
    return dataOf<TokenResponse>(response).accessToken;
  };

  it("rejects an unauthenticated caller", async () => {
    const response = await request(httpServer(app)).get("/api/v1/probe").expect(401);
    expect(errorOf(response).code).toBe("UNAUTHENTICATED");
  });

  it("rejects an authenticated caller with no laboratory selected", async () => {
    // Two memberships, so login binds neither.
    await dataSource.getRepository(TenantMembership).save({
      tenantId: beta.tenant.id,
      userId: alpha.user.id,
      status: "ACTIVE" as const,
    });
    const token = await login(alpha);

    const response = await request(httpServer(app))
      .get("/api/v1/probe")
      .set("Authorization", `Bearer ${token}`)
      .expect(403);

    expect(errorOf(response).code).toBe("FORBIDDEN");
  });

  it("serves a caller whose session has a laboratory bound", async () => {
    const token = await login(alpha);

    const probe = dataOf<ProbeResponse>(
      await request(httpServer(app))
        .get("/api/v1/probe")
        .set("Authorization", `Bearer ${token}`)
        .expect(200),
    );

    expect(probe.tenantId).toBe(alpha.tenant.id);
    expect(probe.branches).toEqual([alpha.branch.id]);
  });

  it("stops serving the moment the membership is revoked", async () => {
    const token = await login(alpha);
    await request(httpServer(app))
      .get("/api/v1/probe")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    await dataSource
      .getRepository(TenantMembership)
      .update({ id: alpha.membership.id }, { status: "SUSPENDED" });

    // Same unexpired token — revocation takes effect on the next request,
    // not when the token expires.
    await request(httpServer(app))
      .get("/api/v1/probe")
      .set("Authorization", `Bearer ${token}`)
      .expect(403);
  });

  it("selecting a laboratory grants access, and the old token stops working", async () => {
    await dataSource.getRepository(TenantMembership).save({
      tenantId: beta.tenant.id,
      userId: alpha.user.id,
      status: "ACTIVE" as const,
    });
    const token = await login(alpha);

    const selected = await request(httpServer(app))
      .post("/api/v1/auth/tenants/select")
      .set("Authorization", `Bearer ${token}`)
      .send({ tenantId: beta.tenant.id })
      .expect(200);

    const newToken = dataOf<TokenResponse>(selected).accessToken;

    const probe = dataOf<ProbeResponse>(
      await request(httpServer(app))
        .get("/api/v1/probe")
        .set("Authorization", `Bearer ${newToken}`)
        .expect(200),
    );
    expect(probe.tenantId).toBe(beta.tenant.id);

    // Selection rotates the session, so nothing issued under the previous
    // context keeps working.
    await request(httpServer(app))
      .get("/api/v1/probe")
      .set("Authorization", `Bearer ${token}`)
      .expect(401);
  });
});
