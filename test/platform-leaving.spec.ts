import "./platform-environment.js";
import { STORAGE_ROOT } from "./environment.js";

import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test as NestTest } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { AppModule } from "../src/app.module.js";
import { PasswordService } from "../src/auth/password.service.js";
import { configureApp } from "../src/bootstrap.js";
import { MailService } from "../src/common/mail/mail.service.js";
import { FilesService } from "../src/files/files.service.js";
import { LocalDiskStorage } from "../src/files/storage/local-disk.storage.js";
import { PDF_RENDERER } from "../src/pdf/pdf-renderer.js";
import type { Closure } from "../src/platform/leaving/closing.service.js";
import type { FileMonth } from "../src/platform/leaving/exports.service.js";
import type { Notice } from "../src/platform/notices.service.js";
import { PlatformWorkerService } from "../src/platform/platform-worker.service.js";
import { systemContext } from "../src/tenant/types/tenant-context.js";
import { dataOf, errorOf, seedColleague, truncateAll } from "./fixtures.js";
import type { TenantFixture } from "./fixtures.js";
import { Platform } from "./platform-fixtures.js";

/** Everything that would break a careless spreadsheet, or a careless query. */
const NAME = 'Asha "Ash", मीरा';
const ADDRESS = "2 Side Road\nPune, 411001";

