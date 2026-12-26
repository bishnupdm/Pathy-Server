import "./safety-environment.js";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { Test as NestTest } from "@nestjs/testing";
import cookieParser from "cookie-parser";
import request from "supertest";
import { DataSource } from "typeorm";

import { AppModule } from "../src/app.module.js";
import type { AuditLog } from "../src/audit/entities/audit-log.entity.js";
import { describeRoute } from "../src/audit/audit-targets.js";
import { fieldChanges, redact } from "../src/audit/audit-changes.js";
import {
  base32,
  codeAt,
  matchingStep,
  newSecret,
  seal,
  setupUri,
  stepAt,
  unseal,
} from "../src/auth/one-time-code.js";
import { PasswordService } from "../src/auth/password.service.js";
import { AlertsService } from "../src/common/alerts/alerts.service.js";
import { MailService } from "../src/common/mail/mail.service.js";
import { dataOf, errorOf, httpServer, seedColleague, seedTenant, truncateAll } from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

describe("one-time codes", () => {
  it("matches the RFC 6238 test vectors", () => {
    const secret = Buffer.from("12345678901234567890");
    expect(base32(secret)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    // The RFC lists eight digits; an authenticator app shows the last six.
    expect(codeAt(secret, stepAt(59_000))).toBe("287082");
    expect(codeAt(secret, stepAt(1_111_111_109_000))).toBe("081804");
    expect(codeAt(secret, stepAt(20_000_000_000_000))).toBe("353130");
  });

  it("allows a clock half a minute out and no more", () => {
    const secret = newSecret();
    const now = 1_800_000_000_000;
    expect(matchingStep(secret, codeAt(secret, stepAt(now) - 1), now)).toBe(stepAt(now) - 1);
    expect(matchingStep(secret, codeAt(secret, stepAt(now) - 5), now)).toBeNull();
  });

  it("reads a sealed secret back only under the same key", () => {
    const secret = newSecret();
    const sealed = seal(secret, "one server secret");
    expect(unseal(sealed, "one server secret")?.equals(secret)).toBe(true);
    expect(unseal(sealed, "another server secret")).toBeNull();
    expect(setupUri(secret, "Lab", "a@b.test")).toMatch(/^otpauth:\/\/totp\/Lab:a%40b\.test\?/);
  });
});

describe("what an activity log entry says", () => {
  it.each([
    ["POST", "/api/v1/orders", "orders", "create", null],
    ["PATCH", "/api/v1/patients/:id", "patients", "update", "id"],
    ["POST", "/api/v1/payments/:id/void", "payments", "void", "id"],
    [
      "PUT",
      "/api/v1/members/:membershipId/permissions",
      "members",
      "permissions.update",
      "membershipId",
    ],
    [
      "DELETE",
      "/api/v1/tests/:testId/parameters/:parameterId",
      "tests",
      "parameters.delete",
      "testId",
    ],
    ["PUT", "/api/v1/branding", "branding", "update", null],
  ])("reads %s %s", (method, path, entity, action, idParam) => {
    expect(describeRoute(method, path)).toEqual({ entity, action, idParam });
  });

  it("keeps what moved and never a secret", () => {
    expect(
      fieldChanges(
        { price: 100, updated_at: "a", token_hash: "x", name: "CBC" },
        { price: 120, updated_at: "b", token_hash: "y", name: "CBC" },
      ),
    ).toEqual([{ field: "price", from: 100, to: 120 }]);
    expect(redact({ name: "A", password: "p", nested: [{ newPassword: "q", ok: 1 }] })).toEqual({
      name: "A",
      nested: [{ ok: 1 }],
    });
  });
});

describe("safety", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let beta: TenantFixture;
  let token: string;
  let mailOn = true;
  const sent: { to: string; subject: string; text: string }[] = [];

  beforeAll(async () => {
    const moduleRef = await NestTest.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({
        available: () => mailOn,
        send: (message: (typeof sent)[number]) => {
          sent.push(message);
          return Promise.resolve();
        },
      })
      .compile();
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
    sent.length = 0;
    mailOn = true;
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    token = await login();
  });

  const signIn = (email: string, password: string, code?: string) =>
    request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email, password, ...(code === undefined ? {} : { code }) });

  const login = async (fixture = alpha, password = fixture.password): Promise<string> =>
    dataOf<TokenResponse>(await signIn(fixture.user.email, password).expect(200)).accessToken;

  const get = (path: string, as = token) =>
    request(httpServer(app))
      .get(`/api/v1/${path}`)
      .set({ Authorization: `Bearer ${as}` });

  const send = (method: "post" | "patch", path: string, body: object = {}, as = token) =>
    (method === "post"
      ? request(httpServer(app)).post(`/api/v1/${path}`)
      : request(httpServer(app)).patch(`/api/v1/${path}`)
    )
      .set({ Authorization: `Bearer ${as}` })
      .send(body);

  const log = async (query = "", as = token): Promise<AuditLog[]> =>
    dataOf<AuditLog[]>(await get(`audit-logs${query}`, as).expect(200));

  const newPatient = async () =>
    dataOf<{ id: string }>(
      await send("post", "patients", {
        firstName: "Asha",
        lastName: "Rao",
        gender: "FEMALE",
      }).expect(201),
    );

  describe("the activity log", () => {
    it("says who created and changed a record, and what it was before", async () => {
      const patient = await newPatient();
      await send("patch", `patients/${patient.id}`, {
        firstName: "Usha",
        expectedVersion: 1,
      }).expect(200);

      const [changed, created] = await log("?entity=patients");
      expect(created).toMatchObject({
        action: "create",
        entityId: patient.id,
        actorName: "ALPHA User",
        changes: { sent: { firstName: "Asha" } },
      });
      expect(changed?.entityLabel).toContain("Usha Rao");
      expect(changed?.changes?.fields).toContainEqual({
        field: "first_name",
        from: "Asha",
        to: "Usha",
      });
    });

    it("records nothing for a write that was refused", async () => {
      await send("post", "patients", { firstName: "" }).expect(400);
      expect(await log("?entity=patients")).toEqual([]);
    });

    it("never holds a password", async () => {
      await send("post", "members", {
        email: "new@alpha.test",
        name: "New Person",
        password: "a-secret-they-typed",
      }).expect(201);

      const [entry] = await log("?entity=members");
      expect(entry).toMatchObject({ action: "create", entityLabel: "New Person" });
      expect(JSON.stringify(entry)).not.toContain("a-secret-they-typed");
    });

    it("needs audit:read, and shows another laboratory nothing", async () => {
      await newPatient();
      expect(await log("?entity=patients", await login(beta))).toEqual([]);

      const clerk = await seedColleague(dataSource, passwords, alpha, "CLERK", ["patient:read"]);
      const clerkToken = dataOf<TokenResponse>(
        await signIn(clerk.user.email, clerk.password).expect(200),
      ).accessToken;
      await get("audit-logs", clerkToken).expect(403);
    });

    it("cannot be edited or deleted, even by a query", async () => {
      await newPatient();
      await expect(
        dataSource.query(`UPDATE "audit_logs" SET "actor_name" = 'Nobody'`),
      ).rejects.toThrow(/append-only/);
      await expect(dataSource.query(`DELETE FROM "audit_logs"`)).rejects.toThrow(/append-only/);
    });

    it("finds by name and by time", async () => {
      await newPatient();
      expect(await log("?entity=patients&search=asha")).toHaveLength(1);
      expect(await log("?entity=patients&search=nobody")).toHaveLength(0);
      const later = new Date(Date.now() + 60_000).toISOString();
      expect(await log(`?entity=patients&from=${later}`)).toHaveLength(0);
      expect(await log(`?entity=patients&before=${later}`)).toHaveLength(1);
    });
  });

  describe("guessing a password", () => {
    it("stops after five tries, says when, and refuses the right one too", async () => {
      for (let i = 0; i < 5; i += 1) await signIn(alpha.user.email, "wrong").expect(401);

      const refused = await signIn(alpha.user.email, alpha.password).expect(429);
      expect(errorOf(refused)).toMatchObject({
        code: "RATE_LIMITED",
        message: expect.stringMatching(/Try again in 1[45] minutes/) as string,
      });

      const actions = (await log("?entity=account")).map((entry) => entry.action);
      expect(actions.filter((action) => action === "sign-in.failed")).toHaveLength(5);
      expect(actions.filter((action) => action === "sign-in.locked")).toHaveLength(1);
      // Only that account. Everybody else can still sign in.
      await login(beta);
    });

    it("counts guesses that arrive together", async () => {
      const statuses = await Promise.all(
        Array.from({ length: 9 }, async () => (await signIn(alpha.user.email, "wrong")).status),
      );
      expect(statuses.filter((status) => status === 401)).toHaveLength(5);
      expect(statuses.filter((status) => status === 429)).toHaveLength(4);
    });

    it("treats an address nobody holds the same way", async () => {
      for (let i = 0; i < 5; i += 1) await signIn("nobody@alpha.test", "wrong").expect(401);
      await signIn("nobody@alpha.test", "wrong").expect(429);
    });

    it("forgets the misses once somebody gets in", async () => {
      for (let i = 0; i < 4; i += 1) await signIn(alpha.user.email, "wrong").expect(401);
      await login();
      for (let i = 0; i < 4; i += 1) await signIn(alpha.user.email, "wrong").expect(401);
      await login();
    });
  });

  describe("changing a password", () => {
    const NEXT = "a brand new password";

    it("needs the current one, and signs out every other device", async () => {
      const other = await login();
      await send("post", "auth/me/password", {
        currentPassword: "wrong",
        newPassword: NEXT,
      }).expect(400);
      await send("post", "auth/me/password", {
        currentPassword: alpha.password,
        newPassword: "short",
      }).expect(400);
      await send("post", "auth/me/password", {
        currentPassword: alpha.password,
        newPassword: NEXT,
      }).expect(200);

      await get("auth/me").expect(200);
      await get("auth/me", other).expect(401);
      await signIn(alpha.user.email, alpha.password).expect(401);
      await login(alpha, NEXT);
    });

    it("signs somebody out when an administrator resets theirs", async () => {
      const clerk = await seedColleague(dataSource, passwords, alpha, "CLERK");
      const clerkToken = dataOf<TokenResponse>(
        await signIn(clerk.user.email, clerk.password).expect(200),
      ).accessToken;

      await send("post", `members/${clerk.membership.id}/reset-password`).expect((response) => {
        expect(response.status).toBeLessThan(300);
      });
      await get("auth/me", clerkToken).expect(401);
    });
  });

  describe("a forgotten password", () => {
    const forgot = (email: string) =>
      request(httpServer(app)).post("/api/v1/auth/forgot-password").send({ email }).expect(200);
    const reset = (resetToken: string, newPassword = "a brand new password") =>
      request(httpServer(app))
        .post("/api/v1/auth/reset-password")
        .send({ token: resetToken, newPassword });
    const linkToken = () =>
      /https:\/\/lab\.example\/reset-password#(\S+)/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";

    it("emails a link that works once and ends every session", async () => {
      await forgot(alpha.user.email);
      expect(sent).toHaveLength(1);
      expect(sent[0]?.to).toBe(alpha.user.email);

      const resetToken = linkToken();
      await reset(resetToken).expect(200);
      await reset(resetToken, "yet another password").expect(400);
      await get("auth/me").expect(401);
      await login(alpha, "a brand new password");
    });

    it("answers the same for an address nobody holds, and sends nothing", async () => {
      const known = await forgot(alpha.user.email);
      const unknown = await forgot("nobody@alpha.test");
      expect(unknown.body).toEqual(known.body);
      expect(sent).toHaveLength(1);
    });

    it("refuses a link that has run out", async () => {
      await forgot(alpha.user.email);
      await dataSource.query(`UPDATE "password_resets" SET "expires_at" = now()`);
      await reset(linkToken()).expect(400);
    });

    it("says whether it can email at all", async () => {
      const options = () => request(httpServer(app)).get("/api/v1/auth/options").expect(200);
      expect(dataOf(await options())).toEqual({ passwordResetByEmail: true });
      mailOn = false;
      expect(dataOf(await options())).toEqual({ passwordResetByEmail: false });
    });
  });

  describe("two-step sign-in", () => {
    /** A code for a step not used yet, so no case waits for a clock. */
    const codeFor = (secret: string, offset: number) =>
      codeAt(fromBase32(secret), stepAt() + offset);

    async function turnOn() {
      const { secret } = dataOf<{ secret: string }>(
        await send("post", "auth/me/two-step/setup", { password: alpha.password }).expect(200),
      );
      const { recoveryCodes } = dataOf<{ recoveryCodes: string[] }>(
        await send("post", "auth/me/two-step/enable", { code: codeFor(secret, -1) }).expect(200),
      );
      return { secret, recoveryCodes };
    }

    it("asks for a code after the password, and takes each code once", async () => {
      const { secret } = await turnOn();

      expect(errorOf(await signIn(alpha.user.email, alpha.password).expect(401)).code).toBe(
        "CODE_REQUIRED",
      );
      // Without the password, nobody learns a code is needed.
      expect(errorOf(await signIn(alpha.user.email, "wrong").expect(401)).code).toBe(
        "UNAUTHENTICATED",
      );

      const code = codeFor(secret, 0);
      await signIn(alpha.user.email, alpha.password, code).expect(200);
      await signIn(alpha.user.email, alpha.password, code).expect(401);
    });

    it("changes nothing until a first code is right", async () => {
      await send("post", "auth/me/two-step/setup", { password: alpha.password }).expect(200);
      await send("post", "auth/me/two-step/enable", { code: "000000" }).expect(400);
      await signIn(alpha.user.email, alpha.password).expect(200);
    });

    it("takes a recovery code once", async () => {
      const { recoveryCodes } = await turnOn();
      expect(recoveryCodes).toHaveLength(8);
      const [code = ""] = recoveryCodes;
      await signIn(alpha.user.email, alpha.password, code.toUpperCase()).expect(200);
      await signIn(alpha.user.email, alpha.password, code).expect(401);
      expect(dataOf(await get("auth/me/two-step").expect(200))).toEqual({
        enabled: true,
        recoveryCodesLeft: 7,
      });
    });

    it("limits guessing the code, even with the right password", async () => {
      await turnOn();
      for (let i = 0; i < 5; i += 1) {
        await signIn(alpha.user.email, alpha.password, "000000").expect(401);
        if (i < 4) await signIn(alpha.user.email, alpha.password).expect(401);
      }
      await signIn(alpha.user.email, alpha.password, "000000").expect(429);
    });

    it("is turned off by the password, and keeps the secret out of the database", async () => {
      const { secret } = await turnOn();
      const [row] = await dataSource.query<{ otp_secret: string }[]>(
        `SELECT "otp_secret" FROM "users" WHERE "id" = $1`,
        [alpha.user.id],
      );
      expect(row?.otp_secret).not.toContain(secret);

      await send("post", "auth/me/two-step/disable", { password: "wrong" }).expect(400);
      await send("post", "auth/me/two-step/disable", { password: alpha.password }).expect(200);
      await signIn(alpha.user.email, alpha.password).expect(200);
    });
  });

  it("emails one alert per kind of failure, with nothing about a patient", () => {
    const alerts = app.get(AlertsService);
    alerts.raise("GET /a", ["A request failed with status 500."]);
    alerts.raise("GET /a", ["A request failed with status 500."]);
    alerts.raise("GET /b", ["A request failed with status 500."]);
    expect(sent.map((message) => [message.to, message.subject])).toEqual([
      ["owner@lab.example", "Lab server problem: GET /a"],
      ["owner@lab.example", "Lab server problem: GET /b"],
    ]);
  });

  describe("renewing a session over a weak connection", () => {
    const cookieOf = (response: { headers: unknown }): string =>
      (
        (response.headers as Record<string, string[] | undefined>)["set-cookie"]?.find((cookie) =>
          cookie.startsWith("labman_refresh="),
        ) ?? ""
      ).split(";")[0] ?? "";
    const renew = (cookie: string) =>
      request(httpServer(app)).post("/api/v1/auth/refresh").set("Cookie", cookie);
    const start = async () => cookieOf(await signIn(alpha.user.email, alpha.password).expect(200));

    it("renews again when the first answer never arrived", async () => {
      const old = await start();
      const lost = dataOf<TokenResponse>(await renew(old).expect(200)).accessToken;

      const second = await renew(old).expect(200);
      await get("auth/me", dataOf<TokenResponse>(second).accessToken).expect(200);
      // One live session, not two: the one nobody received is closed.
      await get("auth/me", lost).expect(401);
      // And nobody else was signed out.
      await get("auth/me").expect(200);
      await renew(cookieOf(second)).expect(200);
    });

    it("still signs everybody out when the replacement was used", async () => {
      const old = await start();
      const renewed = dataOf<TokenResponse>(await renew(old).expect(200)).accessToken;
      await get("auth/me", renewed).expect(200);

      await renew(old).expect(401);
      await get("auth/me", renewed).expect(401);
      await get("auth/me").expect(401);
    });

    it("does not bring back a session that was signed out", async () => {
      const old = await start();
      const renewed = await renew(old).expect(200);
      await request(httpServer(app))
        .post("/api/v1/auth/logout")
        .set("Cookie", cookieOf(renewed))
        .expect(200);
      await renew(old).expect(401);
    });
  });
});

function fromBase32(text: string): Buffer {
  const bits = [...text]
    .map((letter) =>
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(letter).toString(2).padStart(5, "0"),
    )
    .join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
}
