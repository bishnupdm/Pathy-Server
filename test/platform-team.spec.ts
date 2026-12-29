import "./platform-environment.js";
import "./environment.js";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test as NestTest } from "@nestjs/testing";
import request from "supertest";
import { DataSource } from "typeorm";

import { AppModule } from "../src/app.module.js";
import { codeAt, newSecret, seal, stepAt } from "../src/auth/one-time-code.js";
import { PasswordService } from "../src/auth/password.service.js";
import { configureApp } from "../src/bootstrap.js";
import { MailService } from "../src/common/mail/mail.service.js";
import type { PlatformLogEntry } from "../src/platform/platform-log.service.js";
import type { TeamMember, Welcome } from "../src/platform/team.service.js";
import { dataOf, errorOf, httpServer, truncateAll } from "./fixtures.js";

const ADMIN = "https://admin.example";
const PASSWORD = "an operator password";
const ANN = {
  name: "Ann Mathew",
  email: "ann@platform.test",
  role: "STAFF",
  permissions: ["tickets:manage"],
};

/** The base32 an authenticator app is given, as the bytes behind it. */
const bytesOf = (key: string): Buffer => {
  const bits = [...key]
    .map((letter) =>
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(letter).toString(2).padStart(5, "0"),
    )
    .join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
};

