import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DataSource } from "typeorm";
import type { QueryRunner } from "typeorm";
import request from "supertest";
import type { INestApplication } from "@nestjs/common";
import { VersioningType } from "@nestjs/common";
import cookieParser from "cookie-parser";

import { AuthService } from "../src/auth/auth.service.js";
import { PasswordService } from "../src/auth/password.service.js";
import { Branch } from "../src/branch/entities/branch.entity.js";
import { generateLabId, isLabId } from "../src/tenant/lab-id-format.js";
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

  it("names a membership's roles, which grant nothing, beside the permissions that do", async () => {
    // A role is a **label** as of 2026-12-25: `grantedCodes` reads
    // `membership_permissions` and never a role, so this field answers
    // "what am I called here" and the one beside it answers "what may I
    // do". The fixture assigns no role, so one is assigned here to prove
    // both halves at once.
    await dataSource.getRepository(MembershipRole).save({
      tenantId: alpha.tenant.id,
      membershipId: alpha.membership.id,
      roleId: alpha.role.id,
    });
    const token = await login(alpha);

    const me = dataOf<MeResponse>(
      await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200),
    );

    expect(me.activeTenant?.roles).toEqual([{ id: alpha.role.id, name: alpha.role.name }]);
    // The role carries no grants at all, and the session is fully
    // authorised regardless — from the membership's own permissions.
    expect(me.activeTenant?.permissions).toContain("patient:read");
  });

  it("lists every role a membership holds, alphabetically, never another tenant's", async () => {
    await dataSource.getRepository(MembershipRole).save({
      tenantId: alpha.tenant.id,
      membershipId: alpha.membership.id,
      roleId: alpha.role.id,
    });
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

  it("withdraws a branch the moment it is retired", async () => {
    const token = await login(alpha);
    const branches = async () =>
      dataOf<MeResponse>(
        await request(httpServer(app))
          .get("/api/v1/auth/me")
          .set("Authorization", `Bearer ${token}`)
          .expect(200),
      ).activeTenant?.authorizedBranchIds;
    expect(await branches()).toEqual([alpha.branch.id]);

    await dataSource.getRepository(Branch).update({ id: alpha.branch.id }, { status: "INACTIVE" });

    expect(await branches()).toEqual([]);
  });

  it.each([
    ["the session ran out", `UPDATE "sessions" SET "expires_at" = now() - interval '1 second'`],
    ["the session was ended", `UPDATE "sessions" SET "revoked_at" = now()`],
    ["the account was closed", `UPDATE "users" SET "status" = 'INACTIVE'`],
  ])("refuses the next request once %s, though the token is still good", async (_, change) => {
    const token = await login(alpha);
    const ask = () =>
      request(httpServer(app)).get("/api/v1/auth/me").set("Authorization", `Bearer ${token}`);
    await ask().expect(200);

    await dataSource.query(change);

    await ask().expect(401);
  });

  /**
   * Every request waits for this before anything else happens, and each query
   * is a trip to a hosted database. It was seven of them, five one after another.
   */
  it("learns who is asking, and what they may do, from one query", async () => {
    const token = await login(alpha);
    const { sub, sid } = JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString(),
    ) as { sub: string; sid: string };
    const auth = app.get(AuthService);
    // The first request of a session also writes that it was used.
    await auth.resolveAuthenticatedUser(sub, sid);

    const runner = dataSource.createQueryRunner();
    const asked = vi.spyOn(Object.getPrototypeOf(runner) as QueryRunner, "query");
    try {
      const resolved = await auth.resolveAuthenticatedUser(sub, sid);

      expect(asked).toHaveBeenCalledTimes(1);
      expect(resolved?.tenantContext).toEqual(alpha.context);
    } finally {
      asked.mockRestore();
      await runner.release();
    }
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

  // ------------------------------------------------- your own account

  /**
   * Self-service, and narrower than it looks.
   *
   * `PATCH /auth/me` writes the caller's own `users` row and nothing else.
   * The three things it cannot touch — roles, status, password — are each
   * somebody else's decision or have no route at all (docs/API.md §11.2).
   */
  it("carries the caller's own name and telephone number", async () => {
    const token = await login(alpha);

    const me = dataOf<MeResponse>(
      await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200),
    );

    expect(me.name).toBe("ALPHA User");
    expect(me.phone).toBeNull();
  });

  it("lets somebody correct their own name, address and telephone number", async () => {
    const token = await login(alpha);

    const updated = dataOf<MeResponse>(
      await request(httpServer(app))
        .patch("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .send({ name: "  Ada Nair  ", email: " Ada@Alpha.TEST ", phone: "+91 98200 11111" })
        .expect(200),
    );

    // Trimmed, and the address lower-cased exactly as `LoginDto` normalises
    // it — otherwise the address stored here is not one they could sign in
    // with.
    expect(updated.name).toBe("Ada Nair");
    expect(updated.email).toBe("ada@alpha.test");
    expect(updated.phone).toBe("+91 98200 11111");

    // The session survives: sessions key on the user, so changing an address
    // never signs somebody out of work in progress.
    const me = dataOf<MeResponse>(
      await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200),
    );
    expect(me.email).toBe("ada@alpha.test");

    // And it is the address they sign in with from now on.
    await request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email: "ada@alpha.test", password: alpha.password })
      .expect(200);
  });

  it("clears a telephone number with a blank, and leaves unnamed fields alone", async () => {
    const token = await login(alpha);

    await request(httpServer(app))
      .patch("/api/v1/auth/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ phone: "+91 98200 11111" })
      .expect(200);

    const cleared = dataOf<MeResponse>(
      await request(httpServer(app))
        .patch("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .send({ phone: "" })
        .expect(200),
    );

    expect(cleared.phone).toBeNull();
    // Only what the request named: the name was not in either body.
    expect(cleared.name).toBe("ALPHA User");
    expect(cleared.email).toBe(alpha.user.email);
  });

  it("refuses an address another account already holds", async () => {
    const token = await login(alpha);

    const refused = await request(httpServer(app))
      .patch("/api/v1/auth/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ email: beta.user.email })
      .expect(409);

    expect(errorOf(refused).code).toBe("CONFLICT");

    // Unchanged — a refused write is a write that did not happen.
    const me = dataOf<MeResponse>(
      await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200),
    );
    expect(me.email).toBe(alpha.user.email);
  });

  it("refuses anything that is not a name, an address or a telephone number", async () => {
    const token = await login(alpha);

    // `whitelist` + `forbidNonWhitelisted`: a client must never be able to
    // smuggle a field the DTO does not declare, least of all a status or a
    // password (docs/API.md §7).
    for (const body of [
      { status: "ACTIVE" },
      { passwordHash: "x" },
      { roleIds: [] },
      { isOwner: true },
      { name: "" },
    ]) {
      await request(httpServer(app))
        .patch("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .send(body)
        .expect(400);
    }
  });

  it("refuses the whole route without a session", async () => {
    await request(httpServer(app)).patch("/api/v1/auth/me").send({ name: "Nobody" }).expect(401);
  });

  it("health stays reachable without authentication or a tenant", async () => {
    await request(httpServer(app)).get("/health").expect(200);
  });

  // ------------------------------------------------- the laboratory's own id

  /**
   * `x-request-id` says which request; `x-lab-id` says whose.
   *
   * Together they are what a support conversation starts from — a
   * laboratory reports that something is broken and their traffic has to be
   * findable in the log before anything else can happen
   * (`src/common/http/lab-id.ts`).
   */
  it("labels a served request with the laboratory's own code", async () => {
    const token = await login(alpha);

    const response = await request(httpServer(app))
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(response.headers["x-lab-id"]).toBe(alpha.tenant.code);
    expect(response.headers["x-request-id"]).toBeDefined();
  });

  it("labels a refusal too — a failure is the case this exists for", async () => {
    const token = await login(alpha);

    const response = await request(httpServer(app))
      .get("/api/v1/branches/22222222-2222-4222-8222-222222222222")
      .set("Authorization", `Bearer ${token}`)
      .expect(404);

    expect(response.headers["x-lab-id"]).toBe(alpha.tenant.code);
  });

  it("labels each laboratory as itself and never as the other", async () => {
    const response = await request(httpServer(app))
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${await login(beta)}`)
      .expect(200);

    expect(response.headers["x-lab-id"]).toBe(beta.tenant.code);
    expect(response.headers["x-lab-id"]).not.toBe(alpha.tenant.code);
  });

  /**
   * The id's **shape** is the database's rule, not a service's.
   *
   * `ck_tenants_code_format` refuses anything but nine characters of
   * uppercase letters and digits carrying at least one of each, so a Lab ID
   * stays something that survives being read down a telephone and typed into
   * a log search — which is the whole reason it is stamped on every request
   * (`src/tenant/lab-id-format.ts`).
   */
  it("the database refuses a Lab ID that is not nine letters-and-digits", async () => {
    const refused = [
      "ALPHA", // too short, and the shape every fixture used before this rule
      "SUN LABS1", // nine characters, but one of them is a space
      "SUN-LABS1", // nine characters, but one of them is punctuation
      "sunlabs01", // lowercase
      "LAB0000012", // ten
      "SUNRISELB", // nine letters, no digit
      "482913570", // nine digits, no letter
    ];

    for (const code of refused) {
      await expect(
        dataSource.query(`INSERT INTO tenants (name, code, status) VALUES ($1, $2, 'ACTIVE')`, [
          "Rejected Laboratory",
          code,
        ]),
      ).rejects.toThrow(/ck_tenants_code_format/);
    }
  });

  it("the database accepts nine characters carrying both a letter and a digit", async () => {
    for (const code of ["SUNLABS01", "7KQ2M9XP4", "A23456789"]) {
      await dataSource.query(`INSERT INTO tenants (name, code, status) VALUES ($1, $2, 'ACTIVE')`, [
        "Accepted Laboratory",
        code,
      ]);
    }

    const rows = await dataSource.query<{ code: string }[]>(
      `SELECT code FROM tenants WHERE name = 'Accepted Laboratory' ORDER BY code`,
    );
    expect(rows.map((row) => row.code)).toEqual(["7KQ2M9XP4", "A23456789", "SUNLABS01"]);
  });

  it("mints ids the constraint accepts, from an alphabet with no confusable glyphs", () => {
    const minted = new Set<string>();

    for (let attempt = 0; attempt < 200; attempt += 1) {
      const id = generateLabId();
      expect(id).toHaveLength(9);
      expect(isLabId(id)).toBe(true);
      // `I`, `O`, `0` and `1` are excluded: this id exists to be
      // transcribed, and those four are transcribed as each other.
      expect(id).not.toMatch(/[IO01]/);
      minted.add(id);
    }

    // Random, not a sequence with a shape somebody starts to rely on. 200
    // draws from 32⁹ repeating even once would be a defect, not bad luck.
    expect(minted.size).toBe(200);
  });

  it("names no laboratory on a request that has none", async () => {
    // Signing in happens before there is a tenancy to name, and an
    // unauthenticated call never acquires one. Absent, never guessed.
    const login = await request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email: alpha.user.email, password: alpha.password })
      .expect(200);
    expect(login.headers["x-lab-id"]).toBeUndefined();

    const refused = await request(httpServer(app)).get("/api/v1/auth/me").expect(401);
    expect(refused.headers["x-lab-id"]).toBeUndefined();
  });
});
