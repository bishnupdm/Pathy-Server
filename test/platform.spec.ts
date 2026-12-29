import "./platform-environment.js";
import "./environment.js";

import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { DiscoveryModule, DiscoveryService } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test as NestTest } from "@nestjs/testing";
import request from "supertest";
import { DataSource } from "typeorm";

import { AppModule } from "../src/app.module.js";
import { codeAt, newSecret, seal, stepAt } from "../src/auth/one-time-code.js";
import { PasswordService } from "../src/auth/password.service.js";
import { configureApp } from "../src/bootstrap.js";
import { ErrorListService } from "../src/common/alerts/error-list.service.js";
import { MailService } from "../src/common/mail/mail.service.js";
import type { ServerError } from "../src/platform/errors.service.js";
import type { LaboratoryRow } from "../src/platform/laboratories.service.js";
import { OperatorGuard } from "../src/platform/operator.guard.js";
import { SignupsService } from "../src/platform/signups.service.js";
import type { Invitation } from "../src/platform/signups.service.js";
import { dataOf, errorOf, httpServer, seedTenant, truncateAll } from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

const ADMIN = "https://admin.example";
const OPERATOR = "ops@platform.test";
const PASSWORD = "an operator password";

const FORM = {
  labName: "Sunrise Diagnostics",
  ownerName: "Asha Rao",
  email: "asha@sunrise.test",
  phone: "+91 98765 43210",
};

interface Me {
  email: string;
  activeTenant: { tenantId: string; permissions: string[]; branches: unknown[] } | null;
  closedLaboratories: { name: string; status: string }[];
}

