// Imported first, and deliberately: both modules put values into
// `process.env` that the application reads while it is being imported, so
// anything below this point is already too late. See `environment.ts`.
import { CHROMIUM, STORAGE_ROOT } from "./environment.js";
import { PROVIDER, PUBLIC_BASE_URL, startProvider, stopProvider } from "./whatsapp-provider.js";

import { rm } from "node:fs/promises";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { ReferenceRange } from "../src/master-data/entities/reference-range.entity.js";
import { SampleType } from "../src/master-data/entities/sample-type.entity.js";
import { TestParameter } from "../src/master-data/entities/test-parameter.entity.js";
import { Test as LabTest } from "../src/master-data/entities/test.entity.js";
import { whatsappNumber } from "../src/reports/delivery/whatsapp-number.js";
import { DeliveryWorkerService } from "../src/reports/delivery/delivery-worker.service.js";
import {
  createTestingApp,
  dataOf,
  errorOf,
  httpServer,
  seedColleague,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { ColleagueFixture, TenantFixture, TokenResponse } from "./fixtures.js";

interface ChannelOffer {
  channel: "COUNTER" | "EMAIL" | "WHATSAPP";
  available: boolean;
  reason: string | null;
  destination: string | null;
  byHand?: { available: boolean; reason: string | null; onPatient: boolean };
}

interface DeliveryRow {
  id: string;
  reportId: string;
  reportVersionId: string;
  channel: string;
  destination: string | null;
  status: string;
  attempts: number;
  nextAttemptAt: string;
  sentAt: string | null;
  failureReason: string | null;
  hasLink: boolean;
  linkExpiresAt: string | null;
  requestedBy: string | null;
}

interface ConsentRow {
  channel: string;
  granted: boolean;
  recorded: boolean;
  recordedBy: string | null;
}

interface AccessRow {
  id: string;
  outcome: string;
  ipAddress: string | null;
  userAgent: string | null;
}

interface ReportDetail {
  report: { id: string; reportNumber: string; status: string; currentVersionId: string | null };
  versions: { id: string; versionNumber: number }[];
}

interface OrderRow {
  id: string;
  items: { id: string; testId: string | null }[];
}

/**
 * What a PDF says, without when it was drawn. It is drawn each time it is opened,
 * and carries that time.
 */
function undated(pdf: unknown): string {
  return (pdf as Buffer).toString("latin1").replace(/\/(CreationDate|ModDate) \([^)]*\)/g, "");
}

/**
 * Phase 12.3 — delivery (docs/PHASES.md §18, docs/API.md §22).
 *
 * The phase's completion criterion is "a failed delivery is visible and
 * retryable", and its requirements are a background job, state per report
 * version, the counter channel for a patient with no contact detail, and
 * consent recorded against the patient. This file is organised around those.
 *
 * ## The provider is real code talking to a fake provider
 *
 * `WhatsAppChannel` is exercised as written — the same `fetch`, the same
 * template body — against a local HTTP server standing in for Meta's Cloud
 * API, pointed at by `WHATSAPP_API_BASE_URL`. Nothing is stubbed at the
 * provider boundary, which is what makes "sends a tokenised link, never the
 * document" a statement about the request that actually went out.
 *
 * It is also the only way to get the plaintext token: only its digest is
 * stored, so the captured message is the single place it exists — exactly as
 * it is for the patient.
 *
 * ## Email stays unconfigured on purpose
 *
 * `SMTP_HOST` is deliberately not set, so `EmailChannel` reports itself
 * unavailable and the tests can assert what a receptionist sees when a
 * deployment has not configured a channel. A half-configured SMTP server
 * that silently drops mail is the failure this behaviour exists to prevent.
 */
