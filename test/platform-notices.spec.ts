import "./platform-environment.js";
import "./environment.js";

import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test as NestTest } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { AppModule } from "../src/app.module.js";
import { PasswordService } from "../src/auth/password.service.js";
import { configureApp } from "../src/bootstrap.js";
import { MailService } from "../src/common/mail/mail.service.js";
import type { Acceptance, Agreement } from "../src/platform/agreements.service.js";
import type { Announcement } from "../src/platform/announcements.service.js";
import type { Notice } from "../src/platform/notices.service.js";
import { PlatformWorkerService } from "../src/platform/platform-worker.service.js";
import { dataOf, errorOf, seedColleague, truncateAll } from "./fixtures.js";
import type { TenantFixture } from "./fixtures.js";
import { Platform } from "./platform-fixtures.js";

const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const NEWS = {
  kind: "NOTICE",
  title: "New report designs",
  message: "Find them under Settings.",
  tenantId: null,
  onScreen: true,
  byEmail: false,
  from: null,
  until: inHours(24),
};

describe("what the platform tells laboratories", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let platform: Platform;
  let alpha: TenantFixture;
  const sent: { to: string; subject: string; text: string }[] = [];

  beforeAll(async () => {
    const moduleRef = await NestTest.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({
        available: () => true,
        send: (message: (typeof sent)[number]) => Promise.resolve(void sent.push(message)),
      })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.init();
    dataSource = moduleRef.get(DataSource);
    platform = new Platform(app, dataSource);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await truncateAll(dataSource);
    sent.length = 0;
    await platform.reset();
    alpha = await platform.laboratory("ALPHA");
  });

  const noticesFor = async (lab = alpha) =>
    dataOf<Notice[]>(await (await platform.owner(lab))("get", "account/notices").expect(200));
  const titles = async (lab = alpha) => (await noticesFor(lab)).map((notice) => notice.title);
  const colleagueOf = async (lab: TenantFixture) => {
    const { user, password } = await seedColleague(
      dataSource,
      app.get(PasswordService),
      lab,
      "ZARA",
    );
    return platform.member(user.email, password);
  };
  const run = () => app.get(PlatformWorkerService).runAll();

  describe("announcements", () => {
    it("puts one on every screen, or one laboratory's, between its two times", async () => {
      const beta = await platform.laboratory("BETA");
      const call = await platform.operator("SUPPORT");
      await call("post", "announcements", NEWS).expect(201);
      await call("post", "announcements", {
        ...NEWS,
        kind: "MAINTENANCE",
        title: "Off for an hour tonight",
      }).expect(201);
      await call("post", "announcements", {
        ...NEWS,
        title: "Only for Beta",
        tenantId: beta.tenant.id,
      }).expect(201);
      await call("post", "announcements", {
        ...NEWS,
        title: "Tomorrow",
        from: inHours(20),
      }).expect(201);

      const seen = await noticesFor();
      expect(seen.map(({ kind, title, stays }) => [kind, title, stays])).toEqual([
        ["MAINTENANCE", "Off for an hour tonight", true],
        ["NOTICE", "New report designs", false],
      ]);
      expect(await titles(beta)).toContain("Only for Beta");
      // Not the owner, and still told.
      const zara = await colleagueOf(alpha);
      expect(dataOf<Notice[]>(await zara("get", "account/notices").expect(200))).toHaveLength(2);

      const listed = dataOf<Announcement[]>(await call("get", "announcements").expect(200));
      expect(listed).toHaveLength(4);
      const first = listed.find((one) => one.title === "New report designs");
      expect(first).toMatchObject({ createdBy: "Pat SUPPORT", labName: null, emails: 0 });
      await call("post", `announcements/${first?.id ?? ""}/end`).expect(200);
      await call("post", `announcements/${first?.id ?? ""}/end`).expect(409);
      expect(await titles()).toEqual(["Off for an hour tonight"]);
    });

    it("emails each owner once, whatever they own, and nobody who is closed", async () => {
      const beta = await platform.laboratory("BETA");
      const gamma = await platform.laboratory("GAMMA");
      await dataSource.query(`UPDATE "tenants" SET "status" = 'SUSPENDED' WHERE "id" = $1`, [
        gamma.tenant.id,
      ]);
      // One person who owns two.
      await dataSource.query(`UPDATE "tenant_memberships" SET "user_id" = $2 WHERE "id" = $1`, [
        beta.membership.id,
        alpha.user.id,
      ]);
      const delta = await platform.laboratory("DELTA");
      const call = await platform.operator();
      await call("post", "announcements", {
        ...NEWS,
        onScreen: false,
        byEmail: true,
        until: null,
      }).expect(201);
      expect(await titles(delta)).toEqual([]);
      await run();
      await run();
      expect(sent.map((email) => email.to).sort()).toEqual([alpha.user.email, delta.user.email]);
      expect(sent[0]).toMatchObject({ subject: "New report designs" });
      expect(sent[0]?.text).toMatch(/^Hello \w+ User,\n\nFind them under Settings\.$/);
      expect(dataOf<Announcement[]>(await call("get", "announcements").expect(200))).toEqual([
        expect.objectContaining({ emails: 2, sent: 2 }),
      ]);

      // Taken back before it had gone.
      sent.length = 0;
      const { id } = dataOf<{ id: string }>(
        await call("post", "announcements", { ...NEWS, byEmail: true }).expect(201),
      );
      await call("post", `announcements/${id}/end`).expect(200);
      await run();
      expect(sent).toEqual([]);
    });

    it("refuses one that would never be seen, and a role that may not", async () => {
      const call = await platform.operator();
      for (const wrong of [
        { onScreen: false },
        { until: null },
        { until: inHours(-1) },
        { from: inHours(30) },
        { title: " " },
        { message: "" },
        { kind: "ADVERT" },
      ]) {
        await call("post", "announcements", { ...NEWS, ...wrong }).expect(400);
      }
      await (await platform.operator("VIEWER"))("post", "announcements", NEWS).expect(403);
      await (await platform.operator("VIEWER"))("get", "announcements").expect(200);
    });
  });

  describe("where the plan stands", () => {
    it("tells everybody that new cases are paused, and the owner alone what is owed", async () => {
      const zara = await colleagueOf(alpha);
      const both = async (trialEnds: string) => {
        await dataSource.query(
          `UPDATE "tenants" SET "trial_ends_at" = now() + $1::interval WHERE "id" = $2`,
          [trialEnds, alpha.tenant.id],
        );
        const hers = dataOf<Notice[]>(await zara("get", "account/notices").expect(200));
        return [await noticesFor(), hers];
      };
      expect(await both("-30 days")).toEqual([[], []]);
      await dataSource.query(
        `UPDATE "platform_settings" SET "billing_started_at" = now() - interval '1 year'`,
      );
      expect(await both("5 days")).toEqual([[], []]);
      expect(await both("2 days")).toEqual([
        [expect.objectContaining({ title: expect.stringMatching(/^The trial ends on/) as string })],
        [],
      ]);
      expect(await both("-2 days")).toEqual([
        [expect.objectContaining({ title: "The trial has run out", stays: true })],
        [],
      ]);
      const [hers, theirs] = [...(await both("-9 days"))].reverse();
      expect(theirs?.[0]).toMatchObject({ kind: "PLAN", title: "New cases are paused" });
      expect(theirs?.[0]?.message).not.toContain("Ask the account owner");
      expect(hers?.[0]?.message).toContain("Ask the account owner to choose a plan.");
    });
  });

  describe("agreements", () => {
    const publish = async (kind: string, body = `The ${kind} text.`, summary = "") =>
      dataOf<Agreement>(
        await (
          await platform.operator()
        )("post", "agreements", { kind, body, summary }).expect(201),
      );
    const all = async () => [
      await publish("TERMS"),
      await publish("PRIVACY"),
      await publish("DATA_AGREEMENT"),
    ];

    it("is published by an owner, whole, and every version stays readable", async () => {
      const call = await platform.operator();
      const draft = { kind: "TERMS", summary: "", body: "Between us and [name of the company]." };
      expect(errorOf(await call("post", "agreements", draft).expect(400)).details).toEqual([
        "There are still [blanks] to fill in.",
      ]);
      await (
        await platform.operator("SUPPORT")
      )("post", "agreements", { ...draft, body: "Whole" }).expect(403);
      await platform.http().get("/api/v1/legal/terms").expect(404);

      await publish("TERMS", "First words\n\nSecond line");
      await publish("TERMS", "Better words", "Clearer about payment");
      const read = async (path: string) =>
        dataOf<Agreement & { body: string }>(
          await platform.http().get(`/api/v1/legal/${path}`).expect(200),
        );
      expect(await read("terms")).toMatchObject({ version: 2, body: "Better words" });
      expect((await read("terms?version=1")).body).toBe("First words\n\nSecond line");
      await platform.http().get("/api/v1/legal/terms?version=3").expect(404);
      await platform.http().get("/api/v1/legal/cookies").expect(404);
      await publish("DATA_AGREEMENT");
      expect((await read("data-agreement")).version).toBe(1);

      for (const change of [
        `UPDATE "legal_documents" SET "body" = 'x'`,
        `DELETE FROM "legal_documents"`,
      ]) {
        await expect(dataSource.query(change)).rejects.toThrow("never changed");
      }
    });

    it("is accepted when a laboratory is opened, or it is not opened", async () => {
      const documents = await all();
      const post = (path: string, body: object) =>
        platform.http().post(`/api/v1/auth/signup${path}`).send(body);
      await post("", {
        labName: "Sunrise",
        ownerName: "Asha Rao",
        email: "asha@sunrise.test",
        phone: "+91 98765 43210",
      }).expect(200);
      const token = /#(\S+)/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
      const page = dataOf<{ agreements: Agreement[] }>(await post("/check", { token }).expect(200));
      expect(page.agreements.map((one) => one.id)).toEqual(documents.map((one) => one.id));

      const form = { token, password: "asha's password" };
      await post("/complete", form).expect(409);
      await post("/complete", { ...form, accepted: [documents[0]?.id] }).expect(409);
      const left = await dataSource.query<unknown[]>(
        `SELECT 1 FROM "users" WHERE "email" = 'asha@sunrise.test'`,
      );
      expect(left).toEqual([]);

      await post("/complete", { ...form, accepted: documents.map((one) => one.id) }).expect(200);
      expect(
        await dataSource.query(
          `SELECT d."kind", d."version", a."name", a."email", a."ip_address" IS NOT NULL AS "from"
             FROM "legal_acceptances" a JOIN "legal_documents" d ON d."id" = a."document_id"
            ORDER BY d."kind"`,
        ),
      ).toEqual(
        ["DATA_AGREEMENT", "PRIVACY", "TERMS"].map((kind) => ({
          kind,
          version: 1,
          name: "Asha Rao",
          email: "asha@sunrise.test",
          from: true,
        })),
      );
    });

    it("asks the owner again for a new version, and keeps what they accepted before", async () => {
      expect(await titles()).toEqual([]);
      const documents = await all();
      const owner = await platform.owner(alpha);
      const accept = (ids: unknown[]) =>
        owner("post", "account/agreements/accept", { documentIds: ids });
      expect(await noticesFor()).toEqual([expect.objectContaining({ kind: "AGREEMENT" })]);
      await accept([documents[0]?.id]).expect(409);
      await accept([randomUUID()]).expect(409);
      await accept(documents.map((one) => one.id)).expect(200);
      expect(await titles()).toEqual([]);

      const newer = await publish("TERMS", "Better words", "Clearer about payment");
      expect(await noticesFor()).toEqual([expect.objectContaining({ kind: "AGREEMENT" })]);
      const zara = await colleagueOf(alpha);
      expect(dataOf<Notice[]>(await zara("get", "account/notices").expect(200))).toEqual([]);
      await zara("get", "account/agreements").expect(403);
      await zara("post", "account/agreements/accept", { documentIds: [newer.id] }).expect(403);

      const history = dataOf<Acceptance[]>(
        await accept([newer.id, documents[1]?.id, documents[2]?.id]).expect(200),
      );
      expect(history.map((one) => [one.kind, one.version, one.current, one.acceptedBy])).toEqual([
        ["TERMS", 2, true, "ALPHA User"],
        ["TERMS", 1, false, "ALPHA User"],
        ["PRIVACY", 1, true, "ALPHA User"],
        ["DATA_AGREEMENT", 1, true, "ALPHA User"],
      ]);
      await platform.laboratory("BETA");
      const listed = dataOf<(Agreement & { accepted: number; waiting: number })[]>(
        await (await platform.operator("VIEWER"))("get", "agreements").expect(200),
      );
      expect(listed[0]).toMatchObject({ kind: "TERMS", version: 2, accepted: 1, waiting: 1 });
    });
  });
});
