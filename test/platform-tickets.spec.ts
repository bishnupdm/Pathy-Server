import "./platform-environment.js";
import "./environment.js";

import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";

import { PasswordService } from "../src/auth/password.service.js";
import { configureApp } from "../src/bootstrap.js";
import type { LaboratoryTicket, Ticket } from "../src/platform/tickets.service.js";
import { createTestingApp, dataOf, errorOf, seedColleague, truncateAll } from "./fixtures.js";
import type { TenantFixture } from "./fixtures.js";
import { Platform } from "./platform-fixtures.js";

const PROBLEM = {
  subject: "Bill does not print",
  message: "I press Print.\n\nNothing happens.",
  phone: "+91 98765 43210",
};

describe("support tickets", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let platform: Platform;
  let alpha: TenantFixture;
  let beta: TenantFixture;

  beforeAll(async () => {
    const moduleRef = await createTestingApp();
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
    await platform.reset();
    alpha = await platform.laboratory("ALPHA");
    beta = await platform.laboratory("BETA");
  });

  /** Somebody with no permission at all: asking for help needs none. */
  const colleague = async (name: string) => {
    const { user, password } = await seedColleague(
      dataSource,
      app.get(PasswordService),
      alpha,
      name,
      [],
    );
    return platform.member(user.email, password);
  };
  const subjects = (response: { body: unknown }) =>
    dataOf<Ticket[]>(response).map((ticket) => ticket.subject);

  it("is raised by anybody, and read by them and the account owner", async () => {
    const zara = await colleague("ZARA");
    const ravi = await colleague("RAVI");
    const owner = await platform.owner(alpha);
    const made = dataOf<Ticket>(await zara("post", "account/tickets", PROBLEM).expect(201));
    expect(made).toMatchObject({
      ...PROBLEM,
      raisedBy: "ZARA User",
      resolvedAt: null,
      answer: "",
    });
    expect(made.number).toBeGreaterThan(1000);
    await ravi("post", "account/tickets", { ...PROBLEM, subject: "Slow today" }).expect(201);

    expect(subjects(await zara("get", "account/tickets").expect(200))).toEqual([PROBLEM.subject]);
    expect(subjects(await ravi("get", "account/tickets").expect(200))).toEqual(["Slow today"]);
    expect(subjects(await owner("get", "account/tickets").expect(200))).toEqual([
      "Slow today",
      PROBLEM.subject,
    ]);
    const theirs = await (await platform.owner(beta))("get", "account/tickets").expect(200);
    expect(theirs.body).toMatchObject({ data: [], meta: { total: 0 } });
    await platform.http().post("/api/v1/account/tickets").send(PROBLEM).expect(401);

    expect(
      await dataSource.query(
        `SELECT "entity", "action", "entity_label" AS "label" FROM "audit_logs"
          WHERE "entity_id" = $1`,
        [made.id],
      ),
    ).toEqual([
      {
        entity: "tickets",
        action: "create",
        label: `#${String(made.number)} ${PROBLEM.subject}`,
      },
    ]);
  });

  it("is refused without a mobile number, by the form and by the database", async () => {
    const owner = await platform.owner(alpha);
    const { phone, ...without } = PROBLEM;
    const refused = async (body: object) =>
      errorOf(await owner("post", "account/tickets", body).expect(400)).details;
    const words = ["Enter a mobile number we can call, with all 10 digits."];
    expect(await refused(without)).toEqual(words);
    for (const wrong of [
      "",
      "   ",
      "12345",
      "((((((((((",
      "98765 4321",
      "call me",
      null,
      9876543210,
    ]) {
      expect(await refused({ ...PROBLEM, phone: wrong })).toEqual(words);
    }
    expect(await refused({ phone, message: "x", subject: " " })).toEqual([
      "Say what the problem is about.",
    ]);
    expect(await refused({ phone, message: " ", subject: "x" })).toEqual(["Say what happened."]);

    const insert = (value: string | null) =>
      dataSource.query(
        `INSERT INTO "support_tickets"
           ("tenant_id", "user_id", "raised_by", "phone", "subject", "message")
         VALUES ($1, $2, 'A', $3, 'S', 'M')`,
        [alpha.tenant.id, alpha.user.id, value],
      );
    await expect(insert(null)).rejects.toThrow("phone");
    await expect(insert("12345")).rejects.toThrow("ck_support_tickets_phone");
    expect(await dataSource.query(`SELECT 1 FROM "support_tickets"`)).toEqual([]);

    for (const right of ["9876543210", "098765-43210", "+91 (98765) 43210"]) {
      await owner("post", "account/tickets", { ...PROBLEM, phone: right }).expect(201);
    }
  });

  it("reaches the admin site with who, where and the number to call", async () => {
    const made = dataOf<Ticket>(
      await (await platform.owner(alpha))("post", "account/tickets", PROBLEM).expect(201),
    );
    await (
      await platform.owner(beta)
    )("post", "account/tickets", {
      subject: "Cannot add a branch",
      message: "It says no.",
      phone: "91234 56789",
    }).expect(201);

    const viewer = await platform.operator("VIEWER");
    const found = async (query: string) =>
      dataOf<LaboratoryTicket[]>(await viewer("get", `tickets?${query}`).expect(200));
    const all = await found("");
    expect(all.map((ticket) => ticket.labName)).toEqual([
      "BETA Laboratories",
      "ALPHA Laboratories",
    ]);
    expect(all[1]).toMatchObject({
      ...PROBLEM,
      number: made.number,
      raisedBy: "ALPHA User",
      labId: alpha.tenant.code,
      tenantId: alpha.tenant.id,
      resolvedBy: null,
    });
    for (const search of [
      "print",
      alpha.tenant.code,
      "ALPHA Lab",
      `%23${String(made.number)}`,
      "9876543210",
      "98765%2043210",
    ]) {
      expect((await found(`search=${search}`)).map((ticket) => ticket.id)).toEqual([made.id]);
    }
    expect(await found("search=%25")).toEqual([]);
    expect(await found("state=resolved")).toEqual([]);
    await viewer("get", "tickets?state=lost").expect(400);
  });

  it("is resolved once, by who may, and the laboratory reads the answer", async () => {
    const owner = await platform.owner(alpha);
    const { id, number } = dataOf<Ticket>(
      await owner("post", "account/tickets", PROBLEM).expect(201),
    );
    const at = `tickets/${id}/resolve`;
    const answer = "Allow pop-ups in Chrome.\nThen print again.";
    for (const role of ["VIEWER", "BILLING"] as const) {
      await (await platform.operator(role))("post", at, { answer }).expect(403);
    }
    // A laboratory's own sign-in opens nothing on the admin side.
    await owner("get", "platform/tickets").expect(401);

    const support = await platform.operator("SUPPORT");
    await support("post", `tickets/${randomUUID()}/resolve`).expect(404);
    await support("post", at, { answer }).expect(200);
    await support("post", at, { answer: "Something else" }).expect(409);

    const [mine] = dataOf<Ticket[]>(await owner("get", "account/tickets").expect(200));
    expect(mine).toMatchObject({ id, answer });
    expect(mine?.resolvedAt).not.toBeNull();
    expect(mine).not.toHaveProperty("resolvedBy");

    expect(dataOf<LaboratoryTicket[]>(await support("get", "tickets").expect(200))).toEqual([]);
    expect(
      dataOf<LaboratoryTicket[]>(await support("get", "tickets?state=resolved").expect(200)),
    ).toEqual([expect.objectContaining({ id, answer, resolvedBy: "Pat SUPPORT" })]);
    const log = dataOf<{ action: string; subject: string; detail: string }[]>(
      await support("get", `log?search=${alpha.tenant.code}`).expect(200),
    );
    expect(log).toEqual([
      expect.objectContaining({
        action: "ticket.resolved",
        subject: "ALPHA Laboratories",
        detail: `Ticket #${String(number)}`,
      }),
    ]);
  });
});