describe.skipIf(CHROMIUM === null)("report delivery", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let worker: DeliveryWorkerService;
  let alpha: TenantFixture;
  let beta: TenantFixture;
  /** A second person, because a result is never verified by its author. */
  let verifier: ColleagueFixture;
  let token: string;
  let verifierToken: string;
  let betaToken: string;

  beforeAll(async () => {
    await startProvider();

    const moduleRef = await createTestingApp();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix("api", { exclude: ["health"] });
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();

    dataSource = moduleRef.get(DataSource);
    passwords = moduleRef.get(PasswordService);
    worker = moduleRef.get(DeliveryWorkerService);
  });

  afterAll(async () => {
    await app.close();
    await stopProvider();
    await rm(STORAGE_ROOT, { recursive: true, force: true });
  });

  const login = async (email: string, password: string) => {
    const response = await request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email, password })
      .expect(200);
    return dataOf<TokenResponse>(response).accessToken;
  };

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  let serum: SampleType;
  let liver: LabTest;
  let totalProtein: TestParameter;
  let patientId: string;
  let visitId: string;

  beforeEach(async () => {
    PROVIDER.reset();

    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    verifier = await seedColleague(dataSource, passwords, alpha, "VERIFIER");

    token = await login(alpha.user.email, alpha.password);
    verifierToken = await login(verifier.user.email, verifier.password);
    betaToken = await login(beta.user.email, beta.password);

    serum = await dataSource.getRepository(SampleType).save({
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
      sampleTypeId: serum.id,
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

    await dataSource.getRepository(ReferenceRange).save({
      tenantId: alpha.tenant.id,
      testParameterId: totalProtein.id,
      gender: "ANY" as const,
      ageMin: null,
      ageMax: null,
      ageUnit: "YEAR" as const,
      lowValue: "6.0000",
      highValue: "8.3000",
      criticalLow: "4.0000",
      criticalHigh: "12.0000",
      effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
      effectiveTo: null,
      version: 1,
    });

    patientId = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({
          firstName: "Ramesh",
          lastName: "Kumar",
          gender: "MALE",
          dateOfBirth: "1980-05-04",
          phone: "+919812345678",
          email: "ramesh@example.test",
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

  // ------------------------------------------------------------- scaffolding

  /** An order whose liver panel is verified, ready to report. */
  const verifiedOrder = async (): Promise<OrderRow> => {
    const order = dataOf<OrderRow>(
      await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ testId: liver.id }] })
        .expect(201),
    );

    const samples = dataOf<{ id: string }[]>(
      await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}/samples`)
        .set(auth(token))
        .expect(200),
    );

    for (const sample of samples) {
      await request(httpServer(app))
        .post(`/api/v1/samples/${sample.id}/collect`)
        .set(auth(token))
        .send({})
        .expect(200);
      await request(httpServer(app))
        .post(`/api/v1/samples/${sample.id}/receive`)
        .set(auth(token))
        .send({})
        .expect(200);
    }

    const line = order.items[0]?.id ?? "";

    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/submit`)
      .set(auth(token))
      .send({ values: [{ testParameterId: totalProtein.id, value: "7.2" }] })
      .expect(200);

    await request(httpServer(app))
      .post(`/api/v1/order-items/${line}/results/verify`)
      .set(auth(verifierToken))
      .send({})
      .expect(200);

    return order;
  };

  /** A generated report, not yet authorised to leave the building. */
  const generatedReport = async (): Promise<ReportDetail> => {
    const order = await verifiedOrder();
    return dataOf<ReportDetail>(
      await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/report`)
        .set(auth(token))
        .expect(200),
    );
  };

  /** A released report — the only kind that may be delivered. */
  const releasedReport = async (): Promise<ReportDetail> => {
    const generated = await generatedReport();
    return dataOf<ReportDetail>(
      await request(httpServer(app))
        .post(`/api/v1/reports/${generated.report.id}/release`)
        .set(auth(token))
        .expect(200),
    );
  };

  const consent = async (channel: string, granted: boolean, patient = patientId) =>
    dataOf<ConsentRow[]>(
      await request(httpServer(app))
        .put(`/api/v1/patients/${patient}/delivery-consent`)
        .set(auth(token))
        .send({ channel, granted })
        .expect(200),
    );

  const offersFor = async (reportId: string) =>
    dataOf<ChannelOffer[]>(
      await request(httpServer(app))
        .get(`/api/v1/reports/${reportId}/delivery-channels`)
        .set(auth(token))
        .expect(200),
    );

  const offer = (offers: ChannelOffer[], channel: string) => {
    const found = offers.find((candidate) => candidate.channel === channel);
    if (!found) throw new Error(`no offer for ${channel}`);
    return found;
  };

  const send = async (reportId: string, channel: string, t: string = token, status = 201) =>
    request(httpServer(app))
      .post(`/api/v1/reports/${reportId}/deliveries`)
      .set(auth(t))
      .send({ channel })
      .expect(status);

  const deliveriesFor = async (reportId: string, t: string = token) =>
    dataOf<DeliveryRow[]>(
      await request(httpServer(app))
        .get(`/api/v1/reports/${reportId}/deliveries`)
        .set(auth(t))
        .expect(200),
    );

  const accessesFor = async (deliveryId: string) =>
    dataOf<AccessRow[]>(
      await request(httpServer(app))
        .get(`/api/v1/deliveries/${deliveryId}/accesses`)
        .set(auth(token))
        .expect(200),
    );

  const openLink = async (t: string, status: number) =>
    request(httpServer(app)).get(`/api/v1/r/${t}`).expect(status);

  /** A WhatsApp delivery that has been queued and drained once. */
  const whatsappSent = async (): Promise<{ report: ReportDetail; delivery: DeliveryRow }> => {
    const report = await releasedReport();
    await consent("WHATSAPP", true);
    await send(report.report.id, "WHATSAPP");

    expect(await worker.drain()).toBe(1);

    const [delivery] = await deliveriesFor(report.report.id);
    if (!delivery) throw new Error("no delivery was recorded");
    return { report, delivery };
  };

  /** Make a queued delivery due now, so a drain claims it without waiting. */
  const makeDue = async (deliveryId: string): Promise<void> => {
    await dataSource.query(
      `UPDATE "report_deliveries" SET "next_attempt_at" = now() WHERE "id" = $1`,
      [deliveryId],
    );
  };

  // ------------------------------------------------------------------ offers

  describe("what a report may go out on", () => {
    it("offers the counter unconditionally, and says why the others are not offered", async () => {
      const report = await releasedReport();
      const offers = await offersFor(report.report.id);

      expect(offer(offers, "COUNTER")).toMatchObject({
        available: true,
        reason: null,
        // The counter reaches nobody: the patient is standing there.
        destination: null,
      });
      expect(offer(offers, "EMAIL").available).toBe(false);
      expect(offer(offers, "WHATSAPP").available).toBe(false);
    });

    /**
     * The phase's reason for a reasoned list: a screen that simply omitted
     * email leaves somebody unsure whether the laboratory cannot email or
     * this patient has not agreed to it, and those have different fixes.
     */
    it("names configuration as the reason an unconfigured channel is unavailable", async () => {
      const report = await releasedReport();
      const email = offer(await offersFor(report.report.id), "EMAIL");

      expect(email.available).toBe(false);
      expect(email.reason).toMatch(/not configured/i);
      expect(email.reason).toMatch(/SMTP_HOST/);
      // Still reported, because it is what the address would be.
      expect(email.destination).toBe("ramesh@example.test");
    });

    it("names consent as the reason a configured channel is unavailable", async () => {
      const report = await releasedReport();
      const whatsapp = offer(await offersFor(report.report.id), "WHATSAPP");

      expect(whatsapp.available).toBe(false);
      expect(whatsapp.reason).toMatch(/consent/i);
      expect(whatsapp.destination).toBe("+919812345678");
    });

    it("offers WhatsApp once the patient has consented", async () => {
      const report = await releasedReport();
      await consent("WHATSAPP", true);

      expect(offer(await offersFor(report.report.id), "WHATSAPP")).toMatchObject({
        available: true,
        reason: null,
        destination: "+919812345678",
      });
    });

    it("stops offering a channel whose consent has been withdrawn", async () => {
      const report = await releasedReport();
      await consent("WHATSAPP", true);
      await consent("WHATSAPP", false);

      expect(offer(await offersFor(report.report.id), "WHATSAPP").available).toBe(false);
    });

    /** "A patient with no verified contact detail gets the counter only." */
    it("offers a patient with no contact detail the counter alone", async () => {
      const anonymous = dataOf<{ id: string }>(
        await request(httpServer(app))
          .post("/api/v1/patients")
          .set(auth(token))
          .send({
            firstName: "Walk",
            lastName: "In",
            gender: "FEMALE",
            age: { value: 40, unit: "YEAR" },
          })
          .expect(201),
      ).id;

      // Consent granted, so consent cannot be what withholds the channel.
      await consent("WHATSAPP", true, anonymous);

      const visit = dataOf<{ id: string }>(
        await request(httpServer(app))
          .post("/api/v1/visits")
          .set(auth(token))
          .send({ patientId: anonymous })
          .expect(201),
      ).id;

      const order = dataOf<OrderRow>(
        await request(httpServer(app))
          .post("/api/v1/orders")
          .set(auth(token))
          .send({ visitId: visit, items: [{ testId: liver.id }] })
          .expect(201),
      );

      const samples = dataOf<{ id: string }[]>(
        await request(httpServer(app))
          .get(`/api/v1/orders/${order.id}/samples`)
          .set(auth(token))
          .expect(200),
      );
      for (const sample of samples) {
        await request(httpServer(app))
          .post(`/api/v1/samples/${sample.id}/collect`)
          .set(auth(token))
          .send({})
          .expect(200);
        await request(httpServer(app))
          .post(`/api/v1/samples/${sample.id}/receive`)
          .set(auth(token))
          .send({})
          .expect(200);
      }

      const line = order.items[0]?.id ?? "";
      await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/submit`)
        .set(auth(token))
        .send({ values: [{ testParameterId: totalProtein.id, value: "7.0" }] })
        .expect(200);
      await request(httpServer(app))
        .post(`/api/v1/order-items/${line}/results/verify`)
        .set(auth(verifierToken))
        .send({})
        .expect(200);

      const generated = dataOf<ReportDetail>(
        await request(httpServer(app))
          .post(`/api/v1/orders/${order.id}/report`)
          .set(auth(token))
          .expect(200),
      );
      const released = dataOf<ReportDetail>(
        await request(httpServer(app))
          .post(`/api/v1/reports/${generated.report.id}/release`)
          .set(auth(token))
          .expect(200),
      );

      const offers = await offersFor(released.report.id);
      expect(offers.filter((row) => row.available).map((row) => row.channel)).toEqual(["COUNTER"]);
      expect(offer(offers, "WHATSAPP").reason).toMatch(/no phone number/i);
    });
  });

  // ----------------------------------------------------------------- consent

  describe("consent", () => {
    it("answers for every channel even when nobody has been asked", async () => {
      const rows = dataOf<ConsentRow[]>(
        await request(httpServer(app))
          .get(`/api/v1/patients/${patientId}/delivery-consent`)
          .set(auth(token))
          .expect(200),
      );

      expect(rows.map((row) => row.channel)).toEqual(["COUNTER", "EMAIL", "WHATSAPP"]);
      expect(rows.every((row) => !row.granted && !row.recorded)).toBe(true);
    });

    /**
     * "We have never asked" and "they said no" both refuse a send, and they
     * call for different conversations at the desk.
     */
    it("distinguishes a refusal from never having asked", async () => {
      const rows = await consent("EMAIL", false);

      expect(rows.find((row) => row.channel === "EMAIL")).toMatchObject({
        granted: false,
        recorded: true,
        recordedBy: alpha.user.id,
      });
      expect(rows.find((row) => row.channel === "WHATSAPP")).toMatchObject({ recorded: false });
    });

    it("replaces the answer rather than accumulating answers", async () => {
      await consent("WHATSAPP", true);
      await consent("WHATSAPP", false);
      await consent("WHATSAPP", true);

      const [counted] = await dataSource.query<{ count: string }[]>(
        `SELECT count(*) AS count FROM "patient_delivery_consents" WHERE "patient_id" = $1`,
        [patientId],
      );
      expect(Number(counted?.count)).toBe(1);
    });

    it("answers 404 for another laboratory's patient", async () => {
      const refused = await request(httpServer(app))
        .get(`/api/v1/patients/${patientId}/delivery-consent`)
        .set(auth(betaToken))
        .expect(404);

      expect(errorOf(refused).message).toBeTruthy();
    });
  });

  // ----------------------------------------------------------------- counter

  describe("the counter", () => {
    it("records a hand-over as sent the moment it happens", async () => {
      const report = await releasedReport();
      const delivery = dataOf<DeliveryRow>(await send(report.report.id, "COUNTER"));

      expect(delivery).toMatchObject({
        channel: "COUNTER",
        status: "SENT",
        destination: null,
        hasLink: false,
        requestedBy: alpha.user.id,
      });
      expect(delivery.sentAt).not.toBeNull();
      expect(delivery.reportVersionId).toBe(report.report.currentVersionId);
    });

    /** Nothing asynchronous happens when paper crosses a desk. */
    it("never puts a counter hand-over on the queue", async () => {
      const report = await releasedReport();
      await send(report.report.id, "COUNTER");

      expect(await worker.drain()).toBe(0);
    });
  });

  // -------------------------------------------------------------- what may go

  describe("what may be sent", () => {
    it("refuses to send a report that has not been released", async () => {
      const generated = await generatedReport();
      const refused = await send(generated.report.id, "COUNTER", token, 409);

      expect(errorOf(refused).message).toMatch(/not been released/i);
    });

    it("refuses a channel the patient has not consented to", async () => {
      const report = await releasedReport();
      const refused = await send(report.report.id, "WHATSAPP", token, 400);

      expect(errorOf(refused).message).toMatch(/consent/i);
    });

    /**
     * A request that could name where a medical record goes is a request that
     * could send it anywhere, so the destination is not part of the payload
     * at all — and an unknown field is refused rather than ignored.
     */
    it("refuses a request that tries to name where the report goes", async () => {
      const report = await releasedReport();
      await consent("WHATSAPP", true);

      const refused = await request(httpServer(app))
        .post(`/api/v1/reports/${report.report.id}/deliveries`)
        .set(auth(token))
        .send({ channel: "WHATSAPP", destination: "+910000000000" })
        .expect(400);

      // The field is named in the details, and refused rather than ignored:
      // silently dropping it would leave the caller believing it was honoured.
      expect(errorOf(refused).details?.join(" ")).toMatch(/destination/i);
    });

    it("snapshots the destination, so correcting the record later does not rewrite history", async () => {
      const report = await releasedReport();
      await consent("WHATSAPP", true);
      const delivery = dataOf<DeliveryRow>(await send(report.report.id, "WHATSAPP"));

      await request(httpServer(app))
        .patch(`/api/v1/patients/${patientId}`)
        .set(auth(token))
        .send({ phone: "+919800000000" })
        .expect(200);

      const [stored] = await deliveriesFor(report.report.id);
      expect(stored?.destination).toBe("+919812345678");
      expect(stored?.id).toBe(delivery.id);
    });
  });

  // ------------------------------------------------------------------ the queue

  describe("the queue", () => {
    it("queues a WhatsApp delivery with no token until it is sent", async () => {
      const report = await releasedReport();
      await consent("WHATSAPP", true);
      const delivery = dataOf<DeliveryRow>(await send(report.report.id, "WHATSAPP"));

      expect(delivery).toMatchObject({
        status: "PENDING",
        attempts: 0,
        sentAt: null,
        // Only a digest is ever stored, so the worker mints the token with
        // the message that carries it.
        hasLink: false,
        linkExpiresAt: null,
      });
    });

    it("claims the delivery, sends it through the provider and marks it sent", async () => {
      const { delivery } = await whatsappSent();

      expect(delivery).toMatchObject({ status: "SENT", attempts: 1, failureReason: null });
      expect(delivery.sentAt).not.toBeNull();
      expect(delivery.hasLink).toBe(true);
      expect(delivery.linkExpiresAt).not.toBeNull();

      expect(PROVIDER.calls).toHaveLength(1);
      expect(PROVIDER.calls[0]?.path).toBe("/1234567890/messages");
      expect(PROVIDER.calls[0]?.authorization).toBe("Bearer test-provider-token");
      expect(PROVIDER.calls[0]?.body).toMatchObject({
        messaging_product: "whatsapp",
        to: "+919812345678",
        type: "template",
        template: { name: "report_ready", language: { code: "en" } },
      });
    });

    /**
     * The phase in its own words: "send a tokenised link, never the
     * document". A forwarded attachment is an uncontrolled disclosure.
     */
    it("holds a closed laboratory's deliveries until it can work again", async () => {
      const report = await releasedReport();
      await consent("WHATSAPP", true);
      await send(report.report.id, "WHATSAPP");

      for (const [closed, open] of [
        [`"status" = 'SUSPENDED'`, `"status" = 'ACTIVE'`],
        [`"reports_included" = false`, `"reports_included" = true`],
      ]) {
        await dataSource.query(`UPDATE "tenants" SET ${closed ?? ""}`);
        expect(await worker.drain()).toBe(0);
        await dataSource.query(`UPDATE "tenants" SET ${open ?? ""}`);
      }
      const [waiting] = await deliveriesFor(report.report.id);
      expect(waiting).toMatchObject({ status: "PENDING", attempts: 0 });
      expect(await worker.drain()).toBe(1);
    });

    it("sends a link and never the document", async () => {
      const { report } = await whatsappSent();
      const parameters = PROVIDER.calls[0]?.body.template.components[0]?.parameters ?? [];

      expect(parameters.map((parameter) => parameter.text)).toEqual([
        "Ramesh Kumar",
        report.report.reportNumber,
        expect.stringContaining(`${PUBLIC_BASE_URL}/api/v1/r/`),
      ]);

      // Nothing PDF-shaped anywhere in the request that went out.
      expect(PROVIDER.calls[0]?.raw).not.toContain("%PDF");
      expect(PROVIDER.calls[0]?.raw.toLowerCase()).not.toContain("attachment");
    });

    it("never returns the token, only whether a link stands and until when", async () => {
      const { delivery } = await whatsappSent();
      const plaintext = PROVIDER.lastToken();

      expect(plaintext.length).toBeGreaterThan(20);
      expect(JSON.stringify(delivery)).not.toContain(plaintext);
    });

    it("stores the token as a digest, never as the token", async () => {
      await whatsappSent();
      const plaintext = PROVIDER.lastToken();

      const [row] = await dataSource.query<{ token_hash: string }[]>(
        `SELECT "token_hash" FROM "report_deliveries" WHERE "token_hash" IS NOT NULL`,
      );
      expect(row?.token_hash).not.toBe(plaintext);
      expect(row?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  // ------------------------------------------------- the laboratory's own WhatsApp

  describe("a message sent from the laboratory's own WhatsApp", () => {
    const prepare = async (reportId: string, t: string = token, status = 201) =>
      request(httpServer(app))
        .post(`/api/v1/reports/${reportId}/whatsapp-message`)
        .set(auth(t))
        .expect(status);

    it("carries a link that opens the report, and records the sending", async () => {
      const report = await releasedReport();
      await consent("WHATSAPP", true);

      const message = dataOf<{ delivery: DeliveryRow; phone: string; text: string }>(
        await prepare(report.report.id),
      );
      expect(message.phone).toBe("919812345678");
      expect(message.text).toContain("Dear Ramesh Kumar,");
      expect(message.text).toContain(report.report.reportNumber);
      expect(message.text).toContain("This link works for 7 days.");

      const link = /\/api\/v1\/r\/(\S+)/.exec(message.text)?.[1] ?? "";
      expect(message.text).toContain(`${PUBLIC_BASE_URL}/api/v1/r/${link}`);
      await openLink(link, 200);

      // Recorded once, against the released version, and never queued as well.
      const deliveries = await deliveriesFor(report.report.id);
      expect(deliveries).toHaveLength(1);
      expect(deliveries[0]).toMatchObject({
        channel: "WHATSAPP",
        status: "SENT",
        hasLink: true,
        reportVersionId: report.report.currentVersionId,
      });
      expect(await worker.drain()).toBe(0);
      expect(PROVIDER.calls).toHaveLength(0);

      // The link is in the message and nowhere else: not the history, the table
      // or the activity log.
      expect(JSON.stringify(deliveries)).not.toContain(link);
      const kept = await dataSource.query<unknown[]>(
        `SELECT to_jsonb(d) FROM "report_deliveries" d
          UNION ALL SELECT to_jsonb(a) FROM "audit_logs" a`,
      );
      expect(JSON.stringify(kept)).not.toContain(link);
    });

    it("asks for what the automatic message does", async () => {
      const report = await releasedReport();

      expect(offer(await offersFor(report.report.id), "WHATSAPP").byHand).toEqual({
        available: false,
        reason: "This patient has not consented to WhatsApp.",
        onPatient: true,
      });
      await prepare(report.report.id, token, 400);

      await consent("WHATSAPP", true);
      expect(offer(await offersFor(report.report.id), "WHATSAPP").byHand).toEqual({
        available: true,
        reason: null,
        onPatient: false,
      });

      await dataSource.query(`UPDATE "patients" SET "phone" = '12345' WHERE "id" = $1`, [
        patientId,
      ]);
      expect(errorOf(await prepare(report.report.id, token, 400)).message).toBe(
        "This patient's phone number is not complete.",
      );
      expect(await deliveriesFor(report.report.id)).toHaveLength(0);
    });

    it("refuses an unreleased report, another laboratory and a reader", async () => {
      const generated = await generatedReport();
      await consent("WHATSAPP", true);
      await prepare(generated.report.id, token, 409);
      await prepare(generated.report.id, betaToken, 404);

      const readOnly = await seedColleague(dataSource, passwords, alpha, "CLERK", ["report:read"]);
      await prepare(generated.report.id, await login(readOnly.user.email, readOnly.password), 403);
    });

    it("reads a number however it was typed", () => {
      for (const typed of ["9812345678", "098123 45678", "+91 98123-45678", "919812345678"]) {
        expect(whatsappNumber(typed)).toBe("919812345678");
      }
      expect(whatsappNumber("+44 7700 900123")).toBe("447700900123");
      expect(whatsappNumber("0044 7700 900123")).toBe("447700900123");
      for (const typed of [null, "", "12345", "981234567890123"]) {
        expect(whatsappNumber(typed)).toBeNull();
      }
    });
  });

  // ---------------------------------------------------------------- failure

  describe("a failed send", () => {
    /** The completion criterion: visible, and retryable. */
    it("records the provider's own words and schedules another attempt", async () => {
      PROVIDER.mode = "reject";
      const report = await releasedReport();
      await consent("WHATSAPP", true);
      await send(report.report.id, "WHATSAPP");

      await worker.drain();

      const [delivery] = await deliveriesFor(report.report.id);
      expect(delivery).toMatchObject({ status: "PENDING", attempts: 1 });
      expect(delivery?.failureReason).toMatch(/Template not approved/);
      expect(new Date(delivery?.nextAttemptAt ?? 0).getTime()).toBeGreaterThan(Date.now());
    });

    it("leaves a delivery that is not yet due alone", async () => {
      PROVIDER.mode = "reject";
      const report = await releasedReport();
      await consent("WHATSAPP", true);
      await send(report.report.id, "WHATSAPP");

      await worker.drain();
      // The backoff has not elapsed, so a second pass finds nothing to do.
      expect(await worker.drain()).toBe(0);
      expect(PROVIDER.calls).toHaveLength(1);
    });

    it("gives up after the configured attempts and leaves the row failed", async () => {
      PROVIDER.mode = "reject";
      const report = await releasedReport();
      await consent("WHATSAPP", true);
      await send(report.report.id, "WHATSAPP");

      await worker.drain();
      const [first] = await deliveriesFor(report.report.id);
      await makeDue(first?.id ?? "");
      await worker.drain();

      const [delivery] = await deliveriesFor(report.report.id);
      expect(delivery).toMatchObject({ status: "FAILED", attempts: 2 });
      expect(delivery?.failureReason).toMatch(/Template not approved/);

      // And it stays failed: nothing picks it up again on its own.
      expect(await worker.drain()).toBe(0);
    });

    it("shows the failure on the list a supervisor watches", async () => {
      PROVIDER.mode = "reject";
      const report = await releasedReport();
      await consent("WHATSAPP", true);
      await send(report.report.id, "WHATSAPP");
      await worker.drain();
      const [queued] = await deliveriesFor(report.report.id);
      await makeDue(queued?.id ?? "");
      await worker.drain();

      const listed = await request(httpServer(app))
        .get("/api/v1/deliveries?status=FAILED")
        .set(auth(token))
        .expect(200);

      const rows = dataOf<DeliveryRow[]>(listed);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(queued?.id);
      expect((listed.body as { meta: { total: number } }).meta.total).toBe(1);
    });

    it("retries without pretending the earlier attempts did not happen", async () => {
      PROVIDER.mode = "reject";
      const report = await releasedReport();
      await consent("WHATSAPP", true);
      await send(report.report.id, "WHATSAPP");
      await worker.drain();
      const [queued] = await deliveriesFor(report.report.id);
      await makeDue(queued?.id ?? "");
      await worker.drain();

      PROVIDER.mode = "ok";
      const retried = dataOf<DeliveryRow>(
        await request(httpServer(app))
          .post(`/api/v1/deliveries/${queued?.id ?? ""}/retry`)
          .set(auth(token))
          .expect(200),
      );

      expect(retried).toMatchObject({ status: "PENDING", attempts: 2, hasLink: false });

      expect(await worker.drain()).toBe(1);
      const [delivered] = await deliveriesFor(report.report.id);
      expect(delivered).toMatchObject({ status: "SENT", attempts: 3, failureReason: null });
    });

    it("refuses to retry a delivery that has already gone out", async () => {
      const { delivery } = await whatsappSent();

      const refused = await request(httpServer(app))
        .post(`/api/v1/deliveries/${delivery.id}/retry`)
        .set(auth(token))
        .expect(409);

      expect(errorOf(refused).message).toMatch(/already gone out/i);
    });
  });

  // ------------------------------------------------------------------- links

  describe("the patient's link", () => {
    it("serves the released document to somebody with no session", async () => {
      const { report } = await whatsappSent();

      const opened = await openLink(PROVIDER.lastToken(), 200);
      expect(opened.headers["content-type"]).toBe("application/pdf");
      expect(
        Buffer.from(opened.body as Buffer)
          .subarray(0, 5)
          .toString(),
      ).toBe("%PDF-");

      // The same bytes staff download, because one function draws both.
      const staff = await request(httpServer(app))
        .get(`/api/v1/reports/${report.report.id}/versions/${report.versions[0]?.id ?? ""}/pdf`)
        .set(auth(token))
        .expect(200);

      // `toBe` on the whole file would print it.
      expect(undated(opened.body) === undated(staff.body)).toBe(true);
    });

    it("serves it in the template the laboratory prints in now", async () => {
      const { report } = await whatsappSent();
      const before = undated((await openLink(PROVIDER.lastToken(), 200)).body);

      await request(httpServer(app))
        .put("/api/v1/branding")
        .set(auth(token))
        .send({ primaryColor: "#aa0000", phone: "0674 000000" })
        .expect(200);

      const after = undated((await openLink(PROVIDER.lastToken(), 200)).body);
      const staff = await request(httpServer(app))
        .get(`/api/v1/reports/${report.report.id}/versions/${report.versions[0]?.id ?? ""}/pdf`)
        .set(auth(token))
        .expect(200);
      expect(after === before).toBe(false);
      expect(after === undated(staff.body)).toBe(true);
    });

    it("keeps the document out of caches and out of search engines", async () => {
      await whatsappSent();
      const opened = await openLink(PROVIDER.lastToken(), 200);

      expect(opened.headers["cache-control"]).toBe("no-store, private");
      expect(opened.headers["x-robots-tag"]).toBe("noindex, nofollow");
    });

    it("logs the access", async () => {
      const { delivery } = await whatsappSent();
      await openLink(PROVIDER.lastToken(), 200);

      const accesses = await accessesFor(delivery.id);
      expect(accesses).toHaveLength(1);
      expect(accesses[0]?.outcome).toBe("SERVED");
    });

    it("refuses an expired link, and logs that it was expired", async () => {
      const { delivery } = await whatsappSent();
      await dataSource.query(
        `UPDATE "report_deliveries" SET "token_expires_at" = now() - interval '1 hour' WHERE "id" = $1`,
        [delivery.id],
      );

      const refused = await openLink(PROVIDER.lastToken(), 404);
      expect(errorOf(refused).message).toMatch(/not available/i);

      expect((await accessesFor(delivery.id)).map((row) => row.outcome)).toEqual(["EXPIRED"]);
    });

    it("stops serving a link that has been opened too often", async () => {
      const { delivery } = await whatsappSent();

      // Two is the configured limit for this suite.
      await openLink(PROVIDER.lastToken(), 200);
      await openLink(PROVIDER.lastToken(), 200);
      await openLink(PROVIDER.lastToken(), 404);

      expect((await accessesFor(delivery.id)).map((row) => row.outcome)).toEqual([
        "RATE_LIMITED",
        "SERVED",
        "SERVED",
      ]);
    });

    /**
     * One refusal for every reason. Telling an anonymous caller which of them
     * it was would let them tell a real token from a guess, and the token is
     * the only credential this route has.
     */
    it("refuses an unknown token exactly as it refuses an expired one", async () => {
      const { delivery } = await whatsappSent();
      const real = PROVIDER.lastToken();

      await dataSource.query(
        `UPDATE "report_deliveries" SET "token_expires_at" = now() - interval '1 hour' WHERE "id" = $1`,
        [delivery.id],
      );

      const expired = await openLink(real, 404);
      const unknown = await openLink("not-a-token-anybody-minted", 404);

      expect(errorOf(unknown).message).toBe(errorOf(expired).message);
      expect(errorOf(unknown).code).toBe(errorOf(expired).code);

      // And nothing is logged for a guess: there is no delivery to log it
      // against, and a row per guessed token would be a log anybody can fill.
      const [counted] = await dataSource.query<{ count: string }[]>(
        `SELECT count(*) AS count FROM "report_link_accesses"`,
      );
      expect(Number(counted?.count)).toBe(1);
    });

    /**
     * Delivery is keyed on the version, so what a patient was handed keeps
     * working after an amendment — it is exactly the document they were told
     * about (docs/PHASES.md Phase 12.3, "delivery state is per version").
     */
    it("keeps serving the version it named after the report is amended", async () => {
      const { report } = await whatsappSent();
      const opened = async () => undated((await openLink(PROVIDER.lastToken(), 200)).body);
      const before = await opened();

      await request(httpServer(app))
        .post(`/api/v1/reports/${report.report.id}/amend`)
        .set(auth(token))
        .send({ reason: "Total protein corrected after re-run." })
        .expect(200);

      // `toBe` on the whole file would print it.
      expect((await opened()) === before).toBe(true);
    });
  });

  // ------------------------------------------------------------- amendment

  describe("an amendment", () => {
    it("stands down a delivery still sitting in the queue", async () => {
      const report = await releasedReport();
      await consent("WHATSAPP", true);
      await send(report.report.id, "WHATSAPP");

      await request(httpServer(app))
        .post(`/api/v1/reports/${report.report.id}/amend`)
        .set(auth(token))
        .send({ reason: "Total protein corrected after re-run." })
        .expect(200);

      const [delivery] = await deliveriesFor(report.report.id);
      expect(delivery).toMatchObject({ status: "CANCELLED", attempts: 0 });
      expect(delivery?.failureReason).toMatch(/amended/i);

      // And the queue never sends it: what it points at is no longer what
      // the laboratory says.
      expect(await worker.drain()).toBe(0);
      expect(PROVIDER.calls).toHaveLength(0);
    });

    it("leaves a delivery that has already gone out exactly as it is", async () => {
      const { report, delivery } = await whatsappSent();

      await request(httpServer(app))
        .post(`/api/v1/reports/${report.report.id}/amend`)
        .set(auth(token))
        .send({ reason: "Total protein corrected after re-run." })
        .expect(200);

      const [after] = await deliveriesFor(report.report.id);
      expect(after).toMatchObject({ id: delivery.id, status: "SENT", failureReason: null });
      expect(after?.sentAt).toBe(delivery.sentAt);
    });

    /**
     * A failed delivery may already have had a token written for it. The
     * amendment revokes it — and the digest is kept so that an attempt to
     * open it is logged as `REVOKED` rather than being indistinguishable
     * from a guess.
     */
    it("revokes a link from a failed attempt, and logs the refusal", async () => {
      PROVIDER.mode = "reject";
      const report = await releasedReport();
      await consent("WHATSAPP", true);
      await send(report.report.id, "WHATSAPP");
      await worker.drain();

      // The provider refused after the token was minted, so a link exists.
      const [queued] = await deliveriesFor(report.report.id);
      expect(queued?.hasLink).toBe(true);
      const leaked = PROVIDER.lastToken();

      await request(httpServer(app))
        .post(`/api/v1/reports/${report.report.id}/amend`)
        .set(auth(token))
        .send({ reason: "Total protein corrected after re-run." })
        .expect(200);

      await openLink(leaked, 404);

      expect((await accessesFor(queued?.id ?? "")).map((row) => row.outcome)).toEqual(["REVOKED"]);
    });
  });

  // ------------------------------------------- authorisation and isolation

  describe("authorisation", () => {
    it("separates reading the history from sending", async () => {
      const readOnly = await seedColleague(dataSource, passwords, alpha, "CLERK", [
        "report:read",
        "patient:read",
      ]);
      const clerkToken = await login(readOnly.user.email, readOnly.password);
      const report = await releasedReport();

      // Reading is a fact about the report.
      await deliveriesFor(report.report.id, clerkToken);
      await request(httpServer(app))
        .get(`/api/v1/reports/${report.report.id}/delivery-channels`)
        .set(auth(clerkToken))
        .expect(200);

      // Sending it is not.
      await send(report.report.id, "COUNTER", clerkToken, 403);
    });

    it("answers 404 for another laboratory's report", async () => {
      const report = await releasedReport();

      await request(httpServer(app))
        .get(`/api/v1/reports/${report.report.id}/deliveries`)
        .set(auth(betaToken))
        .expect(404);
      await send(report.report.id, "COUNTER", betaToken, 404);
    });

    it("keeps one laboratory's deliveries out of another's list", async () => {
      const report = await releasedReport();
      await send(report.report.id, "COUNTER");

      const mine = dataOf<DeliveryRow[]>(
        await request(httpServer(app)).get("/api/v1/deliveries").set(auth(token)).expect(200),
      );
      const theirs = dataOf<DeliveryRow[]>(
        await request(httpServer(app)).get("/api/v1/deliveries").set(auth(betaToken)).expect(200),
      );

      expect(mine).toHaveLength(1);
      expect(theirs).toHaveLength(0);
      expect(beta.tenant.id).not.toBe(alpha.tenant.id);
    });

    it("answers 404 when another laboratory asks for a delivery's access trail", async () => {
      const { delivery } = await whatsappSent();

      await request(httpServer(app))
        .get(`/api/v1/deliveries/${delivery.id}/accesses`)
        .set(auth(betaToken))
        .expect(404);
    });

    it("keeps the link itself unauthenticated, and nothing else", async () => {
      const { delivery } = await whatsappSent();

      // No token at all: the link route is the only public one here.
      await request(httpServer(app)).get(`/api/v1/deliveries/${delivery.id}/accesses`).expect(401);
      await openLink(PROVIDER.lastToken(), 200);
    });
  });
});
