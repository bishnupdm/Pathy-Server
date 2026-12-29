import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import type { DataSource } from "typeorm";

import { PasswordService } from "../src/auth/password.service.js";
import { OperatorsService } from "../src/platform/operators.service.js";
import type { OperatorRole } from "../src/platform/operators.service.js";
import { dataOf, httpServer, seedTenant } from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

type Method = "get" | "post" | "put" | "patch" | "delete";
export type Call = (method: Method, path: string, body?: object) => request.Test;

/**
 * Both sides of the counter: operators on the admin site, and the owners of
 * laboratories. The suite sets `ADMIN_ORIGINS` to `https://admin.example`.
 */
export class Platform {
  private readonly tokens = new Map<string, string>();

  constructor(
    private readonly app: INestApplication,
    private readonly dataSource: DataSource,
  ) {}

  /** Call after the database is emptied. */
  async reset(): Promise<void> {
    this.tokens.clear();
    for (const role of ["OWNER", "SUPPORT", "BILLING", "VIEWER"]) {
      await this.dataSource.query(
        `INSERT INTO "platform_operators" ("email", "name", "password_hash", "otp_secret", "role")
         VALUES ($1, $2, 'x', 'x', $3)`,
        [`${role.toLowerCase()}@platform.test`, `Pat ${role}`, role],
      );
    }
  }

  http() {
    return request(httpServer(this.app));
  }

  async operator(role: OperatorRole = "OWNER"): Promise<Call> {
    const opened = await this.app
      .get(OperatorsService)
      .signInAs(`${role.toLowerCase()}@platform.test`, null);
    return (method, path, body = {}) => {
      const agent = this.http();
      return agent[method](`/api/v1/platform/${path}`)
        .set("Origin", "https://admin.example")
        .set("Cookie", `labman_operator=${opened?.token ?? ""}`)
        .send(method === "get" ? undefined : body);
    };
  }

  /** On a trial with days left, and its user the owner. */
  async laboratory(label: string, trialDays = 10): Promise<TenantFixture> {
    const made = await seedTenant(this.dataSource, this.app.get(PasswordService), label);
    await this.dataSource.query(
      `UPDATE "tenant_memberships" SET "is_owner" = true WHERE "id" = $1`,
      [made.membership.id],
    );
    await this.dataSource.query(
      `UPDATE "tenants" SET "trial_ends_at" = now() + make_interval(days => $2) WHERE "id" = $1`,
      [made.tenant.id, trialDays],
    );
    return made;
  }

  /** Signs in once: hashing a password is slow, on purpose. */
  async member(email: string, password: string): Promise<Call> {
    if (!this.tokens.has(email)) {
      const signIn = await this.http()
        .post("/api/v1/auth/login")
        .send({ email, password })
        .expect(200);
      this.tokens.set(email, dataOf<TokenResponse>(signIn).accessToken);
    }
    const token = this.tokens.get(email) ?? "";
    return (method, path, body = {}) => {
      const agent = this.http();
      return agent[method](`/api/v1/${path}`)
        .set("Authorization", `Bearer ${token}`)
        .send(method === "get" ? undefined : body);
    };
  }

  owner(lab: TenantFixture): Promise<Call> {
    return this.member(lab.user.email, lab.password);
  }
}