describe("the platform", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let discovery: DiscoveryService;
  let mailWorks = true;
  const secret = newSecret();
  const sent: { to: string | string[]; subject: string; text: string }[] = [];

  beforeAll(async () => {
    const moduleRef = await NestTest.createTestingModule({ imports: [AppModule, DiscoveryModule] })
      .overrideProvider(MailService)
      .useValue({
        available: () => true,
        send: (message: (typeof sent)[number]) => {
          if (!mailWorks) return Promise.reject(new Error("refused"));
          sent.push(message);
          return Promise.resolve();
        },
      })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.init();
    dataSource = moduleRef.get(DataSource);
    passwords = moduleRef.get(PasswordService);
    discovery = moduleRef.get(DiscoveryService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await truncateAll(dataSource);
    sent.length = 0;
    mailWorks = true;
    await dataSource.query(
      `INSERT INTO "platform_operators" ("email", "name", "password_hash", "otp_secret", "role")
       VALUES ($1, 'Priya', $2, $3, 'OWNER')`,
      [OPERATOR, await passwords.hash(PASSWORD), seal(secret, process.env.JWT_SECRET ?? "")],
    );
  });

  const http = () => request(httpServer(app));

  const operatorSignIn = (over: Partial<Record<"email" | "password" | "code", string>> = {}) =>
    http()
      .post("/api/v1/platform/session")
      .set("Origin", ADMIN)
      .send({
        email: OPERATOR,
        password: PASSWORD,
        code: codeAt(secret, stepAt()),
        ...over,
      });

  const asOperator = async () => {
    const response = await operatorSignIn().expect(200);
    const cookie = String(response.get("Set-Cookie")?.[0]?.split(";")[0]);
    const call = (method: "get" | "post" | "put" | "delete", path: string, body?: object) => {
      const agent = http();
      const made = agent[method](`/api/v1/platform/${path}`)
        .set("Origin", ADMIN)
        .set("Cookie", cookie);
      return body === undefined ? made : made.send(body);
    };
    return { cookie, call };
  };

  const linkIn = (index = sent.length - 1): string =>
    /#(\S+)/.exec(sent[index]?.text ?? "")?.[1] ?? "";
  const post = (path: string, body: object) => http().post(`/api/v1/auth/${path}`).send(body);
  const signIn = (email: string, password: string) => post("login", { email, password });
  const me = async (token: string): Promise<Me> =>
    dataOf<Me>(
      await http().get("/api/v1/auth/me").set("Authorization", `Bearer ${token}`).expect(200),
    );
  const tokenOf = async (email: string, password: string): Promise<string> =>
    dataOf<TokenResponse>(await signIn(email, password).expect(200)).accessToken;

  const signUp = async (form = FORM, password = "asha's password") => {
    await post("signup", form).expect(200);
    return dataOf<{ email: string; waitingForApproval: boolean }>(
      await post("signup/complete", { token: linkIn(), password }).expect(200),
    );
  };

  describe("who gets in", () => {
    it("puts the operator guard on every platform route", () => {
      const controllers = discovery
        .getControllers()
        .map((wrapper) => wrapper.metatype)
        .filter((type): type is NonNullable<typeof type> => typeof type === "function");
      const platform = controllers.filter((type) =>
        String(Reflect.getMetadata("path", type)).startsWith("platform"),
      );
      expect(platform.length).toBeGreaterThan(5);
      for (const type of platform) {
        expect(Reflect.getMetadata("__guards__", type)).toContain(OperatorGuard);
      }
    });

    it("refuses an account owner, who holds every permission there is", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      await dataSource.query(`UPDATE "tenant_memberships" SET "is_owner" = true`);
      const token = await tokenOf(alpha.user.email, alpha.password);
      const id = alpha.tenant.id;
      for (const [method, path] of [
        ["get", "session"],
        ["get", "laboratories"],
        ["post", `laboratories/${id}/approve`],
        ["post", `laboratories/${id}/suspend`],
        ["post", `laboratories/${id}/reopen`],
        ["put", `laboratories/${id}/reports`],
        ["get", "invitations"],
        ["post", "invitations"],
        ["post", `invitations/${id}/send-again`],
        ["delete", `invitations/${id}`],
        ["get", "errors"],
        ["post", `errors/${id}/resolve`],
        ["get", "log"],
      ] as const) {
        const agent = http();
        const response = await agent[method](`/api/v1/platform/${path}`)
          .set("Origin", ADMIN)
          .set("Authorization", `Bearer ${token}`)
          .send({});
        expect(response.status, `${method} ${path}`).toBe(401);
      }
      // Nor does their password open the other door.
      await operatorSignIn({ email: alpha.user.email, password: alpha.password }).expect(401);
    });

    it("refuses the operator's own cookie from the laboratories' application", async () => {
      const { cookie } = await asOperator();
      const from = (origin: string) =>
        http().get("/api/v1/platform/laboratories").set("Origin", origin).set("Cookie", cookie);
      await from("https://lab.example").expect(404);
      await from("http://localhost:3000").expect(404);
      await from(ADMIN).expect(200);
      // No origin named at all: refused for anything that changes something.
      await http()
        .post(`/api/v1/platform/laboratories/${randomUUID()}/approve`)
        .set("Cookie", cookie)
        .expect(404);
    });

    it("needs the right password and an unused code, and says only that", async () => {
      const wrong = [
        await operatorSignIn({ password: "nope" }).expect(401),
        await operatorSignIn({ code: "000000" }).expect(401),
        await operatorSignIn({ email: "nobody@platform.test" }).expect(401),
      ];
      expect(new Set(wrong.map((response) => errorOf(response).message)).size).toBe(1);

      const code = codeAt(secret, stepAt());
      await operatorSignIn({ code }).expect(200);
      await operatorSignIn({ code }).expect(401);
    });

    it("locks after five wrong tries", async () => {
      for (let i = 0; i < 5; i += 1) await operatorSignIn({ password: "nope" }).expect(401);
      await operatorSignIn().expect(429);
    });

    it("ends on sign-out, and at once when an operator is retired", async () => {
      const first = await asOperator();
      await first.call("delete", "session").expect(200);
      await first.call("get", "session").expect(401);

      await dataSource.query(`UPDATE "platform_operators" SET "otp_last_step" = NULL`);
      const second = await asOperator();
      await second.call("get", "session").expect(200);
      await dataSource.query(`UPDATE "platform_operators" SET "status" = 'INACTIVE'`);
      await second.call("get", "session").expect(401);
    });

    it("opens nothing in a laboratory", async () => {
      const { cookie } = await asOperator();
      await http().get("/api/v1/patients").set("Cookie", cookie).expect(401);
    });
  });

  describe("signing up", () => {
    it("creates nothing until the link is opened", async () => {
      await post("signup", FORM).expect(200);
      expect(sent[0]).toMatchObject({ to: FORM.email });
      expect(sent[0]?.text).toContain("https://lab.example/signup/finish#");
      expect(await dataSource.query(`SELECT 1 FROM "tenants"`)).toHaveLength(0);
      expect(await dataSource.query(`SELECT 1 FROM "users"`)).toHaveLength(0);
      const kept = JSON.stringify(await dataSource.query(`SELECT * FROM "lab_signups"`));
      expect(kept).not.toContain(linkIn());
    });

    it("waits for approval, then opens with everything the owner needs", async () => {
      expect(await signUp()).toEqual({ email: FORM.email, waitingForApproval: true });
      const token = await tokenOf(FORM.email, "asha's password");
      expect(await me(token)).toMatchObject({
        activeTenant: null,
        closedLaboratories: [{ name: FORM.labName, status: "PENDING" }],
      });
      await http().get("/api/v1/patients").set("Authorization", `Bearer ${token}`).expect(403);
      expect(sent.some((mail) => mail.to.includes(OPERATOR))).toBe(true);

      const { call } = await asOperator();
      const [waiting] = dataOf<LaboratoryRow[]>(
        await call("get", "laboratories?status=PENDING").expect(200),
      );
      expect(waiting).toMatchObject({
        name: FORM.labName,
        ownerEmail: FORM.email,
        trialEndsAt: null,
      });
      const approved = dataOf<LaboratoryRow>(
        await call("post", `laboratories/${waiting?.id ?? ""}/approve`).expect(200),
      );
      const days = (new Date(approved.trialEndsAt ?? 0).getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(13.9);
      expect(sent.at(-1)).toMatchObject({ to: FORM.email });

      const now = await me(await tokenOf(FORM.email, "asha's password"));
      expect(now.activeTenant?.permissions).toContain("user:manage");
      expect(now.activeTenant?.branches).toHaveLength(1);
      await call("post", `laboratories/${waiting?.id ?? ""}/approve`).expect(409);
    });

    it("opens at once, and starts the trial, when approval is switched off", async () => {
      const platform = Reflect.get(app.get(SignupsService), "platform") as {
        signupNeedsApproval: boolean;
      };
      platform.signupNeedsApproval = false;
      try {
        expect(await signUp()).toEqual({ email: FORM.email, waitingForApproval: false });
      } finally {
        platform.signupNeedsApproval = true;
      }
      const now = await me(await tokenOf(FORM.email, "asha's password"));
      expect(now.activeTenant?.branches).toHaveLength(1);
      expect(now.closedLaboratories).toEqual([]);
      const [lab] = await dataSource.query<{ days: number }[]>(
        `SELECT round(extract(epoch FROM "trial_ends_at" - now()) / 86400)::int AS "days"
           FROM "tenants" WHERE "status" = 'ACTIVE'`,
      );
      expect(lab?.days).toBe(14);
      expect(sent.some((mail) => mail.to.includes(OPERATOR))).toBe(false);
    });

    it("lets somebody already signed in through once approved, without signing in again", async () => {
      await signUp();
      const response = await signIn(FORM.email, "asha's password").expect(200);
      const cookie = String(response.get("Set-Cookie")?.[0]?.split(";")[0]);
      await dataSource.query(`UPDATE "tenants" SET "status" = 'ACTIVE'`);
      const renewed = dataOf<TokenResponse>(
        await http().post("/api/v1/auth/refresh").set("Cookie", cookie).expect(200),
      );
      expect((await me(renewed.accessToken)).activeTenant).not.toBeNull();
    });

    it("starts with its own copy of the master list, and neither sees the other's changes", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const from = alpha.tenant.id;
      const add = async (sql: string, ...values: unknown[]): Promise<string> =>
        (await dataSource.query<{ id: string }[]>(`${sql} RETURNING "id"`, [from, ...values]))[0]
          ?.id ?? "";
      const blood = await add(
        `INSERT INTO "sample_types" ("tenant_id", "name", "code") VALUES ($1, 'Blood', 'BLD')`,
      );
      const tube = await add(
        `INSERT INTO "containers" ("tenant_id", "name", "code") VALUES ($1, 'EDTA', 'EDTA')`,
      );
      const cbc = await add(
        `INSERT INTO "tests" ("tenant_id", "name", "code", "method", "price", "turnaround_time",
                              "department_id", "sample_type_id", "container_id")
         VALUES ($1, 'Blood count', 'CBC', 'Counter', 250.50, 4, $2, $3, $4)`,
        alpha.department.id,
        blood,
        tube,
      );
      const old = await add(
        `INSERT INTO "tests" ("tenant_id", "name", "code", "status") VALUES ($1, 'Old', 'OLD', 'INACTIVE')`,
      );
      const hb = await add(
        `INSERT INTO "test_parameters" ("tenant_id", "test_id", "name", "code", "unit", "display_order")
         VALUES ($1, $2, 'Haemoglobin', 'HB', 'g/dL', 3)`,
        cbc,
      );
      await add(
        `INSERT INTO "test_parameter_options" ("tenant_id", "test_parameter_id", "value", "label")
         VALUES ($1, $2, 'LOW', 'Low')`,
        hb,
      );
      await add(
        `INSERT INTO "reference_ranges" ("tenant_id", "test_parameter_id", "gender", "age_min",
                                         "low_value", "high_value", "effective_from")
         VALUES ($1, $2, 'MALE', 18, 13, 17, now() - interval '1 day')`,
        hb,
      );
      const replaced = await add(
        `INSERT INTO "reference_ranges" ("tenant_id", "test_parameter_id", "gender", "low_value",
                                         "high_value", "effective_from", "effective_to")
         VALUES ($1, $2, 'MALE', 12, 16, now() - interval '9 days', now() - interval '1 day')`,
        hb,
      );
      await add(
        `INSERT INTO "test_templates" ("tenant_id", "test_id", "title", "body") VALUES ($1, $2, 'Note', 'Words')`,
        cbc,
      );
      await add(
        `INSERT INTO "narrative_templates" ("tenant_id", "name", "code", "sample_type_id", "microscopy")
         VALUES ($1, 'Smear', 'SMEAR', $2, 'Cells')`,
        blood,
      );
      await add(
        `INSERT INTO "organisms" ("tenant_id", "name", "code") VALUES ($1, 'E. coli', 'ECO')`,
      );
      await add(
        `INSERT INTO "antibiotics" ("tenant_id", "name", "code") VALUES ($1, 'Amikacin', 'AK')`,
      );
      const pack = await add(
        `INSERT INTO "packages" ("tenant_id", "name", "code", "price") VALUES ($1, 'Basic', 'BASIC', 400)`,
      );
      await add(
        `INSERT INTO "package_tests" ("tenant_id", "package_id", "test_id") VALUES ($1, $2, $3)`,
        pack,
        cbc,
      );
      // Not copied: a range that was replaced, what is retired, and a package
      // that would be short of a test.
      const left = [replaced, old];
      const short = await add(
        `INSERT INTO "packages" ("tenant_id", "name", "code", "price") VALUES ($1, 'Big', 'BIG', 900)`,
      );
      left.push(short);
      for (const test of [cbc, old]) {
        left.push(
          await add(
            `INSERT INTO "package_tests" ("tenant_id", "package_id", "test_id") VALUES ($1, $2, $3)`,
            short,
            test,
          ),
        );
      }

      // The master list begins as a copy of theirs.
      const { call } = await asOperator();
      expect(dataOf(await call("get", "master-data/sources").expect(200))).toEqual([
        { id: from, code: alpha.tenant.code, name: alpha.tenant.name, tests: 1 },
      ]);
      expect(
        dataOf(await call("post", "master-data/start", { tenantId: from }).expect(200)),
      ).toEqual({ tests: 1 });

      const platform = Reflect.get(app.get(SignupsService), "platform") as {
        signupNeedsApproval: boolean;
      };
      platform.signupNeedsApproval = false;
      try {
        await signUp();
      } finally {
        platform.signupNeedsApproval = true;
      }
      const token = await tokenOf(FORM.email, "asha's password");
      const to = (await me(token)).activeTenant?.tenantId ?? "";

      // Whole rows, so a column added later and not copied fails here.
      const TABLES = [
        "departments",
        "sample_types",
        "containers",
        "organisms",
        "antibiotics",
        "narrative_templates",
        "tests",
        "test_parameters",
        "test_parameter_options",
        "reference_ranges",
        "test_templates",
        "packages",
        "package_tests",
      ];
      const OWN = "id tenant_id created_at updated_at department_id sample_type_id container_id";
      const LINKS = "test_id package_id test_parameter_id";
      const rowsOf = async (table: string, tenantId: string): Promise<string[]> =>
        (
          await dataSource.query<{ row: string }[]>(
            `SELECT (to_jsonb(x) - $2::text[])::text AS "row" FROM "${table}" x
              WHERE "tenant_id" = $1 AND "id" <> ALL($3) ORDER BY 1`,
            [tenantId, `${OWN} ${LINKS}`.split(" "), left],
          )
        ).map(({ row }) => row);
      for (const table of TABLES) {
        const original = await rowsOf(table, from);
        expect(original.length, table).toBeGreaterThan(0);
        expect(await rowsOf(table, to), table).toEqual(original);
      }

      // Every link leads to the new laboratory's own record.
      const [joined] = await dataSource.query<Record<string, string>[]>(
        `SELECT t."id" AS "test", d."code" AS "department", s."code" AS "sample", c."code" AS "container",
                p."code" AS "parameter", r."high_value"::text AS "high", o."value" AS "option",
                w."title" AS "template", k."code" AS "package", n."code" AS "narrative"
           FROM "tests" t
           JOIN "departments" d ON d."id" = t."department_id" AND d."tenant_id" = $1
           JOIN "sample_types" s ON s."id" = t."sample_type_id" AND s."tenant_id" = $1
           JOIN "containers" c ON c."id" = t."container_id" AND c."tenant_id" = $1
           JOIN "test_parameters" p ON p."test_id" = t."id"
           JOIN "reference_ranges" r ON r."test_parameter_id" = p."id"
           JOIN "test_parameter_options" o ON o."test_parameter_id" = p."id"
           JOIN "test_templates" w ON w."test_id" = t."id"
           JOIN "package_tests" l ON l."test_id" = t."id"
           JOIN "packages" k ON k."id" = l."package_id" AND k."tenant_id" = $1
           JOIN "narrative_templates" n ON n."sample_type_id" = s."id"
          WHERE t."tenant_id" = $1`,
        [to],
      );
      expect(joined).toMatchObject({
        department: "BIO",
        sample: "BLD",
        container: "EDTA",
        parameter: "HB",
        option: "LOW",
        template: "Note",
        package: "BASIC",
        narrative: "SMEAR",
      });

      // Each changes its own, through the ordinary screens' own route.
      const patch = async (as: string, id: string, price: string) =>
        http().patch(`/api/v1/tests/${id}`).set("Authorization", `Bearer ${as}`).send({ price });
      const theirs = await tokenOf(alpha.user.email, alpha.password);
      const copy = joined?.test ?? "";
      expect((await patch(token, copy, "999.00")).status).toBe(200);
      expect((await patch(theirs, cbc, "111.00")).status).toBe(200);
      expect((await patch(token, cbc, "1.00")).status).toBe(404);
      expect(
        await dataSource.query(
          `SELECT "tenant_id", "price" FROM "tests" WHERE "code" = 'CBC' ORDER BY "price"`,
        ),
      ).toEqual([
        { tenant_id: from, price: "111.00" },
        { tenant_id: expect.any(String) as string, price: "250.50" },
        { tenant_id: to, price: "999.00" },
      ]);
    });

    it("gives the master list to one opened without it, once", async () => {
      await signUp();
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const [made] = await dataSource.query<{ id: string }[]>(
        `SELECT "id" FROM "tenants" WHERE "id" <> $1`,
        [alpha.tenant.id],
      );
      const { call } = await asOperator();
      const lab = `laboratories/${made?.id ?? ""}`;
      const give = (status: number) => call("post", `${lab}/starter-tests`).expect(status);

      const start = (tenantId: string) => call("post", "master-data/start", { tenantId });

      // Nothing to give, then nothing to begin it from.
      expect(errorOf(await give(409)).message).toContain("no tests to give");
      await start(alpha.tenant.id).expect(409);
      await start(randomUUID()).expect(404);
      await start("mine").expect(400);

      await dataSource.query(
        `INSERT INTO "tests" ("tenant_id", "name", "code", "department_id") VALUES ($1, 'Urea', 'UREA', $2)`,
        [alpha.tenant.id, alpha.department.id],
      );
      await start(alpha.tenant.id).expect(200);
      expect(errorOf(await start(alpha.tenant.id).expect(409)).message).toContain("already");
      // It has made a department of that code itself. The test goes under it.
      await dataSource.query(
        `INSERT INTO "departments" ("tenant_id", "name", "code") VALUES ($1, 'My chemistry', 'BIO')`,
        [made?.id],
      );
      expect(dataOf(await call("get", lab).expect(200))).toMatchObject({ tests: 0 });
      expect(dataOf(await give(200))).toEqual({ tests: 1 });
      expect(dataOf(await call("get", lab).expect(200))).toMatchObject({ tests: 1 });
      expect(
        await dataSource.query(
          `SELECT t."code", d."name" FROM "tests" t JOIN "departments" d ON d."id" = t."department_id"
            WHERE t."tenant_id" = $1`,
          [made?.id],
        ),
      ).toEqual([{ code: "UREA", name: "My chemistry" }]);

      // It has its own now, and nothing is written over.
      expect(errorOf(await give(409)).message).toContain("already has tests");
      const log = dataOf<{ action: string }[]>(await call("get", "log").expect(200));
      expect(log.map(({ action }) => action)).toEqual(
        expect.arrayContaining(["master.started", "starter-tests.given"]),
      );
    });

    it("uses a link once, even when it is opened twice together", async () => {
      await post("signup", FORM).expect(200);
      const body = { token: linkIn(), password: "asha's password" };
      const answers = await Promise.all([
        post("signup/complete", body),
        post("signup/complete", body),
      ]);
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
      expect(await dataSource.query(`SELECT 1 FROM "tenants"`)).toHaveLength(1);
      await post("signup/check", { token: body.token }).expect(400);
    });

    it("needs a password, and a refusal does not spend the link", async () => {
      await post("signup", FORM).expect(200);
      const token = linkIn();
      await post("signup/complete", { token }).expect(400);
      await post("signup/complete", { token, password: "short" }).expect(400);
      await post("signup/complete", { token, password: "long enough" }).expect(200);
    });

    it("keeps an existing person's password, and tells the form nothing about them", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const known = await post("signup", { ...FORM, email: alpha.user.email }).expect(200);
      const token = linkIn();
      const unknown = await post("signup", FORM).expect(200);
      expect(dataOf(known)).toEqual(dataOf(unknown));

      expect(dataOf(await post("signup/check", { token }).expect(200))).toMatchObject({
        hasAccount: true,
      });
      await post("signup/complete", { token, password: "somebody else's" }).expect(200);
      await signIn(alpha.user.email, "somebody else's").expect(401);
      await signIn(alpha.user.email, alpha.password).expect(200);
    });

    it("refuses an old link and too many requests", async () => {
      await post("signup", FORM).expect(200);
      await dataSource.query(`UPDATE "lab_signups" SET "expires_at" = now() - interval '1 minute'`);
      await post("signup/complete", { token: linkIn(), password: "long enough" }).expect(400);
      await post("signup", FORM).expect(200);
      await post("signup", FORM).expect(200);
      await post("signup", FORM).expect(429);
    });

    it("says so when the email cannot be sent, and keeps nothing", async () => {
      mailWorks = false;
      await post("signup", FORM).expect(503);
      expect(await dataSource.query(`SELECT 1 FROM "lab_signups"`)).toHaveLength(0);
    });
  });

  describe("the admin site", () => {
    it("creates a laboratory that needs no approval, once its owner opens the email", async () => {
      const { call } = await asOperator();
      const invitation = dataOf<Invitation>(await call("post", "invitations", FORM).expect(201));
      expect(JSON.stringify(invitation)).not.toContain(linkIn());
      const first = linkIn();
      await call("post", `invitations/${invitation.id}/send-again`).expect(200);
      await post("signup/check", { token: first }).expect(400);

      const done = dataOf(
        await post("signup/complete", { token: linkIn(), password: "asha's password" }).expect(200),
      );
      expect(done).toMatchObject({ waitingForApproval: false });
      const session = await me(await tokenOf(FORM.email, "asha's password"));
      expect(session.activeTenant).not.toBeNull();
      expect(dataOf(await call("get", "invitations").expect(200))).toEqual([]);
      await call("delete", `invitations/${invitation.id}`).expect(404);
    });

    it("cancels an invitation", async () => {
      const { call } = await asOperator();
      const { id } = dataOf<Invitation>(await call("post", "invitations", FORM).expect(201));
      await call("delete", `invitations/${id}`).expect(200);
      await post("signup/complete", { token: linkIn(), password: "long enough" }).expect(400);
    });

    it("shuts a laboratory at once, leaves its neighbour alone, and opens it again", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const [a, b] = [
        await tokenOf(alpha.user.email, alpha.password),
        await tokenOf(beta.user.email, beta.password),
      ];
      const patients = (token: string) =>
        http().get("/api/v1/patients").set("Authorization", `Bearer ${token}`);
      const { call } = await asOperator();

      await call("post", `laboratories/${alpha.tenant.id}/suspend`, {}).expect(400);
      await call("post", `laboratories/${alpha.tenant.id}/suspend`, { reason: "Asked to" }).expect(
        200,
      );
      await patients(a).expect(403);
      await patients(b).expect(200);

      const reopened = dataOf<LaboratoryRow>(
        await call("post", `laboratories/${alpha.tenant.id}/reopen`).expect(200),
      );
      // It was never on a trial, and being suspended does not start one.
      expect(reopened.trialEndsAt).toBeNull();
      await patients(a).expect(200);
    });

    it("lists counts and never a record", async () => {
      await seedTenant(dataSource, passwords, "ALPHA");
      await seedTenant(dataSource, passwords, "BETA");
      const { call } = await asOperator();
      const rows = dataOf<LaboratoryRow[]>(await call("get", "laboratories").expect(200));
      expect(rows).toHaveLength(2);
      expect(Object.keys(rows[0] ?? {}).sort()).toEqual(
        [
          "branches",
          "casesThisMonth",
          "code",
          "coveredUntil",
          "createdAt",
          "id",
          "members",
          "name",
          "ownerEmail",
          "ownerName",
          "ownerPhone",
          "plan",
          "reportsIncluded",
          "stage",
          "status",
          "trialEndsAt",
        ].sort(),
      );
      const found = dataOf<LaboratoryRow[]>(
        await call("get", `laboratories?search=${rows[0]?.code ?? ""}`).expect(200),
      );
      expect(found.map((row) => row.id)).toEqual([rows[0]?.id]);
      expect(dataOf(await call("get", "laboratories?search=%25").expect(200))).toEqual([]);
    });

    it("keeps a log nobody can edit", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const { call } = await asOperator();
      await call("post", `laboratories/${alpha.tenant.id}/suspend`, { reason: "Unpaid" }).expect(
        200,
      );
      const [entry] = dataOf<{ action: string; detail: string; actorName: string }[]>(
        await call("get", "log").expect(200),
      );
      expect(entry).toMatchObject({
        action: "laboratory.suspended",
        detail: "Unpaid",
        actorName: "Priya",
      });
      await expect(dataSource.query(`DELETE FROM "platform_audit_logs"`)).rejects.toThrow(
        /append-only/,
      );
    });
  });

  describe("what broke", () => {
    it("is found by Lab ID, marked as fixed, and comes back if it breaks again", async () => {
      const alpha = await seedTenant(dataSource, passwords, "ALPHA");
      const errors = app.get(ErrorListService);
      const breaks = (labId: string | null) =>
        errors.record({ where: "GET /api/v1/patients", error: new TypeError("no"), labId });
      const { call } = await asOperator();
      const list = async (query = "") =>
        dataOf<ServerError[]>(await call("get", `errors${query}`).expect(200));

      breaks(alpha.tenant.code);
      breaks(null);
      await expect.poll(async () => (await list()).length).toBe(2);
      const [found] = await list(`?search=${alpha.tenant.code}`);
      expect(found).toMatchObject({ labId: alpha.tenant.code, labName: alpha.tenant.name });

      await call("post", `errors/${found?.id ?? ""}/resolve`).expect(200);
      await call("post", `errors/${found?.id ?? ""}/resolve`).expect(404);
      expect(await list()).toHaveLength(1);
      expect(await list("?state=resolved")).toHaveLength(1);
      breaks(alpha.tenant.code);
      await expect.poll(async () => (await list()).length).toBe(2);

      const log = dataOf<{ action: string }[]>(
        await call("get", `log?search=${alpha.tenant.code}`).expect(200),
      );
      expect(log.map((entry) => entry.action)).toEqual(["error.resolved"]);
    });
  });

  describe("reports, one laboratory at a time", () => {
    let alpha: TenantFixture;
    let beta: TenantFixture;

    beforeEach(async () => {
      alpha = await seedTenant(dataSource, passwords, "ALPHA");
      beta = await seedTenant(dataSource, passwords, "BETA");
    });

    it("refuses one laboratory and not the other, from the next request", async () => {
      const generate = async (fixture: TenantFixture, token: string) => {
        const response = await http()
          .post(`/api/v1/orders/${fixture.branch.id}/report`)
          .set("Authorization", `Bearer ${token}`)
          .send({});
        return { status: response.status, code: errorOf(response).code };
      };
      const [a, b] = [
        await tokenOf(alpha.user.email, alpha.password),
        await tokenOf(beta.user.email, beta.password),
      ];
      const { call } = await asOperator();
      await call("put", `laboratories/${alpha.tenant.id}/reports`, { included: false }).expect(200);

      expect(await generate(alpha, a)).toEqual({ status: 402, code: "FEATURE_NOT_ENABLED" });
      // Past the gate, and there is no such order.
      expect((await generate(beta, b)).status).toBe(404);

      const reports = async (token: string) =>
        dataOf<{ features: { enabled: boolean; reason: string | null }[] }>(
          await http().get("/api/v1/capabilities").set("Authorization", `Bearer ${token}`),
        ).features[0];
      expect((await reports(a))?.reason).toContain("plan");
      expect((await reports(b))?.enabled).toBe(true);

      await call("put", `laboratories/${alpha.tenant.id}/reports`, { included: true }).expect(200);
      expect((await generate(alpha, a)).status).toBe(404);
    });
  });
});
