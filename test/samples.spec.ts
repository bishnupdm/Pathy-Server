import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { Container } from "../src/master-data/entities/container.entity.js";
import { SampleType } from "../src/master-data/entities/sample-type.entity.js";
import { Test as LabTest } from "../src/master-data/entities/test.entity.js";
import {
  createTestingApp,
  dataOf,
  errorOf,
  httpServer,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

interface SampleRow {
  id: string;
  barcode: string;
  branchId: string;
  orderId: string;
  sampleTypeId: string;
  containerId: string | null;
  status: string;
  collectedAt: string | null;
  receivedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  replacesSampleId: string | null;
  version: number;
  items?: { id: string; orderItemId: string }[];
}

interface SampleEventRow {
  id: string;
  eventType: string;
  eventTime: string;
  performedBy: string | null;
  notes: string | null;
  performer: { id: string; name: string; email: string } | null;
}

interface OrderRow {
  id: string;
  status: string;
  items: { id: string; testId: string | null; packageId: string | null; status: string }[];
}

/**
 * Phase 10 — sample management (docs/PHASES.md §16).
 *
 * The phase's completion criterion is that the *complete sample lifecycle is
 * traceable*, so most of what follows is about what survives: that a
 * rejected sample keeps its links and its reason, that a replacement points
 * back at what it replaced, and that every status change left an event
 * behind saying who did it.
 *
 * Driven through HTTP against real PostgreSQL. That matters here for the
 * same reason it does in `orders.spec.ts` — the timestamp/status agreement
 * is a set of CHECK constraints, and barcode uniqueness is an index, so a
 * mocked database would be testing nothing that ships.
 */
describe("samples", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let beta: TenantFixture;
  let token: string;
  let betaToken: string;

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

  const login = async (fixture: TenantFixture) => {
    const response = await request(httpServer(app))
      .post("/api/v1/auth/login")
      .send({ email: fixture.user.email, password: fixture.password })
      .expect(200);
    return dataOf<TokenResponse>(response).accessToken;
  };

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const seedSampleType = async (fixture: TenantFixture, name: string, code: string) =>
    dataSource.getRepository(SampleType).save({
      tenantId: fixture.tenant.id,
      name,
      code,
      status: "ACTIVE" as const,
    });

  const seedContainer = async (fixture: TenantFixture, name: string, code: string) =>
    dataSource.getRepository(Container).save({
      tenantId: fixture.tenant.id,
      name,
      code,
      status: "ACTIVE" as const,
    });

  /**
   * A test in the catalogue.
   *
   * `requiresSpecimen` defaults to true, matching the column's own default.
   * A test that genuinely needs no tube has to **say so** — passing a null
   * sample type is no longer a way of implying it, which is the whole of
   * what the `requires_specimen` migration changed.
   */
  const seedTest = async (
    fixture: TenantFixture,
    name: string,
    code: string,
    sampleTypeId: string | null,
    containerId: string | null = null,
    requiresSpecimen = true,
  ) =>
    dataSource.getRepository(LabTest).save({
      tenantId: fixture.tenant.id,
      departmentId: fixture.department.id,
      name,
      code,
      price: "100.00",
      requiresSpecimen,
      sampleTypeId,
      containerId,
      status: "ACTIVE" as const,
      version: 1,
    });

  let visitId: string;
  let serum: SampleType;
  let edta: SampleType;
  let redTop: Container;
  let cbc: LabTest;
  let lipid: LabTest;

  const registerPatientAndVisit = async (t: string) => {
    const patient = await request(httpServer(app))
      .post("/api/v1/patients")
      .set(auth(t))
      .send({ firstName: "Ramesh", lastName: "Kumar", gender: "MALE" })
      .expect(201);

    const visit = await request(httpServer(app))
      .post("/api/v1/visits")
      .set(auth(t))
      .send({ patientId: dataOf<{ id: string }>(patient).id })
      .expect(201);

    return dataOf<{ id: string }>(visit).id;
  };

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    token = await login(alpha);
    betaToken = await login(beta);

    serum = await seedSampleType(alpha, "Serum", "SER");
    edta = await seedSampleType(alpha, "EDTA Whole Blood", "EDTA");
    redTop = await seedContainer(alpha, "Red top", "RED");

    // Deliberately different sample types: one order should produce two
    // samples, which is the grouping rule under test.
    cbc = await seedTest(alpha, "Complete Blood Count", "CBC", edta.id);
    lipid = await seedTest(alpha, "Lipid Profile", "LIPID", serum.id, redTop.id);

    visitId = await registerPatientAndVisit(token);
  });

  const placeOrder = async (testIds: readonly string[], t: string = token): Promise<OrderRow> => {
    const response = await request(httpServer(app))
      .post("/api/v1/orders")
      .set(auth(t))
      .send({ visitId, items: testIds.map((testId) => ({ testId })) })
      .expect(201);
    return dataOf<OrderRow>(response);
  };

  const samplesOf = async (orderId: string, t: string = token): Promise<SampleRow[]> => {
    const response = await request(httpServer(app))
      .get(`/api/v1/orders/${orderId}/samples`)
      .set(auth(t))
      .expect(200);
    return dataOf<SampleRow[]>(response);
  };

  const eventsOf = async (sampleId: string, t: string = token): Promise<SampleEventRow[]> => {
    const response = await request(httpServer(app))
      .get(`/api/v1/samples/${sampleId}/events`)
      .set(auth(t))
      .expect(200);
    return dataOf<SampleEventRow[]>(response);
  };

  const act = async (
    sampleId: string,
    action: "collect" | "receive" | "reject",
    body: Record<string, unknown> = {},
    t: string = token,
    expectStatus = 200,
  ) => {
    const response = await request(httpServer(app))
      .post(`/api/v1/samples/${sampleId}/${action}`)
      .set(auth(t))
      .send(body)
      .expect(expectStatus);
    return response;
  };

  /** Walk a sample to COLLECTED, which most lifecycle tests start from. */
  const collected = async (sampleId: string) => {
    await act(sampleId, "collect");
    return sampleId;
  };

  describe("planning samples from an order", () => {
    it("creates one sample per distinct sample type", async () => {
      const order = await placeOrder([cbc.id, lipid.id]);
      const samples = await samplesOf(order.id);

      expect(samples).toHaveLength(2);
      expect(new Set(samples.map((sample) => sample.sampleTypeId))).toEqual(
        new Set([edta.id, serum.id]),
      );
      expect(samples.every((sample) => sample.status === "PENDING")).toBe(true);
    });

    it("draws two tests sharing a sample type into one sample", async () => {
      const esr = await seedTest(alpha, "ESR", "ESR", edta.id);
      const order = await placeOrder([cbc.id, esr.id]);

      const samples = await samplesOf(order.id);
      expect(samples).toHaveLength(1);
      expect(samples[0]?.items).toHaveLength(2);
    });

    it("takes the container from the test that names one", async () => {
      const order = await placeOrder([lipid.id]);
      const [sample] = await samplesOf(order.id);

      expect(sample?.containerId).toBe(redTop.id);
    });

    /**
     * Two tests can agree on the specimen type and still need separate
     * tubes, and the planner used to merge them.
     *
     * This is the defect behind the grouping rule in
     * `master-data/specimen-configuration.ts`. Keyed on the sample type
     * alone, a citrate coagulation test and an EDTA haematology test — both
     * "whole blood" — were planned into one tube carrying whichever
     * container the first of them happened to name. One of the two tests
     * then cannot be run, and nothing downstream says so: the sample has a
     * barcode, gets collected, gets received, and the entry sheet opens.
     */
    describe("the container is half of what decides the tube", () => {
      it("plans a tube each for two tests sharing a type and naming different containers", async () => {
        const lavender = await seedContainer(alpha, "Lavender top", "LAV");
        const citrate = await seedContainer(alpha, "Blue top", "BLUE");

        const hb = await seedTest(alpha, "Haemoglobin", "HB", edta.id, lavender.id);
        const pt = await seedTest(alpha, "Prothrombin Time", "PT", edta.id, citrate.id);

        const order = await placeOrder([hb.id, pt.id]);
        const samples = await samplesOf(order.id);

        expect(samples).toHaveLength(2);
        expect(samples.every((sample) => sample.sampleTypeId === edta.id)).toBe(true);
        expect(new Set(samples.map((sample) => sample.containerId))).toEqual(
          new Set([lavender.id, citrate.id]),
        );
        // One test each, so neither tube claims to carry the other's.
        expect(samples.every((sample) => sample.items?.length === 1)).toBe(true);
      });

      it("lets a test naming no container join the one its type does name", async () => {
        // A null container is "unspecified", not "a different tube". Keying
        // strictly on the pair would over-draw in the ordinary case, where
        // only some of a laboratory's tests have had a container set.
        const lavender = await seedContainer(alpha, "Lavender top", "LAV");
        const hb = await seedTest(alpha, "Haemoglobin", "HB", edta.id, lavender.id);

        const order = await placeOrder([cbc.id, hb.id]);
        const samples = await samplesOf(order.id);

        expect(samples).toHaveLength(1);
        expect(samples[0]?.containerId).toBe(lavender.id);
        expect(samples[0]?.items).toHaveLength(2);
      });

      it("gives an unspecified test its own tube when its type names two containers", async () => {
        // Nothing can decide which of the two tubes an unspecified test
        // belongs in, so it is drawn separately and the laboratory can see
        // that it needs configuring.
        const lavender = await seedContainer(alpha, "Lavender top", "LAV");
        const citrate = await seedContainer(alpha, "Blue top", "BLUE");

        const hb = await seedTest(alpha, "Haemoglobin", "HB", edta.id, lavender.id);
        const pt = await seedTest(alpha, "Prothrombin Time", "PT", edta.id, citrate.id);

        const order = await placeOrder([hb.id, pt.id, cbc.id]);
        const samples = await samplesOf(order.id);

        expect(samples).toHaveLength(3);
        expect(samples.filter((sample) => sample.containerId === null)).toHaveLength(1);
      });

      it("does not hang a line needing a different container off a pending tube", async () => {
        // A pending tube already has a barcode, and its label carries the
        // container — so the planner must not quietly rewrite it, and must
        // not attach a line the tube cannot serve. Over-drawing is the safe
        // failure: a redundant tube can be rejected, two mixed tests cannot
        // be un-mixed.
        const lavender = await seedContainer(alpha, "Lavender top", "LAV");
        const citrate = await seedContainer(alpha, "Blue top", "BLUE");

        const hb = await seedTest(alpha, "Haemoglobin", "HB", edta.id, lavender.id);
        const pt = await seedTest(alpha, "Prothrombin Time", "PT", edta.id, citrate.id);

        const order = await placeOrder([hb.id]);
        const first = await samplesOf(order.id);
        expect(first).toHaveLength(1);
        expect(first[0]?.containerId).toBe(lavender.id);

        await request(httpServer(app))
          .post(`/api/v1/orders/${order.id}/items`)
          .set(auth(token))
          .send({ items: [{ testId: pt.id }] })
          .expect(201);

        const samples = await samplesOf(order.id);
        expect(samples).toHaveLength(2);
        // And the original tube was not relabelled.
        const original = samples.find((sample) => sample.id === first[0]?.id);
        expect(original?.containerId).toBe(lavender.id);
        expect(original?.items).toHaveLength(1);
      });

      it("still shares one tube when both the type and the container agree", async () => {
        const lavender = await seedContainer(alpha, "Lavender top", "LAV");
        const hb = await seedTest(alpha, "Haemoglobin", "HB", edta.id, lavender.id);
        const plt = await seedTest(alpha, "Platelet Count", "PLT", edta.id, lavender.id);

        const order = await placeOrder([hb.id, plt.id]);
        const samples = await samplesOf(order.id);

        expect(samples).toHaveLength(1);
        expect(samples[0]?.items).toHaveLength(2);
      });
    });

    it("skips a test configured as needing no specimen", async () => {
      // Declared, not inferred: `requires_specimen = false`.
      const consult = await seedTest(alpha, "Consultation", "CONS", null, null, false);
      const order = await placeOrder([consult.id]);

      expect(await samplesOf(order.id)).toHaveLength(0);
    });

    it("refuses an order whose test needs a specimen and names none", async () => {
      // The hole this closes. Before `requires_specimen`, this planned no
      // sample and said nothing: nothing was drawn, nothing was received,
      // and a result could still be entered.
      const cpk = await seedTest(alpha, "CPK", "CPK", null);

      const refused = await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ testId: cpk.id }] })
        .expect(409);

      expect((refused.body as { error: { message: string } }).error.message).toContain("CPK");
      expect((refused.body as { error: { message: string } }).error.message).toContain(
        "specimen type",
      );
    });

    it("names every unconfigured test in one refusal", async () => {
      const cpk = await seedTest(alpha, "CPK", "CPK", null);
      const aptt = await seedTest(alpha, "APTT", "APTT", null);

      const refused = await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ testId: cpk.id }, { testId: aptt.id }, { testId: cbc.id }] })
        .expect(409);

      const { message } = (refused.body as { error: { message: string } }).error;
      // Both of them, from one attempt — the import's rule applied here.
      expect(message).toContain("APTT");
      expect(message).toContain("CPK");
      // And not the configured one.
      expect(message).not.toContain("Complete Blood Count");
    });

    it("writes no order at all when one of its tests is unconfigured", async () => {
      const cpk = await seedTest(alpha, "CPK", "CPK", null);

      await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId, items: [{ testId: cbc.id }, { testId: cpk.id }] })
        .expect(409);

      // No partial plan, and no partial order: the refusal happens inside
      // the transaction that would have written both.
      const orders = (
        await request(httpServer(app))
          .get("/api/v1/orders")
          .query({ visitId })
          .set(auth(token))
          .expect(200)
      ).body as { data: unknown[] };

      expect(orders.data).toHaveLength(0);
    });

    it("inherits the branch from the order rather than accepting one", async () => {
      const order = await placeOrder([cbc.id]);
      const [sample] = await samplesOf(order.id);

      expect(sample?.branchId).toBe(alpha.branch.id);
      expect(sample?.orderId).toBe(order.id);
    });

    it("assigns a server-side barcode, unique within the tenant", async () => {
      const first = await placeOrder([cbc.id, lipid.id]);
      const second = await placeOrder([cbc.id]);

      const barcodes = [...(await samplesOf(first.id)), ...(await samplesOf(second.id))].map(
        (sample) => sample.barcode,
      );

      expect(barcodes).toHaveLength(3);
      expect(new Set(barcodes).size).toBe(3);
      for (const barcode of barcodes) expect(barcode).toMatch(/^S-\d{4}-\d{6}$/);
    });

    it("does not collide when two orders are placed concurrently", async () => {
      const [first, second] = await Promise.all([placeOrder([cbc.id]), placeOrder([lipid.id])]);

      const barcodes = [...(await samplesOf(first.id)), ...(await samplesOf(second.id))].map(
        (sample) => sample.barcode,
      );

      expect(new Set(barcodes).size).toBe(2);
    });

    it("plans a further sample when a test needing a new type is added", async () => {
      const order = await placeOrder([cbc.id]);
      expect(await samplesOf(order.id)).toHaveLength(1);

      await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/items`)
        .set(auth(token))
        .send({ items: [{ testId: lipid.id }] })
        .expect(201);

      const samples = await samplesOf(order.id);
      expect(samples).toHaveLength(2);
    });

    it("does not plan a second sample for a test that already has one", async () => {
      const esr = await seedTest(alpha, "ESR", "ESR", edta.id);
      const order = await placeOrder([cbc.id]);

      await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/items`)
        .set(auth(token))
        .send({ items: [{ testId: esr.id }] })
        .expect(201);

      // Same sample type, so the existing tube carries both tests.
      const samples = await samplesOf(order.id);
      expect(samples).toHaveLength(1);
      expect(samples[0]?.items).toHaveLength(2);
    });

    it("orders the order's samples stably, despite an identical created_at", async () => {
      // `now()` is transaction time, so both samples planned for one order
      // carry the same `created_at` to the microsecond. Without a
      // tiebreaker the rows come back in whatever order PostgreSQL feels
      // like, which on the paginated worklist would put a row on two pages
      // or none.
      const order = await placeOrder([cbc.id, lipid.id]);

      const first = (await samplesOf(order.id)).map((sample) => sample.barcode);
      const second = (await samplesOf(order.id)).map((sample) => sample.barcode);
      const third = (await samplesOf(order.id)).map((sample) => sample.barcode);

      expect(second).toEqual(first);
      expect(third).toEqual(first);
      expect([...first]).toEqual([...first].sort());
    });

    it("records a CREATED event for every planned sample", async () => {
      const order = await placeOrder([cbc.id]);
      const [sample] = await samplesOf(order.id);

      const events = await eventsOf(sample?.id ?? "");
      expect(events).toHaveLength(1);
      expect(events[0]?.eventType).toBe("CREATED");
      expect(events[0]?.performedBy).toBe(alpha.user.id);
    });
  });

  describe("the lifecycle", () => {
    let sampleId: string;

    beforeEach(async () => {
      const order = await placeOrder([cbc.id]);
      const [sample] = await samplesOf(order.id);
      sampleId = sample?.id ?? "";
    });

    it("moves PENDING to COLLECTED and stamps the time", async () => {
      const response = await act(sampleId, "collect");
      const sample = dataOf<SampleRow>(response);

      expect(sample.status).toBe("COLLECTED");
      expect(sample.collectedAt).not.toBeNull();
      expect(sample.receivedAt).toBeNull();
    });

    it("moves COLLECTED to RECEIVED", async () => {
      await collected(sampleId);
      const response = await act(sampleId, "receive");
      const sample = dataOf<SampleRow>(response);

      expect(sample.status).toBe("RECEIVED");
      expect(sample.receivedAt).not.toBeNull();
      // The collection time survives reception.
      expect(sample.collectedAt).not.toBeNull();
    });

    it("refuses to receive a sample nobody has collected", async () => {
      const response = await act(sampleId, "receive", {}, token, 400);

      expect(errorOf(response).message).toMatch(/pending sample cannot be marked received/i);
    });

    it("refuses to collect the same sample twice", async () => {
      await collected(sampleId);
      const response = await act(sampleId, "collect", {}, token, 400);

      expect(errorOf(response).message).toMatch(/collected sample cannot be marked collected/i);
    });

    it("appends an event per transition, naming who did it", async () => {
      await collected(sampleId);
      await act(sampleId, "receive");

      const events = await eventsOf(sampleId);
      expect(events.map((event) => event.eventType)).toEqual(["CREATED", "COLLECTED", "RECEIVED"]);
      expect(events.every((event) => event.performedBy === alpha.user.id)).toBe(true);
    });

    it("names the performer without leaking their password hash", async () => {
      await collected(sampleId);

      const events = await eventsOf(sampleId);
      const performer = events[1]?.performer;

      expect(performer?.name).toBe(alpha.user.name);
      expect(performer).not.toHaveProperty("passwordHash");
    });

    it("honours a client-supplied event time", async () => {
      // What a synchronising device sends: the collection happened while it
      // was offline, so `eventTime` predates the request by months.
      const when = "2026-01-02T03:04:05.000Z";
      await act(sampleId, "collect", { eventTime: when });

      const events = await eventsOf(sampleId);
      const collection = events.find((event) => event.eventType === "COLLECTED");

      expect(new Date(collection?.eventTime ?? "").toISOString()).toBe(when);
      // And the timeline is ordered by when things happened, not by when the
      // server heard about them — so a backdated event sorts ahead of the
      // CREATED one it logically follows.
      expect(events[0]?.eventType).toBe("COLLECTED");
    });

    it("answers a replayed event with the sample, and records it once", async () => {
      const eventId = "11111111-1111-4111-8111-111111111111";
      await act(sampleId, "collect", { id: eventId });

      // The first answer was lost, so the device sends the same event again —
      // even after a colleague has moved the tube on.
      const replayed = await act(sampleId, "collect", { id: eventId });
      expect(dataOf<SampleRow>(replayed).status).toBe("COLLECTED");
      await act(sampleId, "receive");
      const later = await act(sampleId, "collect", { id: eventId });
      expect(dataOf<SampleRow>(later).status).toBe("RECEIVED");

      // The same id for a different step is not a replay.
      await act(sampleId, "reject", { id: eventId, reason: "Clotted" }, token, 409);

      const events = await eventsOf(sampleId);
      expect(events.filter((event) => event.id === eventId)).toHaveLength(1);
    });

    it("moves only the received sample's lines to IN_PROGRESS", async () => {
      // Two specimens, one received: the order is being worked, but the
      // test still waiting for its tube must not claim to be.
      const order = await placeOrder([cbc.id, lipid.id]);
      const samples = await samplesOf(order.id);

      await act(samples[0]?.id ?? "", "collect");
      await act(samples[0]?.id ?? "", "receive");

      const response = await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}`)
        .set(auth(token))
        .expect(200);
      const reloaded = dataOf<OrderRow>(response);

      const receivedItemIds = new Set((samples[0]?.items ?? []).map((item) => item.orderItemId));
      const lines = reloaded.items.filter((item) => item.testId !== null);

      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines) {
        expect(line.status).toBe(receivedItemIds.has(line.id) ? "IN_PROGRESS" : "PENDING");
      }
    });

    it("leaves a cancelled line cancelled when its order starts", async () => {
      const order = await placeOrder([cbc.id, lipid.id]);
      const samples = await samplesOf(order.id);

      const doomed = (samples[0]?.items ?? [])[0]?.orderItemId ?? "";
      await request(httpServer(app))
        .put(`/api/v1/orders/${order.id}/items/${doomed}/status`)
        .set(auth(token))
        .send({ status: "CANCELLED" })
        .expect(200);

      await act(samples[0]?.id ?? "", "collect");
      await act(samples[0]?.id ?? "", "receive");

      const response = await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}`)
        .set(auth(token))
        .expect(200);

      const line = dataOf<OrderRow>(response).items.find((item) => item.id === doomed);
      expect(line?.status).toBe("CANCELLED");
    });

    it("moves the order to IN_PROGRESS when the first sample is received", async () => {
      const order = await placeOrder([cbc.id, lipid.id]);
      const samples = await samplesOf(order.id);

      const before = await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}`)
        .set(auth(token))
        .expect(200);
      expect(dataOf<OrderRow>(before).status).toBe("CONFIRMED");

      await act(samples[0]?.id ?? "", "collect");
      await act(samples[0]?.id ?? "", "receive");

      const after = await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}`)
        .set(auth(token))
        .expect(200);
      expect(dataOf<OrderRow>(after).status).toBe("IN_PROGRESS");
    });
  });

  describe("rejection and recollection", () => {
    let orderId: string;
    let sampleId: string;

    beforeEach(async () => {
      const order = await placeOrder([cbc.id]);
      orderId = order.id;
      const [sample] = await samplesOf(order.id);
      sampleId = await collected(sample?.id ?? "");
    });

    it("records the reason and the time", async () => {
      const response = await act(sampleId, "reject", { reason: "Haemolysed" });
      const sample = dataOf<SampleRow>(response);

      expect(sample.status).toBe("REJECTED");
      expect(sample.rejectionReason).toBe("Haemolysed");
      expect(sample.rejectedAt).not.toBeNull();
    });

    it("refuses a rejection with no reason", async () => {
      await act(sampleId, "reject", {}, token, 400);
    });

    it("leaves no replacement unless one is asked for", async () => {
      await act(sampleId, "reject", { reason: "Clotted" });

      const samples = await samplesOf(orderId);
      expect(samples).toHaveLength(1);
      expect(samples[0]?.status).toBe("REJECTED");
    });

    it("draws a replacement carrying the same tests, linked back", async () => {
      await act(sampleId, "reject", { reason: "Clotted", recollect: true });

      const samples = await samplesOf(orderId);
      expect(samples).toHaveLength(2);

      const rejected = samples.find((sample) => sample.status === "REJECTED");
      const replacement = samples.find((sample) => sample.status === "PENDING");

      expect(replacement?.replacesSampleId).toBe(rejected?.id);
      expect(replacement?.sampleTypeId).toBe(rejected?.sampleTypeId);
      expect(replacement?.barcode).not.toBe(rejected?.barcode);
      // The rejected sample keeps its own links — that is the whole point of
      // the join table.
      expect(rejected?.items).toHaveLength(1);
      expect(replacement?.items).toHaveLength(1);
    });

    it("does not re-plan a sample for a test that already has a live replacement", async () => {
      await act(sampleId, "reject", { reason: "Clotted", recollect: true });

      // Touching the order runs planning again; it must be a no-op.
      await request(httpServer(app))
        .patch(`/api/v1/orders/${orderId}`)
        .set(auth(token))
        .send({ priority: "URGENT" })
        .expect(200);

      expect(await samplesOf(orderId)).toHaveLength(2);
    });

    it("is terminal — a rejected sample cannot be collected again", async () => {
      await act(sampleId, "reject", { reason: "Clotted" });
      await act(sampleId, "collect", {}, token, 400);
    });
  });

  describe("the order can no longer disown a drawn specimen", () => {
    it("refuses to cancel an order line whose sample is collected", async () => {
      const order = await placeOrder([cbc.id]);
      const [sample] = await samplesOf(order.id);
      await collected(sample?.id ?? "");

      const line = order.items.find((item) => item.testId === cbc.id);
      const response = await request(httpServer(app))
        .put(`/api/v1/orders/${order.id}/items/${line?.id ?? ""}/status`)
        .set(auth(token))
        .send({ status: "CANCELLED" })
        .expect(409);

      expect(errorOf(response).message).toMatch(/already been collected/i);
    });

    it("allows cancelling a line whose sample is still pending", async () => {
      const order = await placeOrder([cbc.id, lipid.id]);
      const line = order.items.find((item) => item.testId === cbc.id);

      await request(httpServer(app))
        .put(`/api/v1/orders/${order.id}/items/${line?.id ?? ""}/status`)
        .set(auth(token))
        .send({ status: "CANCELLED" })
        .expect(200);
    });
  });

  describe("a withdrawn order", () => {
    it("takes its outstanding samples off the collection worklist", async () => {
      const order = await placeOrder([cbc.id]);

      const before = await request(httpServer(app))
        .get("/api/v1/samples")
        .query({ status: "OUTSTANDING" })
        .set(auth(token))
        .expect(200);
      expect(dataOf<SampleRow[]>(before)).toHaveLength(1);

      await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set(auth(token))
        .expect(200);

      const after = await request(httpServer(app))
        .get("/api/v1/samples")
        .query({ status: "OUTSTANDING" })
        .set(auth(token))
        .expect(200);
      expect(dataOf<SampleRow[]>(after)).toHaveLength(0);
    });

    it("keeps them visible as a record under an explicit status", async () => {
      const order = await placeOrder([cbc.id]);
      await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set(auth(token))
        .expect(200);

      const response = await request(httpServer(app))
        .get("/api/v1/samples")
        .query({ status: "ALL" })
        .set(auth(token))
        .expect(200);

      expect(dataOf<SampleRow[]>(response)).toHaveLength(1);
    });

    it("refuses to collect one of its samples", async () => {
      const order = await placeOrder([cbc.id]);
      const [sample] = await samplesOf(order.id);

      await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set(auth(token))
        .expect(200);

      const response = await act(sample?.id ?? "", "collect", {}, token, 409);
      expect(errorOf(response).message).toMatch(/cancelled/i);
    });

    it("still allows an already-drawn sample to be rejected", async () => {
      const order = await placeOrder([cbc.id]);
      const [sample] = await samplesOf(order.id);
      await collected(sample?.id ?? "");

      await request(httpServer(app))
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set(auth(token))
        .expect(200);

      // The tube exists and has to be accounted for however the order ended.
      await act(sample?.id ?? "", "reject", { reason: "Order withdrawn" });
    });
  });

  describe("tenant isolation", () => {
    it("another laboratory's sample is 404, never 403", async () => {
      const order = await placeOrder([cbc.id]);
      const [sample] = await samplesOf(order.id);

      await request(httpServer(app))
        .get(`/api/v1/samples/${sample?.id ?? ""}`)
        .set(auth(betaToken))
        .expect(404);
    });

    it("another laboratory cannot collect it either", async () => {
      const order = await placeOrder([cbc.id]);
      const [sample] = await samplesOf(order.id);

      await act(sample?.id ?? "", "collect", {}, betaToken, 404);
    });

    it("another laboratory's order yields 404 rather than an empty list", async () => {
      const order = await placeOrder([cbc.id]);

      await request(httpServer(app))
        .get(`/api/v1/orders/${order.id}/samples`)
        .set(auth(betaToken))
        .expect(404);
    });

    it("the list never reaches beyond the caller's laboratory", async () => {
      await placeOrder([cbc.id]);

      const response = await request(httpServer(app))
        .get("/api/v1/samples")
        .set(auth(betaToken))
        .expect(200);

      expect(dataOf<SampleRow[]>(response)).toHaveLength(0);
    });
  });

  describe("authorisation", () => {
    /** A laboratory whose user holds only the named permissions. */
    const restricted = async (code: string, permissions: readonly string[]) => {
      const fixture = await seedTenant(dataSource, passwords, code, permissions);
      return { fixture, token: await login(fixture) };
    };

    it("refuses a caller without sample:read", async () => {
      const { token: readless } = await restricted("GAMMA", ["order:read"]);

      await request(httpServer(app)).get("/api/v1/samples").set(auth(readless)).expect(403);
    });

    it("refuses a caller without sample:collect", async () => {
      const order = await placeOrder([cbc.id]);
      const [sample] = await samplesOf(order.id);

      const { token: readonlyToken } = await restricted("DELTA", ["sample:read"]);
      await act(sample?.id ?? "", "collect", {}, readonlyToken, 403);
    });

    it("separates receiving from rejecting", async () => {
      const order = await placeOrder([cbc.id]);
      const [sample] = await samplesOf(order.id);
      await collected(sample?.id ?? "");

      const { token: receiverToken } = await restricted("EPSILON", [
        "sample:read",
        "sample:receive",
      ]);

      await act(sample?.id ?? "", "reject", { reason: "Clotted" }, receiverToken, 403);
    });
  });

  describe("the worklist", () => {
    it("filters by status and searches by barcode", async () => {
      const order = await placeOrder([cbc.id, lipid.id]);
      const samples = await samplesOf(order.id);
      await collected(samples[0]?.id ?? "");

      const pending = await request(httpServer(app))
        .get("/api/v1/samples")
        .query({ status: "PENDING" })
        .set(auth(token))
        .expect(200);
      expect(dataOf<SampleRow[]>(pending)).toHaveLength(1);

      const byBarcode = await request(httpServer(app))
        .get("/api/v1/samples")
        .query({ search: samples[0]?.barcode ?? "" })
        .set(auth(token))
        .expect(200);
      const found = dataOf<SampleRow[]>(byBarcode);
      expect(found).toHaveLength(1);
      expect(found[0]?.id).toBe(samples[0]?.id);
    });

    /**
     * What `from`/`to` actually bound, and what they cannot.
     *
     * The collection screen used to default this range to today, which hid
     * a tube ordered yesterday evening and drawn this morning. These cases
     * pin the semantics the fix relies on: the filter is the day the
     * specimen was **planned** — `samples.created_at`, stamped inside the
     * transaction that wrote the order — and there is no column saying when
     * a specimen is *due*, so "outstanding" cannot be a date question.
     */
    it("bounds the dates on the day the specimen was planned, not on today", async () => {
      const order = await placeOrder([cbc.id]);
      const planned = (await samplesOf(order.id))[0];

      // Back-date the planning by a day. `created_at` is set by the insert,
      // so a test cannot ask for one — and this is the whole of what the
      // screen's old default was filtering on.
      await dataSource.query(
        `UPDATE "samples" SET "created_at" = now() - interval '1 day' WHERE "id" = $1`,
        [planned?.id],
      );

      const outstanding = await request(httpServer(app))
        .get("/api/v1/samples")
        .query({ status: "OUTSTANDING" })
        .set(auth(token))
        .expect(200);
      expect(dataOf<SampleRow[]>(outstanding).map((row) => row.id)).toContain(planned?.id);

      const today = new Date().toISOString().slice(0, 10);
      const fromToday = await request(httpServer(app))
        .get("/api/v1/samples")
        .query({ status: "OUTSTANDING", from: today, to: today })
        .set(auth(token))
        .expect(200);
      // Still outstanding, still waiting to be drawn — and absent. This is
      // the row the collection room could not see.
      expect(dataOf<SampleRow[]>(fromToday)).toHaveLength(0);

      const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const fromYesterday = await request(httpServer(app))
        .get("/api/v1/samples")
        .query({ status: "OUTSTANDING", from: yesterday, to: yesterday })
        .set(auth(token))
        .expect(200);
      expect(dataOf<SampleRow[]>(fromYesterday).map((row) => row.id)).toContain(planned?.id);
    });

    it("counts the same specimens the dashboard does, which bounds no date", async () => {
      // `DashboardService.samplesSection` counts every PENDING and
      // COLLECTED specimen on a live order with no date bound, and the tile
      // links to this list. Unbounded, the two agree.
      const order = await placeOrder([cbc.id, lipid.id]);
      const planned = await samplesOf(order.id);
      await collected(planned[0]?.id ?? "");
      await dataSource.query(`UPDATE "samples" SET "created_at" = now() - interval '2 days'`);

      const outstanding = await request(httpServer(app))
        .get("/api/v1/samples")
        .query({ status: "OUTSTANDING" })
        .set(auth(token))
        .expect(200);

      expect(dataOf<SampleRow[]>(outstanding)).toHaveLength(2);

      const dashboard = await request(httpServer(app))
        .get("/api/v1/dashboard")
        .set(auth(token))
        .expect(200);
      const samples = dataOf<{
        samples: { awaitingCollection: number; awaitingReception: number };
      }>(dashboard).samples;
      expect(samples.awaitingCollection + samples.awaitingReception).toBe(2);
    });

    it("is empty for a member with no branch access", async () => {
      await placeOrder([cbc.id]);

      // Strip the branch grant; tenant membership alone is not access to a
      // location (docs/MULTI_TENANCY.md §11).
      await dataSource.query(`DELETE FROM "branch_memberships" WHERE "tenant_id" = $1`, [
        alpha.tenant.id,
      ]);
      const fresh = await login(alpha);

      const response = await request(httpServer(app))
        .get("/api/v1/samples")
        .set(auth(fresh))
        .expect(200);

      expect(dataOf<SampleRow[]>(response)).toHaveLength(0);
    });
  });
});
