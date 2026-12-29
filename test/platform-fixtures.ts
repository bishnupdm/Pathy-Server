import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import type { DataSource } from "typeorm";

import { PasswordService } from "../src/auth/password.service.js";
import { OPERATOR_PERMISSIONS } from "../src/platform/operator-access.js";
import type { OperatorPermission } from "../src/platform/operator-access.js";
import { OperatorsService } from "../src/platform/operators.service.js";
import { dataOf, httpServer, seedTenant } from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

const views = OPERATOR_PERMISSIONS.filter((code) => code.endsWith(":view"));
/** Four people a business would have. `null` is an owner, who has everything. */
export const PEOPLE = {
  OWNER: null,
  SUPPORT: [
    ...views,
    "laboratories:manage",
    "tickets:manage",
    "announcements:manage",
    "master-data:manage",
    "errors:manage",
  ],
  BILLING: [...views, "billing:manage"],
  VIEWER: views,
} satisfies Record<string, OperatorPermission[] | null>;
export type Person = keyof typeof PEOPLE;

export async function addOperator(
  dataSource: DataSource,
  email: string,
  name: string,
  permissions: readonly OperatorPermission[] | null,
): Promise<string> {
  const [row] = await dataSource.query<{ id: string }[]>(
    `INSERT INTO "platform_operators"
       ("email", "name", "password_hash", "otp_secret", "role", "permissions")
     VALUES ($1, $2, 'x', 'x', $3, $4) RETURNING "id"`,
    [email, name, permissions === null ? "OWNER" : "STAFF", permissions ?? []],
  );
  return row?.id ?? "";
}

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
    for (const [person, permissions] of Object.entries(PEOPLE)) {
      const email = `${person.toLowerCase()}@platform.test`;
      await addOperator(this.dataSource, email, `Pat ${person}`, permissions);
    }
  }

  http() {
    return request(httpServer(this.app));
  }

  async operator(person: Person = "OWNER"): Promise<Call> {
    const opened = await this.app
      .get(OperatorsService)
      .signInAs(`${person.toLowerCase()}@platform.test`, null);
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