describe("a laboratory leaving", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let platform: Platform;
  let alpha: TenantFixture;
  let beta: TenantFixture;
  const sent: { to: string; subject: string; text: string }[] = [];

  beforeAll(async () => {
    const moduleRef = await NestTest.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({
        available: () => true,
        send: (message: (typeof sent)[number]) => Promise.resolve(void sent.push(message)),
      })
      .overrideProvider(PDF_RENDERER)
      .useValue({ render: (html: string) => Promise.resolve(Buffer.from(html)) })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.init();
    dataSource = moduleRef.get(DataSource);
    platform = new Platform(app, dataSource);
  });
  afterAll(async () => {
    await app.close();
    await rm(STORAGE_ROOT, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await truncateAll(dataSource);
    sent.length = 0;
    await platform.reset();
    alpha = await platform.laboratory("ALPHA");
    beta = await platform.laboratory("BETA");
  });

  // ----------------------------------------------------------------- helpers

  const run = () => app.get(PlatformWorkerService).runAll();
  const table = async <T extends object>(sql: string, values: unknown[] = []) =>
    dataSource.query<T[]>(sql, values);

  /** Two cases for one patient, drawn twice, reported, billed and paid. */
  const work = async (lab: TenantFixture, patient: string): Promise<void> => {
    const call = await platform.owner(lab);
    const made = async <T>(path: string, body: object, status = 201) =>
      dataOf<T>(await call("post", path, body).expect(status));
    type Row = { id: string };
    const serum = await made<Row>("sample-types", { name: "Serum", code: "SER" });
    const test = await made<Row>("tests", {
      name: "Glucose",
      code: "GLU",
      departmentId: lab.department.id,
      sampleTypeId: serum.id,
      price: "120.50",
    });
    const measured = await made<Row>(`tests/${test.id}/parameters`, {
      name: "Glucose",
      code: "GLU",
      dataType: "NUMERIC",
      unit: "mg/dL",
    });
    const person = await made<Row>("patients", {
      firstName: patient,
      gender: "FEMALE",
      dateOfBirth: "1980-05-04",
      address: ADDRESS,
    });
    const doctor = await made<Row>("doctors", { name: '=HYPERLINK("x")' });
    await table(
      `INSERT INTO "support_tickets"
         ("tenant_id", "user_id", "raised_by", "phone", "subject", "message")
       VALUES ($1, $2, 'A', '9876543210', 'Help', 'Slow.')`,
      [lab.tenant.id, lab.user.id],
    );
    for (const again of [false, true]) {
      const visit = await made<Row>("visits", { patientId: person.id, doctorId: doctor.id });
      const order = await made<Row & { items: Row[] }>("orders", {
        visitId: visit.id,
        items: [{ testId: test.id }],
      });
      const samples = async () =>
        dataOf<(Row & { status: string })[]>(
          await call("get", `orders/${order.id}/samples`).expect(200),
        ).filter((sample) => sample.status !== "REJECTED");
      const step = async (name: string, body: object = {}) =>
        made(`samples/${(await samples())[0]?.id ?? ""}/${name}`, body, 200);
      await step("collect");
      await step("receive");
      if (again) {
        await step("reject", { reason: "Clotted", recollect: true });
        await step("collect");
        await step("receive");
      }
      const line = `order-items/${order.items[0]?.id ?? ""}/results`;
      await made(
        `${line}/submit`,
        { values: [{ testParameterId: measured.id, value: "98.40" }] },
        200,
      );
      // The person who entered it may not sign it, so the database does.
      await table(
        `UPDATE "results" SET "status" = 'VERIFIED', "verified_by" = "entered_by",
                "verified_at" = now() WHERE "order_item_id" = $1`,
        [order.items[0]?.id],
      );
      const { report } = await made<{ report: Row }>(`orders/${order.id}/report`, {}, 200);
      await made(`reports/${report.id}/release`, {}, 200);
      const bill = await made<Row>("invoices", { orderId: order.id });
      await made("payments", { invoiceId: bill.id, amount: "20.50", method: "CASH" });
    }
  };

  const binary = (response: IncomingMessage, done: (error: null, body: Buffer) => void) => {
    const parts: Buffer[] = [];
    response.on("data", (part: Buffer) => parts.push(part));
    response.on("end", () => {
      done(null, Buffer.concat(parts));
    });
  };
  const download = async (month: string | null, lab = alpha) => {
    const { ticket } = dataOf<{ ticket: string }>(
      await (
        await platform.owner(lab)
      )("post", "account/data/export", {
        password: lab.password,
        month,
      }).expect(200),
    );
    const response = await platform
      .http()
      .get(`/api/v1/exports/${ticket}`)
      .buffer()
      .parse(binary as never)
      .expect(200);
    return { ticket, response, files: unzip(response.body as Buffer) };
  };

  // ------------------------------------------------------------------- export

  describe("taking its data", () => {
    it("gives every record it has, exactly, and nobody else's", async () => {
      await work(alpha, NAME);
      await work(beta, "Somebody Else");
      const { ticket, response, files } = await download(null);
      expect(response.headers["content-disposition"]).toMatch(
        /^attachment; filename="ALPHA0000-records-\d{4}-\d\d-\d\d\.zip"$/,
      );
      await platform.http().get(`/api/v1/exports/${ticket}`).expect(404);

      const cases = files.get("Cases.csv") ?? "";
      expect(cases.split("\r\n")).toHaveLength(4);
      expect(cases).toMatch(/^\ufeffCase,Registered,Branch,Patient ID,Patient,/);
      expect(cases).toContain('"Asha ""Ash"", मीरा","FEMALE","1980-05-04"');
      expect(cases).toContain('"Glucose","IN_PROGRESS","120.50","20.50"');
      expect(files.get("Results.csv")).toContain('"Glucose","Glucose","98.4000","mg/dL"');
      expect(files.get("records/patients.csv")).toContain('"2 Side Road\nPune, 411001"');
      // A spreadsheet would run this one, so the file for reading stops it.
      expect(cases).toContain(`"'=HYPERLINK(""x"")"`);
      expect(files.get("records/doctors.csv")).toContain('"=HYPERLINK(""x"")"');
      expect(files.get("records/people.csv")).toContain('"user@alpha.test"');
      expect(files.get("READ ME.txt")).toContain("ALPHA Laboratories");

      const everything = [...files.values()].join("\n");
      for (const theirs of ["Somebody Else", "BETA", beta.tenant.id]) {
        expect(everything).not.toContain(theirs);
      }
      // Every table with something of this laboratory's in it is accounted for.
      const tables = await table<{ name: string }>(
        `SELECT "table_name" AS "name" FROM "information_schema"."columns"
          JOIN "information_schema"."tables" USING ("table_schema", "table_name")
         WHERE "table_schema" = 'public' AND "column_name" = 'tenant_id'
           AND "table_type" = 'BASE TABLE'`,
      );
      expect(tables.length).toBeGreaterThan(60);
      expect(
        tables.map(({ name }) => name).filter((name) => !files.has(`records/${name}.csv`)),
      ).toEqual(
        expect.arrayContaining(["platform_audit_logs", "platform_emails", "number_counters"]),
      );
      const headings = [...files].flatMap(([name, text]) =>
        name.startsWith("records/") ? [text.split("\r\n")[0] ?? ""] : [],
      );
      expect(headings.join(",")).not.toMatch(/hash|secret|token|password/);
    });

    it("asks for the password again, and is the owner's alone", async () => {
      const call = await platform.owner(alpha);
      const ask = { password: "not the password", month: null };
      await call("post", "account/data/export", ask).expect(400);
      await call("post", "account/data/export", { ...ask, month: "December" }).expect(400);
      const zara = await seedColleague(dataSource, app.get(PasswordService), alpha, "ZARA");
      const hers = await platform.member(zara.user.email, zara.password);
      await hers("get", "account/data").expect(403);
      await hers("post", "account/data/export", { ...ask, password: zara.password }).expect(403);
      await platform.http().get("/api/v1/exports/something-made-up").expect(404);

      const { ticket } = dataOf<{ ticket: string }>(
        await call("post", "account/data/export", { ...ask, password: alpha.password }).expect(200),
      );
      await table(`UPDATE "data_exports" SET "expires_at" = now()`);
      await platform.http().get(`/api/v1/exports/${ticket}`).expect(404);
      // Told at their own address, in case it was somebody at their screen.
      await run();
      expect(sent.map((email) => [email.to, email.subject])).toEqual([
        ["user@alpha.test", "ALPHA Laboratories: data was downloaded"],
      ]);
      const [kept] = await table<{ changes: unknown }>(
        `SELECT "entity", "action", "changes" FROM "audit_logs" WHERE "action" = 'export'`,
      );
      expect(kept).toMatchObject({ entity: "data" });
      expect(JSON.stringify(kept)).not.toContain(alpha.password);
    });

    it("gives its files a month at a time, and says which are missing", async () => {
      await work(alpha, NAME);
      await work(beta, "Somebody Else");
      const state = dataOf<{ months: FileMonth[] }>(
        await (await platform.owner(alpha))("get", "account/data").expect(200),
      );
      expect(state.months).toEqual([
        {
          month: expect.stringMatching(/^\d{4}-\d\d$/) as string,
          files: 2,
        },
      ]);
      const month = state.months[0]?.month ?? "";
      const all = (await download(month)).files;
      expect([...all.keys()].sort()).toEqual([
        expect.stringMatching(/^reports\/R\d+ version 1\.pdf$/),
        expect.stringMatching(/^reports\/R\d+ version 1\.pdf$/),
      ]);
      expect([...all.values()][0]).toContain("Glucose");

      const context = systemContext(alpha.tenant.id);
      const picture = async (letter: string) =>
        app.get(FilesService).store(context, {
          entityType: "TENANT_LOGO",
          entityId: alpha.tenant.id,
          mimeType: "image/png",
          bytes: Buffer.from(letter),
        });
      const [kept, lost] = [await picture("kept"), await picture("lost")];
      await table(`DELETE FROM "file_contents" WHERE "storage_key" = $1`, [lost.storageKey]);
      const more = (await download(month)).files;
      expect(more.size).toBe(4);
      expect(more.get(`pictures/${kept.id}.png`)).toBe("kept");
      expect(more.get("MISSING.txt")).toContain(`pictures/${lost.id}.png`);
    });
  });

  // ------------------------------------------------------------------ closing

  it("forgets people who asked to join and never opened the link", async () => {
    const asked = (email: string, late: string, invitedBy: string | null = null) =>
      table(
        `INSERT INTO "lab_signups" ("lab_name", "owner_name", "email", "token_hash", "expires_at",
                                    "invited_by")
         VALUES ('New Lab', 'Asha Rao', $1::varchar, md5($1), now() - $2::interval, $3)`,
        [email, late, invitedBy],
      );
    await platform.operator();
    const [operator] = await table<{ id: string }>(`SELECT "id" FROM "platform_operators"`);
    await asked("lastweek@lab.test", "6 days");
    await asked("longago@lab.test", "8 days");
    await asked("invited@lab.test", "8 days", operator?.id ?? null);
    await table(`INSERT INTO "platform_jobs" ("name", "last_ok_at") VALUES ('Gone', '2026-01-01')`);

    await run();
    expect(await table(`SELECT "email" FROM "lab_signups" ORDER BY "email"`)).toEqual([
      { email: "invited@lab.test" },
      { email: "lastweek@lab.test" },
    ]);
    // A job that is no more must not make the health check say "late" for ever.
    expect(await table(`SELECT 1 FROM "platform_jobs" WHERE "name" = 'Gone'`)).toEqual([]);
  });

  describe("closing", () => {
    const close = async (labId = alpha.tenant.code, password = alpha.password) =>
      (await platform.owner(alpha))("post", "account/data/close", {
        labId,
        password,
        reason: "Moving to another system",
      });
    const closure = async () =>
      dataOf<{ closure: Closure | null }>(
        await (await platform.owner(alpha))("get", "account/data").expect(200),
      ).closure;

    it("gives thirty days to think again, and tells everybody", async () => {
      expect((await close("WRONG1234")).status).toBe(409);
      expect((await close(undefined, "wrong")).status).toBe(400);
      expect(await closure()).toBeNull();
      const asked = dataOf<Closure>(await close(alpha.tenant.code.toLowerCase()));
      expect(asked).toMatchObject({ askedBy: "ALPHA User", closedAt: null });
      expect((new Date(asked.closesAt).getTime() - Date.now()) / 86_400_000).toBeCloseTo(30, 1);
      expect((await close()).status).toBe(409);

      const call = await platform.owner(alpha);
      const notices = dataOf<Notice[]>(await call("get", "account/notices").expect(200));
      expect(notices[0]).toMatchObject({ kind: "CLOSING", stays: true });
      await call("get", "patients").expect(200);
      await run();
      expect(sent.map((email) => email.subject)).toEqual([
        expect.stringMatching(/^ALPHA Laboratories closes on /),
      ]);

      await call("post", "account/data/stay").expect(200);
      await call("post", "account/data/stay").expect(409);
      expect(await closure()).toBeNull();
      expect(dataOf<Notice[]>(await call("get", "account/notices").expect(200))).toEqual([]);
    });

    it("closes on the day, and can be opened again", async () => {
      await close();
      const call = await platform.owner(alpha);
      await table(`UPDATE "laboratory_closures" SET "closes_at" = now() - interval '1 minute'`);
      await run();
      await call("get", "patients").expect(403);
      expect(sent.map((email) => email.subject)).toContain("ALPHA Laboratories is closed");
      await (await platform.owner(beta))("get", "patients").expect(200);

      const operator = await platform.operator("SUPPORT");
      await operator("post", `laboratories/${alpha.tenant.id}/reopen`).expect(200);
      expect(await closure()).toBeNull();
      await call("get", "patients").expect(200);
    });

    it("closes one nobody can use at once, when an operator says so", async () => {
      const operator = await platform.operator("SUPPORT");
      const at = `laboratories/${alpha.tenant.id}`;
      await operator("post", `${at}/suspend`, { reason: "Never paid" }).expect(200);
      await operator("post", `${at}/close`, { labId: "WRONG1234" }).expect(409);
      const closed = dataOf<Closure>(
        await operator("post", `${at}/close`, { labId: alpha.tenant.code }).expect(200),
      );
      expect(closed.closedAt).not.toBeNull();
      expect(closed.askedBy).toBe("Pat SUPPORT");
    });
  });

  // ------------------------------------------------------------------ erasing

  describe("erasing", () => {
    const names = async () =>
      (
        await table<{ name: string }>(
          `SELECT "table_name" AS "name" FROM "information_schema"."columns"
             JOIN "information_schema"."tables" USING ("table_schema", "table_name")
            WHERE "table_schema" = 'public' AND "column_name" = 'tenant_id'
              AND "table_type" = 'BASE TABLE' ORDER BY 1`,
        )
      ).map((row) => row.name);
    /** How many rows, and what they say, in every table. */
    const everything = async (lab: TenantFixture) => {
      const found: Record<string, string> = {};
      for (const name of await names()) {
        const [row] = await table<{ n: number; sum: string }>(
          `SELECT count(*)::int AS "n", md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), ''))
                  AS "sum" FROM "${name}" t WHERE "tenant_id" = $1`,
          [lab.tenant.id],
        );
        if (row && row.n > 0) found[name] = `${String(row.n)} ${row.sum}`;
      }
      return found;
    };

    it("removes all of one laboratory and nothing of the next", async () => {
      await work(alpha, NAME);
      await work(beta, "Somebody Else");
      // A picture in the database, and one on the disk from before that.
      for (const { tenant } of [alpha, beta]) {
        const bytes = Buffer.from("a logo");
        const { storageKey } = await app.get(FilesService).store(systemContext(tenant.id), {
          entityType: "TENANT_LOGO",
          entityId: tenant.id,
          mimeType: "image/png",
          bytes,
        });
        await app.get(LocalDiskStorage).put(storageKey, bytes);
      }
      // Works at both, so the account is not this laboratory's to erase.
      const zara = await seedColleague(dataSource, app.get(PasswordService), alpha, "ZARA");
      await table(
        `INSERT INTO "tenant_memberships" ("tenant_id", "user_id", "status")
         VALUES ($1, $2, 'INACTIVE')`,
        [beta.tenant.id, zara.user.id],
      );
      const before = await everything(beta);
      expect(Object.keys(before).length).toBeGreaterThan(25);
      expect(before.results?.split(" ")[0]).toBe("2");

      const owner = await platform.operator("OWNER");
      const at = `laboratories/${alpha.tenant.id}`;
      const erase = (labId = alpha.tenant.code) => owner("post", `${at}/erase`, { labId });
      const refusal = async () => errorOf(await erase().expect(409)).message;
      expect(await refusal()).toContain("Close the laboratory first");
      await owner("post", `${at}/suspend`, { reason: "Leaving" }).expect(200);
      await owner("post", `${at}/close`, { labId: alpha.tenant.code }).expect(200);
      expect(await refusal()).toContain("how long");
      await table(`UPDATE "platform_settings" SET "keep_closed_days" = 30`);
      expect(await refusal()).toContain("are kept until");
      await table(`UPDATE "laboratory_closures" SET "closed_at" = now() - interval '31 days'`);
      await erase("WRONG1234").expect(409);
      const support = await platform.operator("SUPPORT");
      await support("post", `${at}/erase`, { labId: alpha.tenant.code }).expect(403);
      expect(Object.keys(await everything(alpha)).length).toBeGreaterThan(25);

      const done = dataOf<Closure>(await erase().expect(200));
      expect(done.erasedAt).not.toBeNull();

      expect(Object.keys(await everything(alpha))).toEqual([
        "laboratory_closures",
        "platform_audit_logs",
      ]);
      expect(await everything(beta)).toEqual(before);
      const people = await table<{ email: string }>(`SELECT "email" FROM "users" ORDER BY "email"`);
      expect(people.map((one) => one.email)).toEqual(["user@beta.test", "zara@alpha.test"]);
      expect(existsSync(join(STORAGE_ROOT, "tenant", alpha.tenant.id))).toBe(false);
      expect(existsSync(join(STORAGE_ROOT, "tenant", beta.tenant.id))).toBe(true);

      // Nothing to open again, and asking twice does no harm.
      await owner("post", `${at}/reopen`).expect(409);
      await erase().expect(200);
      await (await platform.owner(beta))("get", "patients").expect(200);
    });

    it("still refuses to change the activity log any other way", async () => {
      await (
        await platform.owner(alpha)
      )("post", "patients", { firstName: "Ravi", gender: "MALE" });
      await dataSource.transaction(async (manager) => {
        await manager.query(`SELECT set_config('labman.erasing_tenant', $1, true)`, [
          alpha.tenant.id,
        ]);
      });
      for (const change of [
        `DELETE FROM "audit_logs"`,
        `UPDATE "audit_logs" SET "actor_name" = 'x'`,
      ]) {
        await expect(dataSource.query(change)).rejects.toThrow("append-only");
      }
    });
  });
});

/** By the list at the end, as an unzipping program reads it. */
function unzip(bytes: Buffer): Map<string, string> {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const files = new Map<string, string>();
  let at = bytes.readUInt32LE(end + 16);
  for (let left = bytes.readUInt16LE(end + 10); left > 0; left -= 1) {
    expect(bytes.readUInt32LE(at)).toBe(0x02014b50);
    const title = bytes.readUInt16LE(at + 28);
    const start = bytes.readUInt32LE(at + 42) + 30 + title;
    const data = inflateRawSync(bytes.subarray(start, start + bytes.readUInt32LE(at + 20)));
    expect(data.length).toBe(bytes.readUInt32LE(at + 24));
    expect(crc32(data)).toBe(bytes.readUInt32LE(at + 16));
    files.set(bytes.toString("utf8", at + 46, at + 46 + title), data.toString("utf8"));
    at += 46 + title;
  }
  return files;
}