describe("the team", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let mailWorks = true;
  const secret = newSecret();
  const sent: { to: string; text: string }[] = [];

  beforeAll(async () => {
    const moduleRef = await NestTest.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({
        available: () => mailWorks,
        send: (message: (typeof sent)[number]) => {
          sent.push(message);
          return Promise.resolve();
        },
      })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.init();
    dataSource = moduleRef.get(DataSource);
  });
  afterAll(async () => {
    await app.close();
  });

  let step = 0;
  let cookie = "";
  /** Each code works once, so a test asks for the next one each time. */
  const code = () => {
    // A drift of one step either side is allowed, which makes three to use.
    const next = codeAt(secret, stepAt() - 1 + step);
    step += 1;
    return next;
  };
  const send = (
    method: "get" | "post" | "put" | "delete",
    path: string,
    body?: object,
    as = cookie,
  ) => {
    const agent = request(httpServer(app));
    const made = agent[method](`/api/v1/platform/${path}`).set("Origin", ADMIN).set("Cookie", as);
    return body === undefined ? made : made.send(body);
  };
  const cookieOf = (response: request.Response) =>
    String(response.get("Set-Cookie")?.[0]?.split(";")[0]);
  const signIn = (email: string, password: string, with_: string) =>
    send("post", "session", { email, password, code: with_ }, "");
  const tokenIn = (link: string | null) => link?.split("#")[1] ?? "";
  const add = async (over: object = {}) =>
    dataOf<Welcome>(await send("post", "team", { ...ANN, code: code(), ...over }).expect(201));
  /** Everything behind the link, up to being signed in. */
  const setUp = async (link: string | null, password = "ann chose this one") => {
    const token = tokenIn(link);
    const shown = dataOf<{ name: string; email: string; secret: string; uri: string }>(
      await send("post", "session/setup/check", { token }, "").expect(200),
    );
    const key = bytesOf(shown.secret);
    const done = await send(
      "post",
      "session/setup",
      { token, password, code: codeAt(key, stepAt() - 1) },
      "",
    ).expect(200);
    return { shown, key, cookie: cookieOf(done), me: dataOf(done) };
  };

  beforeEach(async () => {
    await truncateAll(dataSource);
    sent.length = 0;
    mailWorks = true;
    step = 0;
    await dataSource.query(
      `INSERT INTO "platform_operators" ("email", "name", "password_hash", "otp_secret", "role")
       VALUES ('ops@platform.test', 'Priya', $1, $2, 'OWNER')`,
      [await app.get(PasswordService).hash(PASSWORD), seal(secret, process.env.JWT_SECRET ?? "")],
    );
    cookie = cookieOf(await signIn("ops@platform.test", PASSWORD, code()).expect(200));
  });

  it("adds somebody, who chooses their own password and may do what was given", async () => {
    const { link, emailed, member } = await add();
    expect(link).toMatch(/^https:\/\/admin\.example\/welcome#/);
    expect(emailed).toBe(true);
    expect(sent[0]?.to).toBe(ANN.email);
    expect(sent[0]?.text).toContain(link);
    expect(member).toMatchObject({
      ready: false,
      permissions: ["tickets:view", "tickets:manage"],
    });

    const { shown, me, cookie: ann } = await setUp(link);
    expect(shown).toMatchObject({ name: ANN.name, email: ANN.email });
    expect(shown.uri).toContain(shown.secret);
    expect(me).toMatchObject({ name: ANN.name, role: "STAFF" });
    await send("get", "tickets", undefined, ann).expect(200);
    await send("get", "laboratories", undefined, ann).expect(403);

    // Good once.
    await send("post", "session/setup/check", { token: tokenIn(link) }, "").expect(404);
    const team = dataOf<TeamMember[]>(await send("get", "team").expect(200));
    expect(team.find((one) => one.id === member.id)).toMatchObject({
      ready: true,
      waitingUntil: null,
    });
  });

  it("takes a code from the owner's phone that was not used before", async () => {
    await send("post", "team", ANN).expect(403);
    await send("post", "team", { ...ANN, code: "000000" }).expect(403);
    // The one that signed them in, as somebody who watched it being typed would have.
    await send("post", "team", { ...ANN, code: codeAt(secret, stepAt() - 1) }).expect(403);
    expect(await dataSource.query(`SELECT 1 FROM "platform_operators"`)).toHaveLength(1);
    await add();
  });

  it("stops guessing at the code", async () => {
    for (let guess = 0; guess < 5; guess += 1) {
      await send("post", "team", { ...ANN, code: "000000" }).expect(403);
    }
    await send("post", "team", { ...ANN, code: code() }).expect(429);
  });

  it("asks for a code to make an owner, and not to change what somebody may do", async () => {
    const { member } = await add();
    const at = `team/${member.id}`;
    const staff = { name: "Ann M", role: "STAFF", permissions: ["log:view", "billing:manage"] };
    expect(dataOf<TeamMember>(await send("put", at, staff).expect(200))).toMatchObject({
      name: "Ann M",
      permissions: ["billing:view", "billing:manage", "log:view"],
    });

    const owner = { name: "Ann M", role: "OWNER", permissions: ["log:view"] };
    await send("put", at, owner).expect(403);
    const made = dataOf<TeamMember>(await send("put", at, { ...owner, code: code() }).expect(200));
    expect(made.permissions).toContain("laboratories:manage");
    // Listed nowhere, so there is nothing about an owner to edit away.
    expect(
      await dataSource.query(`SELECT "permissions" FROM "platform_operators" WHERE "id" = $1`, [
        member.id,
      ]),
    ).toEqual([{ permissions: [] }]);

    const log = dataOf<PlatformLogEntry[]>(await send("get", "log").expect(200));
    expect(log.find((entry) => entry.action === "operator.access")?.detail).toBe(
      "Owner Before: Manages billing. Sees log.",
    );
  });

  it("gives a new link for a lost phone, and the old password stops at once", async () => {
    const first = await add();
    const ann = await setUp(first.link);
    const again = dataOf<Welcome>(
      await send("post", `team/${first.member.id}/link`, { code: code() }).expect(200),
    );
    await send("get", "session", undefined, ann.cookie).expect(401);
    await signIn(ANN.email, "ann chose this one", codeAt(ann.key, stepAt())).expect(401);
    const back = await setUp(again.link, "and this one is new");
    expect(back.shown.secret).not.toBe(ann.shown.secret);
    await send("get", "tickets", undefined, back.cookie).expect(200);
  });

  it("refuses a link that is old, and says the address is taken", async () => {
    const { link } = await add();
    expect(
      errorOf(await send("post", "team", { ...ANN, code: code() }).expect(409)).message,
    ).toMatch(/already on the team/);
    await dataSource.query(`UPDATE "platform_operators" SET "setup_expires_at" = now()
                             WHERE "setup_expires_at" IS NOT NULL`);
    await send("post", "session/setup/check", { token: tokenIn(link) }, "").expect(404);
    await send(
      "post",
      "session/setup",
      { token: tokenIn(link), password: "long enough for it", code: "123456" },
      "",
    ).expect(404);
  });

  it("gives the link to hand over when there is no email", async () => {
    mailWorks = false;
    const { link, emailed } = await add();
    expect(emailed).toBe(false);
    await setUp(link);
  });

  it("forgets somebody who never came, and keeps whoever did something", async () => {
    const { member } = await add();
    await send("post", `team/${member.id}/retire`).expect(200);
    expect(dataOf<TeamMember[]>(await send("get", "team").expect(200))).toHaveLength(1);

    const back = await add();
    await setUp(back.link);
    await send("post", `team/${back.member.id}/retire`).expect(200);
    const kept = dataOf<TeamMember[]>(await send("get", "team").expect(200));
    expect(kept.find((one) => one.id === back.member.id)?.status).toBe("INACTIVE");
    await send("post", `team/${back.member.id}/restore`).expect(403);
    const theirs = `log?operatorId=${back.member.id}`;
    const log = dataOf<PlatformLogEntry[]>(await send("get", theirs).expect(200));
    expect(log.map((entry) => entry.action).sort()).toEqual(["operator.ready", "sign-in"]);
  });

  describe("somebody's own account", () => {
    it("changes the password with the old one, and signs out everywhere else", async () => {
      const other = cookieOf(await signIn("ops@platform.test", PASSWORD, code()).expect(200));
      const own = dataOf<{ how: string; sessions: { current: boolean }[] }>(
        await send("get", "account").expect(200),
      );
      expect(own.how).toBe("password");
      expect(own.sessions.map((session) => session.current)).toEqual([true, false]);

      const change = { current: "a guess", password: "a much better one" };
      expect(errorOf(await send("put", "account/password", change).expect(400)).message).toBe(
        "That is not your password.",
      );
      await send("put", "account/password", { ...change, current: PASSWORD }).expect(200);
      await send("get", "session", undefined, other).expect(401);
      await send("get", "session").expect(200);
      await signIn("ops@platform.test", PASSWORD, code()).expect(401);
    });

    it("moves to another authenticator only once its code is right", async () => {
      const given = dataOf<{ secret: string; sealed: string }>(
        await send("post", "account/authenticator").expect(200),
      );
      const key = bytesOf(given.secret);
      const swap = { current: PASSWORD, sealed: given.sealed, code: codeAt(key, stepAt()) };
      await send("put", "account/authenticator", { ...swap, code: "000000" }).expect(400);
      await send("put", "account/authenticator", { ...swap, current: "a guess" }).expect(400);
      await send("put", "account/authenticator", { ...swap, sealed: "a.b.c" }).expect(400);
      await send("put", "account/authenticator", swap).expect(200);
      await signIn("ops@platform.test", PASSWORD, code()).expect(401);
      await signIn("ops@platform.test", PASSWORD, codeAt(key, stepAt() + 1)).expect(200);
    });

    it("renames itself, and signs its other browsers out", async () => {
      const other = cookieOf(await signIn("ops@platform.test", PASSWORD, code()).expect(200));
      await send("put", "account", { name: " Priya  Nair " }).expect(200);
      expect(dataOf(await send("get", "session").expect(200))).toMatchObject({
        name: "Priya Nair",
      });
      await send("delete", "account/sessions").expect(200);
      await send("get", "session", undefined, other).expect(401);
      await send("get", "session").expect(200);
    });
  });
});
