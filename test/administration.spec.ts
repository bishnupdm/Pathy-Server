import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { MembershipRole } from "../src/roles/entities/membership-role.entity.js";
import { PERMISSION_CODES } from "../src/roles/permission-catalogue.js";
import { BranchMembership } from "../src/branch/entities/branch-membership.entity.js";
import { TenantMembership } from "../src/tenant/entities/tenant-membership.entity.js";
import { User } from "../src/users/entities/user.entity.js";
import type { BranchView } from "../src/branch/branches.service.js";
import type { MemberCredentialView, MemberView } from "../src/members/member.view.js";
import {
  createTestingApp,
  dataOf,
  errorOf,
  httpServer,
  seedColleague,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { MeResponse, TenantFixture, TokenResponse } from "./fixtures.js";

/**
 * Member and branch administration.
 *
 * The authority model's enforcement half shipped in Phases 4 and 5; this is
 * the half that lets a laboratory *write* it. Until these endpoints existed,
 * adding a second member meant running a development script that refuses to
 * run in production, so a real deployment could never hire anybody.
 *
 * What these tests are mostly about is the ways administration can go wrong
 * that ordinary CRUD cannot: locking the laboratory out of its own staff
 * list, reaching across the tenant boundary through a shared login identity,
 * and leaving a grant pointing at a branch that has closed.
 */
describe("administration", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;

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
  });

  const login = async (email: string, password: string) => {
    const response = await request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email, password })
      .expect(200);
    return dataOf<TokenResponse>(response).accessToken;
  };

  const signIn = async (fixture: TenantFixture) => login(fixture.user.email, fixture.password);

  // -------------------------------------------------------------- members

  describe("the member list", () => {
    it("shows this laboratory's members and not another's", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .get("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);

      const rows = dataOf<MemberView[]>(response);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.email).toBe(alpha.user.email);
      expect(rows.some((row) => row.email === beta.user.email)).toBe(false);
    });

    it("reports another laboratory's membership as not found, never forbidden", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const token = await signIn(alpha);

      // A 403 here would confirm the membership exists.
      const response = await request(httpServer(app))
        .get(`/api/v1/members/${beta.membership.id}`)
        .set("Authorization", `Bearer ${token}`)
        .expect(404);

      expect(errorOf(response).code).toBe("NOT_FOUND");
    });

    it("requires user:read", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA", ["patient:read"]);
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .get("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .expect(403);

      expect(errorOf(response).message).toContain("user:read");
    });

    it("carries each member's roles and branch grants", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .get("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);

      const [member] = dataOf<MemberView[]>(response);
      expect(member?.roles.map((role) => role.id)).toEqual([alpha.role.id]);
      expect(member?.branches.map((branch) => branch.id)).toEqual([alpha.branch.id]);
    });

    it("searches on name and on email address", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      await seedColleague(dataSource, passwords, alpha, "ZARA");
      const token = await signIn(alpha);

      const byName = await request(httpServer(app))
        .get("/api/v1/members")
        .query({ search: "ZARA" })
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(dataOf<MemberView[]>(byName)).toHaveLength(1);

      const byEmail = await request(httpServer(app))
        .get("/api/v1/members")
        .query({ search: "zara@alpha.test" })
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(dataOf<MemberView[]>(byEmail)).toHaveLength(1);
    });

    it("hides retired members unless they are asked for", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const colleague = await seedColleague(dataSource, passwords, alpha, "GONE");
      const token = await signIn(alpha);

      await dataSource
        .getRepository(TenantMembership)
        .update({ id: colleague.membership.id }, { status: "INACTIVE" });

      const active = await request(httpServer(app))
        .get("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(dataOf<MemberView[]>(active)).toHaveLength(1);

      const all = await request(httpServer(app))
        .get("/api/v1/members")
        .query({ status: "ALL" })
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(dataOf<MemberView[]>(all)).toHaveLength(2);
    });

    it("counts a member with two branch grants once when filtering by branch", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const token = await signIn(alpha);

      const second = dataOf<BranchView>(
        await request(httpServer(app))
          .post("/api/v1/branches")
          .set("Authorization", `Bearer ${token}`)
          .send({ name: "Second", code: "SECOND" })
          .expect(201),
      );

      await request(httpServer(app))
        .put(`/api/v1/members/${alpha.membership.id}/branches`)
        .set("Authorization", `Bearer ${token}`)
        .send({ branchIds: [alpha.branch.id, second.id] })
        .expect(200);

      const response = await request(httpServer(app))
        .get("/api/v1/members")
        .query({ branchId: second.id })
        .set("Authorization", `Bearer ${token}`)
        .expect(200);

      expect(dataOf<MemberView[]>(response)).toHaveLength(1);
    });
  });

  describe("inviting a member", () => {
    it("creates an account and returns a one-time password that works", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .post("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .send({
          email: "New.Person@alpha.test",
          name: "New Person",
          roleIds: [alpha.role.id],
          branchIds: [alpha.branch.id],
        })
        .expect(201);

      const created = dataOf<MemberCredentialView>(response);
      expect(created.existingAccount).toBe(false);
      expect(created.temporaryPassword).toBeTruthy();
      // Normalised, so the same person cannot be invited twice in two cases.
      expect(created.member.email).toBe("new.person@alpha.test");
      expect(created.member.roles.map((role) => role.id)).toEqual([alpha.role.id]);
      expect(created.member.branches.map((branch) => branch.id)).toEqual([alpha.branch.id]);

      // The credential is real: it signs in, and it lands in this laboratory
      // because the membership is the only one the new account holds.
      const invitedToken = await login(
        "new.person@alpha.test",
        created.temporaryPassword ?? "missing",
      );
      const me = await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${invitedToken}`)
        .expect(200);

      expect(dataOf<MeResponse>(me).activeTenant?.tenantId).toBe(alpha.tenant.id);
    });

    it("accepts somebody with no role and no branch yet", async () => {
      // An empty list used to be queried against the sentinel id `""`, which
      // PostgreSQL will not cast to `uuid` — so inviting a person before
      // deciding what they may do answered 500. Both ends of that are here:
      // the invitation succeeds, and the member comes back with neither.
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .post("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .send({ email: "unassigned@alpha.test", name: "Unassigned Person" })
        .expect(201);

      const created = dataOf<MemberCredentialView>(response);
      expect(created.member.roles).toEqual([]);
      expect(created.member.branches).toEqual([]);
    });

    it("attaches a membership to an existing account and mints no password", async () => {
      // The same person working for two laboratories keeps one login
      // (docs/MULTI_TENANCY.md §13). Issuing them a new password here would
      // reset their access to the other laboratory.
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .post("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .send({ email: beta.user.email, name: "Shared Person" })
        .expect(201);

      const created = dataOf<MemberCredentialView>(response);
      expect(created.existingAccount).toBe(true);
      expect(created.temporaryPassword).toBeNull();

      // Their original password still works, and still reaches Beta.
      const betaToken = await login(beta.user.email, beta.password);
      await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${betaToken}`)
        .expect(200);
    });

    it("leaves the existing account's own name untouched", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const token = await signIn(alpha);

      await request(httpServer(app))
        .post("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .send({ email: beta.user.email, name: "Renamed By Alpha" })
        .expect(201);

      const stored = await dataSource.getRepository(User).findOne({ where: { id: beta.user.id } });

      expect(stored?.name).toBe(beta.user.name);
    });

    it("refuses somebody who is already a member", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .post("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .send({ email: alpha.user.email, name: "Again" })
        .expect(409);

      expect(errorOf(response).code).toBe("CONFLICT");
    });

    it("refuses a role belonging to another laboratory", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const token = await signIn(alpha);

      await request(httpServer(app))
        .post("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .send({ email: "x@alpha.test", name: "X", roleIds: [beta.role.id] })
        .expect(404);
    });

    it("refuses a branch belonging to another laboratory", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const token = await signIn(alpha);

      await request(httpServer(app))
        .post("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .send({ email: "x@alpha.test", name: "X", branchIds: [beta.branch.id] })
        .expect(404);
    });

    it("writes nothing when a grant is refused", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const token = await signIn(alpha);

      await request(httpServer(app))
        .post("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .send({ email: "halfway@alpha.test", name: "Halfway", roleIds: [beta.role.id] })
        .expect(404);

      // No orphaned account left behind by a partially applied invitation.
      const users = await dataSource.query<{ count: string }[]>(
        `SELECT COUNT(*) AS count FROM users WHERE email = $1`,
        ["halfway@alpha.test"],
      );
      expect(users[0]?.count).toBe("0");
    });

    it("requires user:manage, which user:read does not imply", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA", ["user:read"]);
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .post("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .send({ email: "x@alpha.test", name: "X" })
        .expect(403);

      expect(errorOf(response).message).toContain("user:manage");
    });
  });

  describe("assigning roles", () => {
    it("clears a member's roles when given an empty list", async () => {
      // Replacement, not a delta — and an empty list is a legitimate
      // replacement meaning "nothing", which used to be a 500 (see the note
      // in `validateMembershipRoles`). The member keeps their membership and
      // can sign in; they simply may do nothing.
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const colleague = await seedColleague(dataSource, passwords, alpha, "OTHER");
      const token = await signIn(alpha);

      await request(httpServer(app))
        .put(`/api/v1/roles/memberships/${colleague.membership.id}`)
        .set("Authorization", `Bearer ${token}`)
        .send({ roleIds: [] })
        .expect(200);

      const member = await request(httpServer(app))
        .get(`/api/v1/members/${colleague.membership.id}`)
        .set("Authorization", `Bearer ${token}`)
        .expect(200);

      expect(dataOf<MemberView>(member).roles).toEqual([]);
    });
  });

  describe("granting and withdrawing access", () => {
    it("suspension takes effect on the member's very next request", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const colleague = await seedColleague(dataSource, passwords, alpha, "TEMP");
      const adminToken = await signIn(alpha);

      const colleagueToken = await login(colleague.user.email, colleague.password);
      await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${colleagueToken}`)
        .expect(200);

      await request(httpServer(app))
        .put(`/api/v1/members/${colleague.membership.id}/status`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: "SUSPENDED" })
        .expect(200);

      // The same unexpired token. Tenant context is rebuilt per request, so
      // the membership row is what decides (docs/MULTI_TENANCY.md §19).
      const me = await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${colleagueToken}`)
        .expect(200);
      expect(dataOf<MeResponse>(me).activeTenant).toBeNull();

      await request(httpServer(app))
        .get("/api/v1/members")
        .set("Authorization", `Bearer ${colleagueToken}`)
        .expect(403);
    });

    it("reinstating restores it", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const colleague = await seedColleague(dataSource, passwords, alpha, "BACK");
      const adminToken = await signIn(alpha);

      for (const status of ["INACTIVE", "ACTIVE"]) {
        await request(httpServer(app))
          .put(`/api/v1/members/${colleague.membership.id}/status`)
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ status })
          .expect(200);
      }

      const colleagueToken = await login(colleague.user.email, colleague.password);
      const me = await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${colleagueToken}`)
        .expect(200);

      expect(dataOf<MeResponse>(me).activeTenant?.tenantId).toBe(alpha.tenant.id);
    });

    it("refuses to change your own access", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      await seedColleague(dataSource, passwords, alpha, "OTHER");
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .put(`/api/v1/members/${alpha.membership.id}/status`)
        .set("Authorization", `Bearer ${token}`)
        .send({ status: "INACTIVE" })
        .expect(400);

      expect(errorOf(response).message).toMatch(/your own access/i);
    });

    it("always leaves an active administrator behind, because you cannot retire yourself", async () => {
      // This is the whole lockout guarantee, and it needs no separate check:
      // reaching the endpoint means the caller holds user:manage and their
      // own membership is ACTIVE, and they cannot be the member retired — so
      // the person doing the retiring is always the survivor.
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const colleague = await seedColleague(dataSource, passwords, alpha, "ADMIN2");
      const token = await login(colleague.user.email, colleague.password);

      await request(httpServer(app))
        .put(`/api/v1/members/${alpha.membership.id}/status`)
        .set("Authorization", `Bearer ${token}`)
        .send({ status: "INACTIVE" })
        .expect(200);

      // They cannot now retire themselves, so somebody can still restore the
      // other administrator.
      await request(httpServer(app))
        .put(`/api/v1/members/${colleague.membership.id}/status`)
        .set("Authorization", `Bearer ${token}`)
        .send({ status: "INACTIVE" })
        .expect(400);

      const restored = await request(httpServer(app))
        .put(`/api/v1/members/${alpha.membership.id}/status`)
        .set("Authorization", `Bearer ${token}`)
        .send({ status: "ACTIVE" })
        .expect(200);
      expect(dataOf<MemberView>(restored).status).toBe("ACTIVE");
    });

    it("replaces branch grants wholesale, and an empty list means none", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .put(`/api/v1/members/${alpha.membership.id}/branches`)
        .set("Authorization", `Bearer ${token}`)
        .send({ branchIds: [] })
        .expect(200);

      expect(dataOf<MemberView>(response).branches).toEqual([]);

      // Empty never means "all of them" — the caller now authorises nowhere.
      const me = await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(dataOf<MeResponse>(me).activeTenant?.authorizedBranchIds).toEqual([]);
    });

    it("refuses a branch grant from another laboratory", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const token = await signIn(alpha);

      await request(httpServer(app))
        .put(`/api/v1/members/${alpha.membership.id}/branches`)
        .set("Authorization", `Bearer ${token}`)
        .send({ branchIds: [beta.branch.id] })
        .expect(404);

      const grants = await dataSource
        .getRepository(BranchMembership)
        .find({ where: { membershipId: alpha.membership.id } });
      expect(grants.map((grant) => grant.branchId)).toEqual([alpha.branch.id]);
    });
  });

  describe("resetting a password", () => {
    it("issues a working credential and invalidates the old one", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const colleague = await seedColleague(dataSource, passwords, alpha, "FORGOT");
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .post(`/api/v1/members/${colleague.membership.id}/reset-password`)
        .set("Authorization", `Bearer ${token}`)
        .expect(200);

      const { temporaryPassword } = dataOf<{ temporaryPassword: string }>(response);
      expect(temporaryPassword).toBeTruthy();

      await login(colleague.user.email, temporaryPassword);

      await request(httpServer(app))
        .post("/api/v1/auth/login")
        .send({ email: colleague.user.email, password: colleague.password })
        .expect(401);
    });

    it("refuses for somebody who also works for another laboratory", async () => {
      // The password is one credential across the platform, so resetting it
      // here would be a takeover of another laboratory's staff member.
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const colleague = await seedColleague(dataSource, passwords, alpha, "SHARED");
      const token = await signIn(alpha);

      await dataSource.getRepository(TenantMembership).save({
        tenantId: beta.tenant.id,
        userId: colleague.user.id,
        status: "ACTIVE" as const,
      });

      const response = await request(httpServer(app))
        .post(`/api/v1/members/${colleague.membership.id}/reset-password`)
        .set("Authorization", `Bearer ${token}`)
        .expect(403);

      expect(errorOf(response).message).toMatch(/another laboratory/i);

      // And their existing credential is untouched.
      await login(colleague.user.email, colleague.password);
    });

    it("refuses to rename somebody who also works for another laboratory", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const colleague = await seedColleague(dataSource, passwords, alpha, "SHARED2");
      const token = await signIn(alpha);

      await dataSource.getRepository(TenantMembership).save({
        tenantId: beta.tenant.id,
        userId: colleague.user.id,
        status: "ACTIVE" as const,
      });

      await request(httpServer(app))
        .patch(`/api/v1/members/${colleague.membership.id}`)
        .set("Authorization", `Bearer ${token}`)
        .send({ name: "Renamed" })
        .expect(403);
    });

    it("renames a member who belongs only here", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const colleague = await seedColleague(dataSource, passwords, alpha, "LOCAL");
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .patch(`/api/v1/members/${colleague.membership.id}`)
        .set("Authorization", `Bearer ${token}`)
        .send({ name: "Properly Renamed", phone: "9876543210" })
        .expect(200);

      const member = dataOf<MemberView>(response);
      expect(member.name).toBe("Properly Renamed");
      expect(member.phone).toBe("9876543210");
    });
  });

  // ------------------------------------------------------------- branches

  // -------------------------------------------------------- account owner

  /**
   * The account owner (migration `AccountOwner1760198400000`).
   *
   * One membership per laboratory, flagged on the row rather than named by a
   * role, because nothing may be gated on a role's name. What these tests
   * are about is the two things that make it worth having: the owner's
   * authority cannot be edited away, and it cannot be withdrawn — so a
   * laboratory always keeps somebody able to restore everybody else's.
   */
  describe("the account owner", () => {
    /** Make this fixture's own membership the owner, holding no role at all. */
    const makeOwner = async (fixture: TenantFixture) => {
      await dataSource
        .getRepository(MembershipRole)
        .delete({ tenantId: fixture.tenant.id, membershipId: fixture.membership.id });
      await dataSource
        .getRepository(TenantMembership)
        .update({ id: fixture.membership.id }, { isOwner: true });
    };

    it("holds every permission in the catalogue, with no role granting one", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      await makeOwner(alpha);

      const token = await signIn(alpha);
      const me = await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);

      const body = dataOf<MeResponse>(me);
      expect(body.activeTenant?.roles).toEqual([]);
      expect([...(body.activeTenant?.permissions ?? [])].sort()).toEqual(
        [...PERMISSION_CODES].sort(),
      );
    });

    it("is marked on the member list, and nobody else is", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      await dataSource
        .getRepository(TenantMembership)
        .update({ id: alpha.membership.id }, { isOwner: true });
      const colleague = await seedColleague(dataSource, passwords, alpha, "OTHER");
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .get("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);

      const rows = dataOf<MemberView[]>(response);
      const owners = rows.filter((row) => row.isOwner).map((row) => row.membershipId);
      expect(owners).toEqual([alpha.membership.id]);
      expect(rows.find((row) => row.membershipId === colleague.membership.id)?.isOwner).toBe(false);
    });

    it("cannot have their access withdrawn, by anybody", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      await dataSource
        .getRepository(TenantMembership)
        .update({ id: alpha.membership.id }, { isOwner: true });
      // A second administrator: the self-change guard must not be what is
      // doing the refusing here.
      const colleague = await seedColleague(dataSource, passwords, alpha, "ADMIN2");
      const token = await login(colleague.user.email, colleague.password);

      const response = await request(httpServer(app))
        .put(`/api/v1/members/${alpha.membership.id}/status`)
        .set("Authorization", `Bearer ${token}`)
        .send({ status: "INACTIVE" })
        .expect(400);

      expect(errorOf(response).message).toMatch(/account owner/i);
    });

    it("cannot have their roles changed, and the attempt writes nothing", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      await dataSource
        .getRepository(TenantMembership)
        .update({ id: alpha.membership.id }, { isOwner: true });
      const colleague = await seedColleague(dataSource, passwords, alpha, "ADMIN2");
      const token = await login(colleague.user.email, colleague.password);

      const response = await request(httpServer(app))
        .put(`/api/v1/roles/memberships/${alpha.membership.id}`)
        .set("Authorization", `Bearer ${token}`)
        .send({ roleIds: [] })
        .expect(400);

      expect(errorOf(response).message).toMatch(/account owner/i);

      const held = await dataSource
        .getRepository(MembershipRole)
        .count({ where: { tenantId: alpha.tenant.id, membershipId: alpha.membership.id } });
      expect(held).toBe(1);
    });

    it("is never created by an invitation", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .post("/api/v1/members")
        .set("Authorization", `Bearer ${token}`)
        .send({ email: "new@alpha.test", name: "New Person" })
        .expect(201);

      expect(dataOf<MemberCredentialView>(response).member.isOwner).toBe(false);
    });

    it("is one per laboratory, and the database is what says so", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const colleague = await seedColleague(dataSource, passwords, alpha, "OTHER");

      await dataSource
        .getRepository(TenantMembership)
        .update({ id: alpha.membership.id }, { isOwner: true });

      await expect(
        dataSource
          .getRepository(TenantMembership)
          .update({ id: colleague.membership.id }, { isOwner: true }),
      ).rejects.toThrow();
    });
  });

  describe("branch administration", () => {
    it("creates, lists and updates a branch", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const token = await signIn(alpha);

      const created = dataOf<BranchView>(
        await request(httpServer(app))
          .post("/api/v1/branches")
          .set("Authorization", `Bearer ${token}`)
          .send({ name: "Andheri West", code: "andheri", phone: "02212345678" })
          .expect(201),
      );

      // Codes are normalised, as everywhere else they are tenant-unique.
      expect(created.code).toBe("ANDHERI");

      const listed = dataOf<BranchView[]>(
        await request(httpServer(app))
          .get("/api/v1/branches")
          .set("Authorization", `Bearer ${token}`)
          .expect(200),
      );
      expect(listed.map((branch) => branch.code).sort()).toEqual(["ANDHERI", "MAIN"]);

      const updated = dataOf<BranchView>(
        await request(httpServer(app))
          .patch(`/api/v1/branches/${created.id}`)
          .set("Authorization", `Bearer ${token}`)
          .send({ name: "Andheri East" })
          .expect(200),
      );
      expect(updated.name).toBe("Andheri East");
    });

    it("refuses a duplicate code within the laboratory and allows it across two", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const beta = await seedTenant(dataSource, passwords, "BETA");

      const alphaToken = await signIn(alpha);
      const response = await request(httpServer(app))
        .post("/api/v1/branches")
        .set("Authorization", `Bearer ${alphaToken}`)
        .send({ name: "Another Main", code: "MAIN" })
        .expect(409);
      expect(errorOf(response).code).toBe("CONFLICT");

      // Uniqueness is (tenant_id, code): Beta already has its own MAIN, and
      // that is not a collision with Alpha's.
      const betaToken = await signIn(beta);
      await request(httpServer(app))
        .get("/api/v1/branches")
        .set("Authorization", `Bearer ${betaToken}`)
        .expect(200);
    });

    it("reports another laboratory's branch as not found", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const token = await signIn(alpha);

      await request(httpServer(app))
        .get(`/api/v1/branches/${beta.branch.id}`)
        .set("Authorization", `Bearer ${token}`)
        .expect(404);

      await request(httpServer(app))
        .patch(`/api/v1/branches/${beta.branch.id}`)
        .set("Authorization", `Bearer ${token}`)
        .send({ name: "Taken Over" })
        .expect(404);
    });

    it("separates reading branches from changing them", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA", ["branch:read"]);
      const token = await signIn(alpha);

      await request(httpServer(app))
        .get("/api/v1/branches")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);

      const response = await request(httpServer(app))
        .post("/api/v1/branches")
        .set("Authorization", `Bearer ${token}`)
        .send({ name: "Nope", code: "NOPE" })
        .expect(403);
      expect(errorOf(response).message).toContain("branch:manage");
    });

    it("will not accept report-identity fields, which have their own endpoint", async () => {
      // Otherwise this would be a second way to change what a report prints,
      // and the one that does no file validation.
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const token = await signIn(alpha);

      await request(httpServer(app))
        .post("/api/v1/branches")
        .set("Authorization", `Bearer ${token}`)
        .send({ name: "Sneaky", code: "SNEAKY", legalName: "Someone Else Pvt Ltd" })
        .expect(400);
    });

    it("refuses to retire the laboratory's only active branch", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const token = await signIn(alpha);

      const response = await request(httpServer(app))
        .put(`/api/v1/branches/${alpha.branch.id}/status`)
        .set("Authorization", `Bearer ${token}`)
        .send({ status: "INACTIVE" })
        .expect(400);

      expect(errorOf(response).message).toMatch(/only active branch/i);
    });

    it("retiring a branch withdraws it from every member's authorised set", async () => {
      // A grant that outlived its branch would keep letting staff register
      // work against a location the laboratory has closed.
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const token = await signIn(alpha);

      const second = dataOf<BranchView>(
        await request(httpServer(app))
          .post("/api/v1/branches")
          .set("Authorization", `Bearer ${token}`)
          .send({ name: "Closing Soon", code: "CLOSING" })
          .expect(201),
      );

      await request(httpServer(app))
        .put(`/api/v1/members/${alpha.membership.id}/branches`)
        .set("Authorization", `Bearer ${token}`)
        .send({ branchIds: [alpha.branch.id, second.id] })
        .expect(200);

      const before = await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(dataOf<MeResponse>(before).activeTenant?.authorizedBranchIds).toHaveLength(2);

      await request(httpServer(app))
        .put(`/api/v1/branches/${second.id}/status`)
        .set("Authorization", `Bearer ${token}`)
        .send({ status: "INACTIVE" })
        .expect(200);

      const after = await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(dataOf<MeResponse>(after).activeTenant?.authorizedBranchIds).toEqual([
        alpha.branch.id,
      ]);

      // The grant row is still there — it is the branch that closed, not the
      // person's assignment to it, so reinstating the branch restores access.
      await request(httpServer(app))
        .put(`/api/v1/branches/${second.id}/status`)
        .set("Authorization", `Bearer ${token}`)
        .send({ status: "ACTIVE" })
        .expect(200);

      const restored = await request(httpServer(app))
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(dataOf<MeResponse>(restored).activeTenant?.authorizedBranchIds).toHaveLength(2);
    });
  });
});
