import "./platform-environment.js";
import "./environment.js";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";

import { PasswordService } from "../src/auth/password.service.js";
import { configureApp } from "../src/bootstrap.js";
import type { ServerError } from "../src/platform/errors.service.js";
import type { LaboratoryTicket } from "../src/platform/tickets.service.js";
import { createTestingApp, dataOf, seedColleague, truncateAll } from "./fixtures.js";
import type { TenantFixture } from "./fixtures.js";
import { Platform } from "./platform-fixtures.js";

const CRASH = {
  page: "/patients/0b9d3a52-6f0c-4a51-9a5e-0d6f1c1f7a11",
  kind: "TypeError",
  place: "chunks/0d3a.js:2:31415",
};
const TICKET = { subject: "Something broke", message: "I opened a patient.", phone: "9876543210" };

describe("a screen that stops working", () => {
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

  type As = Awaited<ReturnType<Platform["owner"]>>;
  /** Waits for the row: nothing that is answered waits for it to be written. */
  const crash = async (as: As, body: object = CRASH) => {
    const { reference } = dataOf<{ reference: string }>(
      await as("post", "account/crashes", body).expect(201),
    );
    await expect
      .poll(() =>
        dataSource.query(`SELECT 1 FROM "server_errors" WHERE "last_request_id" = $1`, [reference]),
      )
      .toHaveLength(1);
    return reference;
  };
  const errors = async (as: As, query = "") =>
    dataOf<ServerError[]>(await as("get", `errors?${query}`).expect(200));

  it("is listed once for each laboratory, without saying whose record was open", async () => {
    const { user, password } = await seedColleague(
      dataSource,
      app.get(PasswordService),
      alpha,
      "ZARA",
      [],
    );
    const zara = await platform.member(user.email, password);
    await crash(zara);
    const again = await crash(zara, {
      ...CRASH,
      page: "/patients/5f3f0a55-2c0e-4a86-8c39-0f2f4f1f7a22",
    });
    await crash(await platform.owner(beta));

    const found = await errors(await platform.operator("OWNER"));
    expect(found.map(({ labId, times }) => [labId, times])).toEqual([
      [beta.tenant.code, 1],
      [alpha.tenant.code, 2],
    ]);
    expect(found[1]).toMatchObject({
      happenedIn: "Screen /patients/[id]",
      kind: "TypeError",
      place: CRASH.place,
      lastRequestId: again,
    });
    // Nobody did it, so it is not in the laboratory's own activity.
    expect(await dataSource.query(`SELECT 1 FROM "audit_logs" WHERE "entity" = 'crashes'`)).toEqual(
      [],
    );
  });

  it("takes nothing that words would fit in, and nothing from a stranger", async () => {
    const owner = await platform.owner(alpha);
    for (const wrong of [
      { page: "/patients?search=Asha" },
      { page: "Asha Rao" },
      { kind: "Asha Rao" },
      { place: "Asha Rao" },
      { place: "Asha" },
      { message: "Asha Rao has no age" },
    ]) {
      await owner("post", "account/crashes", { ...CRASH, ...wrong }).expect(400);
    }
    await owner("post", "account/crashes", { ...CRASH, place: "" }).expect(201);
    await platform.http().post("/api/v1/account/crashes").send(CRASH).expect(401);
  });

  it("is found from the ticket about it, even after it has happened again", async () => {
    const owner = await platform.owner(alpha);
    const reference = await crash(owner);
    await owner("post", "account/tickets", { ...TICKET, reference }).expect(201);
    await crash(owner);

    const operator = await platform.operator("OWNER");
    const tickets = async () =>
      dataOf<LaboratoryTicket[]>(await operator("get", "tickets").expect(200));
    expect((await tickets())[0]).toMatchObject({ reference, error: "open" });
    const [found] = await errors(operator, `search=${reference}`);
    expect(found).toMatchObject({ happenedIn: "Screen /patients/[id]", times: 2 });

    await operator("post", `errors/${found?.id ?? ""}/resolve`).expect(200);
    expect((await tickets())[0]).toMatchObject({ reference, error: "resolved" });
    expect(await errors(operator, `state=resolved&search=${reference}`)).toHaveLength(1);

    // Errors are forgotten in time. The ticket is not.
    await dataSource.query(`DELETE FROM "server_errors"`);
    expect((await tickets())[0]).toMatchObject({ reference, error: null });
  });

  it("is not another laboratory's to point at", async () => {
    const reference = await crash(await platform.owner(alpha));
    const other = await platform.owner(beta);
    await other("post", "account/tickets", { ...TICKET, reference }).expect(201);
    await other("post", "account/tickets", TICKET).expect(201);
    await other("post", "account/tickets", { ...TICKET, reference: "Asha Rao" }).expect(400);

    const operator = await platform.operator("OWNER");
    const found = dataOf<LaboratoryTicket[]>(await operator("get", "tickets").expect(200));
    expect(found.map((ticket) => [ticket.reference, ticket.error])).toEqual([
      [null, null],
      [reference, null],
    ]);
  });
});
