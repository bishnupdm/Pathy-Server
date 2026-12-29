import { provider } from "./operators-environment.js";
import "./environment.js";

import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { DiscoveryModule, DiscoveryService, MetadataScanner } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test as NestTest } from "@nestjs/testing";
import request from "supertest";
import { DataSource } from "typeorm";

import { AppModule } from "../src/app.module.js";
import { configureApp } from "../src/bootstrap.js";
import { addressCheck } from "../src/platform/operator-addresses.js";
import { ANY_OPERATOR, OPERATOR_MAY } from "../src/platform/operator.guard.js";
import { OperatorsService } from "../src/platform/operators.service.js";
import type { TeamMember, Welcome } from "../src/platform/team.service.js";
import { dataOf, errorOf, httpServer, truncateAll } from "./fixtures.js";
import { addOperator, PEOPLE } from "./platform-fixtures.js";
import type { Person } from "./platform-fixtures.js";

const ADMIN = "https://admin.example";
const OFFICE = "198.51.100.7";
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const strangers = generateKeyPairSync("rsa", { modulusLength: 2048 });

describe("operators", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  const ids: Partial<Record<string, string>> = {};

  beforeAll(async () => {
    const moduleRef = await NestTest.createTestingModule({
      imports: [AppModule, DiscoveryModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.init();
    dataSource = moduleRef.get(DataSource);
  });
  afterAll(async () => {
    await app.close();
  });

  const http = () => request(httpServer(app));
  const add = async (name: string, person: Person) => {
    const email = `${name.toLowerCase()}@platform.test`;
    ids[name] = await addOperator(dataSource, email, name, PEOPLE[person]);
  };
  /** Signed in as somebody, by the same call single sign-on makes. */
  const as = async (name: string) => {
    const opened = await app
      .get(OperatorsService)
      .signInAs(`${name.toLowerCase()}@platform.test`, OFFICE);
    return (method: "get" | "post" | "put" | "delete", path: string, body: object = {}) => {
      const agent = http();
      return agent[method](`/api/v1/platform/${path}`)
        .set("Origin", ADMIN)
        .set("X-Forwarded-For", OFFICE)
        .set("Cookie", `labman_operator=${opened?.token ?? ""}`)
        .send(method === "get" ? undefined : body);
    };
  };

  beforeEach(async () => {
    await truncateAll(dataSource);
    await add("Olive", "OWNER");
    await add("Sam", "SUPPORT");
    await add("Bina", "BILLING");
    await add("Vic", "VIEWER");
  });

  describe("access", () => {
    it("says of every route, reads included, what it takes to use it", () => {
      const scanner = new MetadataScanner();
      const missing: string[] = [];
      let seen = 0;
      for (const { metatype, instance } of app.get(DiscoveryService).getControllers()) {
        if (typeof metatype !== "function") continue;
        if (!String(Reflect.getMetadata("path", metatype)).startsWith("platform/")) continue;
        const prototype = Object.getPrototypeOf(instance) as Record<string, object>;
        for (const name of scanner.getAllMethodNames(prototype)) {
          const handler = prototype[name];
          if (!handler || Reflect.getMetadata("method", handler) === undefined) continue;
          // Signing in and out is before anybody is known.
          if (metatype.name === "PlatformSessionController" && name !== "current") continue;
          seen += 1;
          if (
            Reflect.getMetadata(OPERATOR_MAY, handler) === undefined &&
            Reflect.getMetadata(ANY_OPERATOR, handler) !== true
          ) {
            missing.push(`${metatype.name}.${name}`);
          }
        }
      }
      expect(seen).toBeGreaterThan(40);
      expect(missing).toEqual([]);
    });

    it("lets each person do their own work and nothing else", async () => {
      const lab = randomUUID();
      ids.Nia = await addOperator(dataSource, "nia@platform.test", "Nia", []);
      ids.Tom = await addOperator(dataSource, "tom@platform.test", "Tom", ["tickets:manage"]);
      // 404 is past the door: there is no such laboratory.
      const table: [string, "get" | "post" | "put", string, number][] = [
        ["Olive", "post", `laboratories/${lab}/approve`, 404],
        ["Sam", "post", `laboratories/${lab}/approve`, 404],
        ["Bina", "post", `laboratories/${lab}/approve`, 403],
        ["Vic", "post", `laboratories/${lab}/approve`, 403],
        ["Vic", "get", "laboratories", 200],
        ["Vic", "get", "invoices", 200],
        ["Sam", "get", "team", 403],
        ["Vic", "put", `team/${ids.Sam ?? ""}`, 403],
        ["Bina", "post", `team/${ids.Vic ?? ""}/retire`, 403],
        ["Sam", "post", "settings/start-billing", 403],
        // One section, and no other, not even to look at.
        ["Tom", "get", "tickets", 200],
        ["Tom", "post", `tickets/${lab}/resolve`, 404],
        ["Tom", "get", "laboratories", 403],
        ["Tom", "get", "invoices", 403],
        ["Tom", "get", "log", 403],
        // Nothing yet: their own account, and an overview with nothing on it.
        ["Nia", "get", "session", 200],
        ["Nia", "get", "account", 200],
        ["Nia", "get", "metrics", 200],
        ["Nia", "get", "tickets", 403],
      ];
      for (const [name, method, path, status] of table) {
        const response = await (await as(name))(method, path, { answer: "" });
        expect(response.status, `${name} ${method} ${path}`).toBe(status);
      }
    });

    it("leaves out of the overview and the menu what somebody may not see", async () => {
      await addOperator(dataSource, "tom@platform.test", "Tom", ["tickets:view"]);
      await addOperator(dataSource, "bo@platform.test", "Bo", ["billing:view"]);
      const [tom, bo, vic] = [await as("Tom"), await as("Bo"), await as("Vic")];
      type Seen = { months: object[]; calls?: object[]; now?: object };
      const seen = async (call: typeof tom) => {
        const { months, calls, now } = dataOf<Seen>(await call("get", "metrics").expect(200));
        return [Object.keys(months[0] ?? {}).length, calls !== undefined, now !== undefined];
      };
      expect(await seen(tom)).toEqual([1, false, false]);
      expect(await seen(bo)).toEqual([8, false, false]);
      expect(await seen(vic)).toEqual([9, true, true]);

      expect(dataOf(await tom("get", "metrics/waiting").expect(200))).toEqual({ tickets: 0 });
      expect(dataOf(await bo("get", "metrics/waiting").expect(200))).toEqual({});
      expect(dataOf(await vic("get", "metrics/waiting").expect(200))).toEqual({
        laboratories: 0,
        tickets: 0,
        errors: 0,
      });
    });

    it("counts from the next click, retires somebody at once, and never the owner's own", async () => {
      const olive = await as("Olive");
      const sam = await as("Sam");
      const to = (permissions: string[]) => ({ name: "Sam", role: "STAFF", permissions });
      const changed = await olive("put", `team/${ids.Sam ?? ""}`, to(["errors:view"])).expect(200);
      expect(dataOf<TeamMember>(changed).permissions).toEqual(["errors:view"]);
      expect(errorOf(await sam("post", `errors/${randomUUID()}/resolve`).expect(403)).code).toBe(
        "FORBIDDEN",
      );
      await sam("get", "errors").expect(200);
      await sam("get", "laboratories").expect(403);

      // Managing comes with seeing, and nothing that is not on the list is kept.
      const more = await olive("put", `team/${ids.Sam ?? ""}`, to(["errors:manage"])).expect(200);
      expect(dataOf<TeamMember>(more).permissions).toEqual(["errors:view", "errors:manage"]);
      await olive("put", `team/${ids.Sam ?? ""}`, to(["team:manage"])).expect(400);

      await olive("post", `team/${ids.Sam ?? ""}/retire`).expect(200);
      await sam("get", "session").expect(401);
      const team = dataOf<TeamMember[]>(await olive("get", "team").expect(200));
      expect(team.find((one) => one.name === "Sam")).toMatchObject({ status: "INACTIVE" });

      await olive("post", `team/${ids.Olive ?? ""}/retire`).expect(403);
      await olive("put", `team/${ids.Olive ?? ""}`, to([])).expect(403);
    });

    it("always leaves an owner, even when two demote each other together", async () => {
      await add("Omar", "OWNER");
      const [olive, omar] = [await as("Olive"), await as("Omar")];
      const demoted = (name: string) => ({ name, role: "STAFF", permissions: [] });
      const answers = await Promise.all([
        olive("put", `team/${ids.Omar ?? ""}`, demoted("Omar")),
        omar("put", `team/${ids.Olive ?? ""}`, demoted("Olive")),
      ]);
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 403]);
      expect(
        await dataSource.query(`SELECT 1 FROM "platform_operators" WHERE "role" = 'OWNER'`),
      ).toHaveLength(1);
    });

    it("adds somebody with single sign-on only soon after signing in", async () => {
      const olive = await as("Olive");
      const ann = {
        name: "Ann",
        email: "ann@platform.test",
        role: "STAFF",
        permissions: ["log:view"],
      };
      await dataSource.query(
        `UPDATE "platform_sessions" SET "created_at" = now() - interval '11 minutes'`,
      );
      expect(errorOf(await olive("post", "team", ann).expect(403)).message).toContain("Sign out");
      const again = await as("Olive");
      const added = dataOf<Welcome>(await again("post", "team", ann).expect(201));
      // Nothing to set up: their company account is their way in.
      expect(added).toMatchObject({ link: null, member: { ready: true, waitingUntil: null } });
      await (await as("Ann"))("get", "log").expect(200);
      await again("post", `team/${added.member.id}/link`).expect(409);
      await again("put", "account/password", {
        current: "x",
        password: "a long enough one",
      }).expect(404);
    });
  });

  it("answers only the addresses on the list", async () => {
    const olive = await as("Olive");
    await olive("get", "team").expect(200);
    await olive("get", "team").set("X-Forwarded-For", "203.0.113.1").expect(404);
    await olive("get", "team").set("X-Forwarded-For", "10.1.200.3").expect(200);
    // Not even the way in.
    await http()
      .get("/api/v1/platform/session/how")
      .set("X-Forwarded-For", "203.0.113.1")
      .expect(404);

    const allows = addressCheck(["198.51.100.7", "2001:db8::/32"]);
    expect(["::ffff:198.51.100.7", "2001:db8:5::1"].map(allows)).toEqual([true, true]);
    expect(["198.51.100.8", "2001:db9::1", "", undefined].map(allows)).toEqual(
      Array(4).fill(false),
    );
    expect(addressCheck([])("anything")).toBe(true);
  });

  describe("single sign-on", () => {
    const get = (path: string, cookie = "") =>
      http()
        .get(`/api/v1/platform/session/${path}`)
        .set("X-Forwarded-For", OFFICE)
        .set("Cookie", cookie);

    /** Walks the whole way round, with what the provider says left to the test. */
    const walk = async (
      over: Record<string, unknown> = {},
      { key = keys.privateKey, state = (real: string) => real } = {},
    ) => {
      let asked = new URLSearchParams();
      let nonce = "";
      let challenge = "";
      provider.answer = (path, body) => {
        if (path === "/.well-known/openid-configuration") {
          return {
            issuer: provider.issuer,
            authorization_endpoint: `${provider.issuer}/authorize`,
            token_endpoint: `${provider.issuer}/token`,
            jwks_uri: `${provider.issuer}/keys`,
          };
        }
        if (path === "/keys") {
          return { keys: [{ ...keys.publicKey.export({ format: "jwk" }), kid: "one" }] };
        }
        asked = body;
        return {
          id_token: new JwtService({}).sign(
            {
              iss: provider.issuer,
              aud: "lab-admin",
              nonce,
              email: "Sam@platform.test",
              email_verified: true,
              ...over,
            },
            {
              privateKey: key.export({ type: "pkcs8", format: "pem" }),
              algorithm: "RS256",
              keyid: "one",
              ...(over.exp === undefined ? { expiresIn: "5m" } : {}),
            },
          ),
        };
      };
      const start = await get("sso").expect(302);
      const url = new URL(start.get("Location") ?? "");
      nonce = url.searchParams.get("nonce") ?? "";
      challenge = url.searchParams.get("code_challenge") ?? "";
      const cookie = String(start.get("Set-Cookie")?.[0]?.split(";")[0]);
      const back = await get(
        `sso/callback?code=abc&state=${state(url.searchParams.get("state") ?? "")}`,
        cookie,
      ).expect(302);
      const session = (back.get("Set-Cookie") ?? []).find((one) =>
        one.startsWith("labman_operator="),
      );
      return { back, asked, challenge, session: session?.split(";")[0] };
    };

    it("signs in the operator with that verified address", async () => {
      expect(dataOf(await get("how").expect(200))).toEqual({ how: "sso" });
      const { back, asked, challenge, session } = await walk();
      expect(back.get("Location")).toBe(ADMIN);
      expect(asked.get("redirect_uri")).toBe(
        "https://api.example/api/v1/platform/session/sso/callback",
      );
      const verifier = asked.get("code_verifier") ?? "";
      expect(createHash("sha256").update(verifier).digest("base64url")).toBe(challenge);

      const me = await http()
        .get("/api/v1/platform/session")
        .set("Origin", ADMIN)
        .set("X-Forwarded-For", OFFICE)
        .set("Cookie", session ?? "")
        .expect(200);
      expect(dataOf(me)).toMatchObject({ name: "Sam", role: "STAFF" });
    });

    it("refuses anybody not on the team, and a retired operator", async () => {
      const stranger = await walk({ email: "eve@platform.test" });
      expect(stranger.back.get("Location")).toBe(`${ADMIN}/?sso=unknown`);
      await dataSource.query(`UPDATE "platform_operators" SET "status" = 'INACTIVE'`);
      const retired = await walk();
      expect(retired.back.get("Location")).toBe(`${ADMIN}/?sso=unknown`);
      expect([stranger.session, retired.session]).toEqual([undefined, undefined]);
    });

    it("refuses an answer that is not for this sign-in", async () => {
      const wrong: [string, Parameters<typeof walk>][] = [
        ["unverified address", [{ email_verified: false }]],
        ["another application", [{ aud: "somebody-else" }]],
        ["another provider", [{ iss: "https://evil.example" }]],
        ["another sign-in", [{ nonce: "old" }]],
        ["expired", [{ exp: Math.floor(Date.now() / 1000) - 3600 }]],
        ["signed by somebody else", [{}, { key: strangers.privateKey }]],
        ["another browser", [{}, { state: () => "forged" }]],
      ];
      for (const [what, given] of wrong) {
        const { back, session } = await walk(...given);
        expect(back.get("Location"), what).toBe(`${ADMIN}/?sso=failed`);
        expect(session, what).toBeUndefined();
      }
    });

    it("turns the password off", async () => {
      await http()
        .post("/api/v1/platform/session")
        .set("Origin", ADMIN)
        .set("X-Forwarded-For", OFFICE)
        .send({ email: "olive@platform.test", password: "x", code: "123456" })
        .expect(404);
    });
  });
});
