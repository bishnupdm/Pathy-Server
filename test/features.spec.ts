// Imported first, and deliberately: it switches the reports feature off
// before the application is imported and validates its environment. See
// `features-environment.ts`.
import "./features-environment.js";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";
import { randomUUID } from "node:crypto";

import { PasswordService } from "../src/auth/password.service.js";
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

interface Capability {
  name: string;
  label: string;
  enabled: boolean;
  reason: string | null;
  covers: string[];
}

/**
 * Deployment entitlements.
 *
 * A feature is a property of the installation, not of the caller, and this
 * suite exists to hold the two apart. Three things it pins down:
 *
 * - A gated route refuses with **402** and `FEATURE_NOT_ENABLED`, which a
 *   client can tell from a bad request and from a missing grant.
 * - **Permission is checked first.** A caller who lacks `report:generate`
 *   gets 403, not 402 — so the upsell is never shown to somebody who could
 *   not have performed the operation anyway. This is the same disclosure
 *   rule that makes another tenant's record a 404 rather than a 403, and it
 *   is the assertion that would fail if anyone reordered
 *   `RequestContextGuard`.
 * - **Reads survive.** Switching a feature off must not hide what the
 *   laboratory already recorded, or a paywall becomes data loss.
 *
 * Every route here is reached with a random order id. The guard runs before
 * the handler, so the refusal does not depend on an order existing — and
 * asserting it this way proves the gate sits in the pipeline rather than
 * inside a service that happens to check.
 */
describe("deployment features", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let token: string;

  beforeAll(async () => {
    const moduleRef = await createTestingApp();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix("api", { exclude: ["health"] });
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();

    dataSource = moduleRef.get(DataSource);
    passwords = moduleRef.get(PasswordService);
  });

  afterAll(async () => {
    await app.close();
  });

  const login = async (email: string, password: string) => {
    const response = await request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email, password })
      .expect(200);
    return dataOf<TokenResponse>(response).accessToken;
  };

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    token = await login(alpha.user.email, alpha.password);
  });

  it("reports the feature as unavailable, with a reason rather than by omission", async () => {
    const response = await request(httpServer(app))
      .get("/api/v1/capabilities")
      .set(auth(token))
      .expect(200);

    const { features } = dataOf<{ features: Capability[] }>(response);
    const reports = features.find((feature) => feature.name === "reports");

    // Listed, not filtered out: a client that saw an empty list could not
    // tell "this deployment has no reports" from "you may not see them".
    expect(reports).toBeDefined();
    expect(reports?.enabled).toBe(false);
    expect(reports?.reason).toBeTruthy();
    expect(reports?.covers.length).toBeGreaterThan(0);
  });

  it("refuses a gated write with 402 and FEATURE_NOT_ENABLED", async () => {
    const response = await request(httpServer(app))
      .post(`/api/v1/orders/${randomUUID()}/report`)
      .set(auth(token))
      .expect(402);

    expect(errorOf(response).code).toBe("FEATURE_NOT_ENABLED");
  });

  it("refuses a caller without the permission as 403, never 402", async () => {
    // The disclosure rule: entitlement is checked last, so somebody who
    // could not have generated a report anyway is told they lack the
    // permission and learns nothing about what this laboratory has bought.
    const colleague = await seedColleague(dataSource, passwords, alpha, "READER", ["report:read"]);
    const readerToken = await login(colleague.user.email, colleague.password);

    const response = await request(httpServer(app))
      .post(`/api/v1/orders/${randomUUID()}/report`)
      .set(auth(readerToken))
      .expect(403);

    expect(errorOf(response).code).toBe("FORBIDDEN");
  });

  it("leaves reads available, so switching the feature off is not data loss", async () => {
    await request(httpServer(app)).get("/api/v1/reports").set(auth(token)).expect(200);
  });

  it("still answers an unknown public report link with 404, not 402", async () => {
    // Gating this route would give an anonymous caller a fourth,
    // distinguishable answer and announce that the deployment has reports.
    // Every refusal there is one 404 with one message.
    await request(httpServer(app)).get(`/api/v1/r/${randomUUID()}`).expect(404);
  });
});
