// Imported first, and deliberately: it turns `REQUIRE_SPECIMEN_FOR_RESULTS`
// off before the application reads configuration. See the file itself.
import "./specimen-free-environment.js";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { SampleType } from "../src/master-data/entities/sample-type.entity.js";
import { TestParameter } from "../src/master-data/entities/test-parameter.entity.js";
import { Test as LabTest } from "../src/master-data/entities/test.entity.js";
import {
  createTestingApp,
  dataOf,
  httpServer,
  seedColleague,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { ColleagueFixture, TenantFixture, TokenResponse } from "./fixtures.js";

interface OrderRow {
  id: string;
  status: string;
  items: { id: string; testId: string | null; status: string }[];
}

interface Sheet {
  orderItem: { id: string; status: string };
  blockedReason: string | null;
  enterable: boolean;
  rows: { parameter: { id: string }; result: { status: string } | null }[];
}

interface WorklistRow {
  orderItemId: string;
  stage: string;
}

interface Envelope<T> {
  data: T;
  meta?: { total: number };
}

/**
 * A laboratory that does not track specimen collection —
 * `REQUIRE_SPECIMEN_FOR_RESULTS=false`, which is the default
 * (`docs/UI_IMPLEMENTATION_PLAN.md` §V).
 *
 * ## Why this suite exists at all
 *
 * The setting governs four refusals that every other suite runs with
 * **on**, because those guards are the ones §R.2 found a real defect
 * behind and they must keep being exercised (`setup.ts` says so). This file
 * is the other position, and it is the one a deployment actually ships in,
 * so it needs its own evidence.
 *
 * ## What "off" has to mean, end to end
 *
 * The thing that would make this setting worse than useless is a half
 * measure. If entry opens but verification refuses, every result a
 * laboratory takes is stranded at `SUBMITTED` for ever; if both open but
 * the worklist still filters on a received tube, the bench can type a value
 * only by guessing a URL. So all four move together, and all four are
 * asserted here against an order whose tubes were **never collected**.
 *
 * ## What stays refused regardless
 *
 * A cancelled order and a withdrawn line. Those are not specimen tracking —
 * they are the laboratory having decided not to do the work — and a setting
 * about tubes must not quietly reopen them.
 */
describe("a laboratory that does not track specimens", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let verifier: ColleagueFixture;
  let token: string;
  let verifierToken: string;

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

  let liver: LabTest;
  let totalProtein: TestParameter;
  let visitId: string;

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    verifier = await seedColleague(dataSource, passwords, alpha, "VERIFIER");

    token = await login(alpha.user.email, alpha.password);
    verifierToken = await login(verifier.user.email, verifier.password);

    const serum = await dataSource.getRepository(SampleType).save({
      tenantId: alpha.tenant.id,
      name: "Serum",
      code: "SER",
      status: "ACTIVE" as const,
    });

    liver = await dataSource.getRepository(LabTest).save({
      tenantId: alpha.tenant.id,
      departmentId: alpha.department.id,
      name: "Liver Panel",
      code: "LFT",
      price: "400.00",
      // Configured as needing a tube, and no tube is ever drawn. With the
      // guards on this is the exact state that refuses entry.
      sampleTypeId: serum.id,
      requiresSpecimen: true,
      resultType: "QUANTITATIVE" as const,
      status: "ACTIVE" as const,
      version: 1,
    });

    totalProtein = await dataSource.getRepository(TestParameter).save({
      tenantId: alpha.tenant.id,
      testId: liver.id,
      name: "Total Protein",
      code: "TP",
      dataType: "NUMERIC" as const,
      unit: "g/dL",
      isCalculated: false,
      formula: null,
      displayOrder: 1,
    });

    const patientId = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({
          firstName: "Diya",
          lastName: "Sharma",
          gender: "FEMALE",
          dateOfBirth: "2002-04-11",
        })
        .expect(201),
    ).id;

    visitId = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/visits")
        .set(auth(token))
        .send({ patientId })
        .expect(201),
    ).id;
  });

  /** An order, and **nothing collected**. The tubes stay `PENDING`. */
  const order = async (): Promise<OrderRow> =>
    dataOf<OrderRow>(
      await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ testId: liver.id }] })
        .expect(201),
    );

  const lineOf = (row: OrderRow) => {
    const item = row.items.find((candidate) => candidate.testId === liver.id);
    if (!item) throw new Error("no order line for LFT");
    return item.id;
  };

  const sheetOf = async (line: string) =>
    dataOf<Sheet>(
      await request(httpServer(app))
        .get(`/api/v1/order-items/${line}/results`)
        .set(auth(token))
        .expect(200),
    );

  it("opens the entry sheet with nothing drawn", async () => {
    const placed = await order();

    const sheet = await sheetOf(lineOf(placed));

    // The sentence the user was shown — "The specimen has not reached the
    // laboratory yet" — is exactly what must not come back here.
    expect(sheet.blockedReason).toBeNull();
    expect(sheet.enterable).toBe(true);
  });

  it("accepts a value, and lets somebody else sign it", async () => {
    const placed = await order();
    const line = lineOf(placed);

    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/submit`)
      .set(auth(token))
      .send({ values: [{ testParameterId: totalProtein.id, value: "7.1" }] })
      .expect(200);

    // The half-measure this suite exists to rule out: entry open and
    // verification shut would strand every result at SUBMITTED for ever.
    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/verify`)
      .set(auth(verifierToken))
      .send({})
      .expect(200);

    const after = dataOf<OrderRow>(
      await request(httpServer(app))
        .get(`/api/v1/orders/${placed.id}`)
        .set(auth(token))
        .expect(200),
    );

    // Verification closes the line and, it being the last one, the order.
    expect(after.items[0]?.status).toBe("COMPLETED");
    expect(after.status).toBe("COMPLETED");
  });

  it("lists the line as work, so the bench can find it", async () => {
    const placed = await order();

    const response = await request(httpServer(app))
      .get("/api/v1/worklist")
      .set(auth(token))
      .expect(200);
    const { data } = response.body as Envelope<WorklistRow[]>;

    // Without this the entry screen is reachable only by guessing a URL.
    expect(data.map((row) => row.orderItemId)).toContain(lineOf(placed));
    expect(data.find((row) => row.orderItemId === lineOf(placed))?.stage).toBe("PENDING");
  });

  it("still refuses a withdrawn line — that is not specimen tracking", async () => {
    const placed = await order();
    const line = lineOf(placed);

    await request(httpServer(app))
      .put(`/api/v1/orders/${placed.id}/items/${line}/status`)
      .set(auth(token))
      .send({ status: "CANCELLED" })
      .expect(200);

    const sheet = await sheetOf(line);

    expect(sheet.enterable).toBe(false);
    expect(sheet.blockedReason).toContain("withdrawn");
  });

  it("still refuses a cancelled order", async () => {
    const placed = await order();

    await request(httpServer(app))
      .post(`/api/v1/orders/${placed.id}/cancel`)
      .set(auth(token))
      .expect(200);

    const sheet = await sheetOf(lineOf(placed));

    expect(sheet.enterable).toBe(false);
    expect(sheet.blockedReason).toContain("cancelled");
  });
});
