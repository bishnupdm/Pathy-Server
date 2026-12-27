import "./request-limits-environment.js";
import "./environment.js";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { DataSource } from "typeorm";

import { PasswordService } from "../src/auth/password.service.js";
import { networkOf, RequestLimitService } from "../src/auth/request-limit.service.js";
import { configureApp } from "../src/bootstrap.js";
import {
  createTestingApp,
  dataOf,
  errorOf,
  httpServer,
  seedColleague,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

describe("request limits", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;

  beforeAll(async () => {
    const moduleRef = await createTestingApp();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.init();
    dataSource = moduleRef.get(DataSource);
    passwords = moduleRef.get(PasswordService);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await truncateAll(dataSource);
    // What this process remembers about who is over.
    (Reflect.get(app.get(RequestLimitService), "over") as Map<string, number>).clear();
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
  });

  const http = () => request(httpServer(app));
  const tokenOf = async (email: string, password: string): Promise<string> =>
    dataOf<TokenResponse>(
      await http().post("/api/v1/auth/login").send({ email, password }).expect(200),
    ).accessToken;
  const get = (path: string, token: string) =>
    http().get(`/api/v1/${path}`).set("Authorization", `Bearer ${token}`);
  const countOf = (key: string) =>
    dataSource
      .query<{ count: number }[]>(`SELECT "count" FROM "request_counts" WHERE "key" = $1`, [key])
      .then((rows) => rows[0]?.count ?? 0);
  const spend = async (path: string, token: string, times: number) => {
    const answers: number[] = [];
    for (let i = 0; i < times; i += 1) answers.push((await get(path, token)).status);
    return answers;
  };

  it("refuses one person after their share, says how long, and nobody beside them", async () => {
    const colleague = await seedColleague(dataSource, passwords, alpha, "RAVI");
    const mine = await tokenOf(alpha.user.email, alpha.password);
    const theirs = await tokenOf(colleague.user.email, colleague.password);

    expect(new Set(await spend("departments", mine, 25))).toEqual(new Set([200]));
    const refused = await get("departments", mine).expect(429);
    expect(errorOf(refused)).toMatchObject({ code: "RATE_LIMITED" });
    expect(Number(refused.get("Retry-After"))).toBeGreaterThan(0);
    // The lab id is still on it, so a complaint can be looked up.
    expect(refused.get("x-lab-id")).toBe(alpha.tenant.code);
    await get("departments", theirs).expect(200);

    // Refused from memory now: a flood does not write.
    const before = await countOf(`user:${alpha.user.id}`);
    await spend("departments", mine, 10);
    expect(await countOf(`user:${alpha.user.id}`)).toBe(before);
  });

  it("lets them in again when the minute is over", async () => {
    const token = await tokenOf(alpha.user.email, alpha.password);
    await dataSource.query(
      `INSERT INTO "request_counts" VALUES ($1, 900, now() - interval '1 second')`,
      [`user:${alpha.user.id}`],
    );
    await get("departments", token).expect(200);
    expect(await countOf(`user:${alpha.user.id}`)).toBe(1);
  });

  it("counts a document as twenty", async () => {
    const token = await tokenOf(alpha.user.email, alpha.password);
    await get(`invoices/${alpha.branch.id}/bill.pdf`, token).expect(404);
    expect(await countOf(`user:${alpha.user.id}`)).toBe(20);
  });

  it("counts strangers by address, and never the health check", async () => {
    const from = (address: string, path: string) =>
      http().get(path).set("X-Forwarded-For", address);
    for (let i = 0; i < 25; i += 1) await from("203.0.113.9", "/api/v1/r/no-such-link");
    await from("203.0.113.9", "/api/v1/r/no-such-link").expect(429);
    await from("203.0.113.10", "/api/v1/r/no-such-link").expect(404);
    await from("203.0.113.9", "/health").expect(200);
  });

  it("lets work go on when it cannot count", async () => {
    const token = await tokenOf(alpha.user.email, alpha.password);
    await dataSource.query(`ALTER TABLE "request_counts" RENAME TO "elsewhere"`);
    try {
      await get("departments", token).expect(200);
    } finally {
      await dataSource.query(`ALTER TABLE "elsewhere" RENAME TO "request_counts"`);
    }
  });

  it("treats an IPv6 network as one visitor", () => {
    expect(networkOf("2001:db8:1:2::1")).toBe(networkOf("2001:db8:1:2:ffff:1:2:3"));
    expect(networkOf("2001:db8:1:2::1")).not.toBe(networkOf("2001:db8:1:3::1"));
    expect(networkOf("::ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(networkOf("::1")).toBe("0:0:0:0");
  });

  it("sends the security headers, and does not say what it is built with", async () => {
    for (const response of [await http().get("/health"), await http().get("/api/v1/patients")]) {
      expect(response.headers).toMatchObject({
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "content-security-policy": "frame-ancestors 'none'",
        "strict-transport-security": "max-age=31536000",
      });
      expect(response.headers["x-powered-by"]).toBeUndefined();
    }
  });

  it("lists a failure once per laboratory, and never what it said", async () => {
    const beta = await seedTenant(dataSource, passwords, "BETA");
    const [a, b] = [
      await tokenOf(alpha.user.email, alpha.password),
      await tokenOf(beta.user.email, beta.password),
    ];
    // The database's own complaint quotes the search, and so the patient.
    await dataSource.query(`ALTER TABLE "patients" RENAME TO "elsewhere"`);
    try {
      for (const token of [a, a, b]) await get("patients?search=Asha", token).expect(500);
    } finally {
      await dataSource.query(`ALTER TABLE "elsewhere" RENAME TO "patients"`);
    }

    const listed = () =>
      dataSource.query<Record<string, unknown>[]>(
        `SELECT "lab_id", "happened_in", "kind", "place", "times" FROM "server_errors"
          ORDER BY "times" DESC`,
      );
    await expect.poll(async () => (await listed()).map((row) => row.times)).toEqual([2, 1]);
    const rows = await listed();
    expect(rows.map((row) => row.lab_id)).toEqual([alpha.tenant.code, beta.tenant.code]);
    expect(rows[0]).toMatchObject({
      happened_in: "GET /api/v1/patients",
      kind: "QueryFailedError 42P01",
    });
    expect(rows[0]?.place).toMatch(/^patients\//);
    expect(JSON.stringify(rows)).not.toContain("Asha");
  });
});
