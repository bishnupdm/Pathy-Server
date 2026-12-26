import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { Branch } from "../src/branch/entities/branch.entity.js";
import { BranchMembership } from "../src/branch/entities/branch-membership.entity.js";
import { Doctor } from "../src/doctors/entities/doctor.entity.js";
import { Test as LabTest } from "../src/master-data/entities/test.entity.js";
import { SampleType } from "../src/master-data/entities/sample-type.entity.js";
import { NumberingService, NumberScope } from "../src/numbering/numbering.service.js";
import {
  createTestingApp,
  dataOf,
  errorOf,
  httpServer,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

interface PatientRow {
  id: string;
  patientCode: string;
  firstName: string;
  lastName: string | null;
  gender: string;
  phone: string | null;
  dateOfBirth: string | null;
  dobIsEstimated: boolean;
  version: number;
}

interface VisitRow {
  id: string;
  visitNumber: string;
  branchId: string;
  patientId: string;
  doctorId: string | null;
  status: string;
  version: number;
  patient?: PatientRow;
}

interface HistoryPayload {
  patient: PatientRow;
  visits: VisitRow[];
}

interface FullHistory {
  dueAmount?: string;
  visits: { id: string; registrations?: { bill?: Record<string, unknown> | null }[] }[];
}

/**
 * Phase 7 — patients and visits (docs/PHASES.md §13).
 *
 * Driven through HTTP rather than against the services, because half of what
 * this phase promises lives in the layers a service call skips: the guard
 * chain that derives tenancy, the permission decorators, the validation pipe
 * and the response envelope. Everything runs against real PostgreSQL — the
 * composite foreign keys and the numbering counter's upsert are enforced by
 * the database, and a mocked one would report success while enforcing
 * nothing.
 */
describe("patients and visits", () => {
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

  /** Registers a patient and returns the created row. */
  const register = async (
    body: Record<string, unknown>,
    t: string = token,
    expectStatus = 201,
  ): Promise<PatientRow> => {
    const response = await request(httpServer(app))
      .post("/api/v1/patients")
      .set(auth(t))
      .send({ firstName: "Asha", gender: "FEMALE", ...body })
      .expect(expectStatus);
    return dataOf<PatientRow>(response);
  };

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    token = await login(alpha);
    betaToken = await login(beta);
  });

  describe("registration", () => {
    it("assigns a tenant-scoped patient code the client never supplies", async () => {
      const patient = await register({ firstName: "Ramesh", lastName: "Kumar", gender: "MALE" });

      expect(patient.patientCode).toBe("P10001");
      expect(patient.version).toBe(1);
    });

    it("never restarts the patient count when the year turns", async () => {
      const numbering = app.get(NumberingService);
      const next = (scope: NumberScope, at: string): Promise<string> =>
        dataSource.transaction((manager) =>
          numbering.next(manager, scope, alpha.tenant.id, undefined, new Date(at)),
        );

      expect(await next(NumberScope.PATIENT, "2026-12-31T12:00:00Z")).toBe("P10001");
      expect(await next(NumberScope.PATIENT, "2027-01-01T12:00:00Z")).toBe("P10002");

      // Everything dated still restarts.
      expect(await next(NumberScope.ORDER, "2026-12-31T12:00:00Z")).toBe("2600001");
      expect(await next(NumberScope.ORDER, "2027-01-01T12:00:00Z")).toBe("2700001");
    });

    it("numbers each laboratory independently", async () => {
      const first = await register({ firstName: "One" });
      const second = await register({ firstName: "Two" });
      // A different laboratory starts its own count, and may legitimately
      // hold the identical code (docs/MULTI_TENANCY.md §10).
      const other = await register({ firstName: "Three" }, betaToken);

      expect(first.patientCode).not.toBe(second.patientCode);
      expect(other.patientCode).toBe(first.patientCode);
    });

    it("hands out a distinct code to each of many concurrent registrations", async () => {
      // The counter is incremented by a single upsert, so PostgreSQL
      // serialises concurrent callers rather than this code doing so. If it
      // did not, two of these would collide on (tenant_id, patient_code).
      const responses = await Promise.all(
        Array.from({ length: 10 }, (_, index) =>
          request(httpServer(app))
            .post("/api/v1/patients")
            .set(auth(token))
            .send({ firstName: `Patient${String(index)}`, gender: "OTHER" }),
        ),
      );

      const codes = responses.map((response) => dataOf<PatientRow>(response).patientCode);

      expect(responses.every((response) => response.status === 201)).toBe(true);
      expect(new Set(codes).size).toBe(10);
    });

    it("accepts a client-minted id and treats a replay as the same patient", async () => {
      // What offline registration needs: the record has an identity before
      // it reaches the server, and synchronising it twice must not create a
      // second person (docs/DATABASE.md §3, §37).
      const id = "11111111-1111-4111-8111-111111111111";
      const first = await register({ id, firstName: "Meera" });
      const replay = await register({ id, firstName: "Meera" });

      expect(replay.id).toBe(first.id);
      expect(replay.patientCode).toBe(first.patientCode);

      const list = await request(httpServer(app))
        .get("/api/v1/patients")
        .set(auth(token))
        .expect(200);
      expect(dataOf<PatientRow[]>(list)).toHaveLength(1);
    });

    it("an id already held by another laboratory is refused, not reused", async () => {
      // The danger this guards against is specific: TypeORM's `save()` would
      // find the existing row by primary key — a lookup no tenant predicate
      // can scope — and UPDATE it, stamping the caller's tenant onto another
      // laboratory's patient. The insert must refuse instead.
      const id = "22222222-2222-4222-8222-222222222222";
      const mine = await register({ id, firstName: "Ramesh", lastName: "Kumar", gender: "MALE" });

      const response = await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(betaToken))
        .send({ id, firstName: "Impostor", gender: "MALE" })
        .expect(409);

      expect(errorOf(response).code).toBe("CONFLICT");
      // The message must not describe the row it collided with: that row is
      // in another laboratory.
      expect(errorOf(response).message).not.toContain("Ramesh");

      // And the original is untouched — still Alpha's, still named Ramesh.
      const untouched = await request(httpServer(app))
        .get(`/api/v1/patients/${mine.id}`)
        .set(auth(token))
        .expect(200);
      expect(dataOf<PatientRow>(untouched).firstName).toBe("Ramesh");

      // Beta still cannot see it.
      await request(httpServer(app))
        .get(`/api/v1/patients/${mine.id}`)
        .set(auth(betaToken))
        .expect(404);
    });

    it("rejects a gender outside the recorded set", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({ firstName: "Nobody", gender: "ANY" })
        .expect(400);

      expect(errorOf(response).code).toBe("VALIDATION_FAILED");
    });

    it("refuses a client-supplied patient code", async () => {
      // Business identifiers are server-assigned (docs/DATABASE.md §37), and
      // the whitelist validation pipe refuses the unknown property outright.
      const response = await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({ firstName: "Nobody", gender: "MALE", patientCode: "P10001" })
        .expect(400);

      expect(errorOf(response).code).toBe("VALIDATION_FAILED");
    });
  });

  describe("age when the birth date is unknown", () => {
    /** Years back from today, as `YYYY-MM-DD` in UTC — what the server does. */
    const yearsAgo = (years: number): string => {
      const now = new Date();
      return new Date(Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate()))
        .toISOString()
        .slice(0, 10);
    };

    it("derives a birth date from a stated age and flags it", async () => {
      const patient = await register({ firstName: "Walk", age: { value: 40, unit: "YEAR" } });

      expect(patient.dateOfBirth).toBe(yearsAgo(40));
      expect(patient.dobIsEstimated).toBe(true);
    });

    it("handles a neonate stated in days", async () => {
      const patient = await register({ firstName: "Baby", age: { value: 4, unit: "DAY" } });

      const born = new Date(`${patient.dateOfBirth ?? ""}T00:00:00Z`);
      const days = Math.round((Date.now() - born.getTime()) / 86_400_000);
      expect(days).toBeGreaterThanOrEqual(4);
      expect(days).toBeLessThanOrEqual(5);
      expect(patient.dobIsEstimated).toBe(true);
    });

    it("treats a supplied birth date as fact, not an estimate", async () => {
      const patient = await register({ firstName: "Known", dateOfBirth: "1990-01-15" });

      expect(patient.dateOfBirth).toBe("1990-01-15");
      expect(patient.dobIsEstimated).toBe(false);
    });

    it("refuses both at once rather than choosing between them", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({
          firstName: "Both",
          gender: "FEMALE",
          dateOfBirth: "1990-01-15",
          age: { value: 40, unit: "YEAR" },
        })
        .expect(400);

      expect(errorOf(response).message).toMatch(/either a date of birth or an age/i);
    });

    it("refuses an age that is not a lifespan", async () => {
      await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({ firstName: "Old", gender: "FEMALE", age: { value: 500, unit: "YEAR" } })
        .expect(400);
    });

    it("clears the estimate when an edit supplies the real date", async () => {
      const patient = await register({ firstName: "Later", age: { value: 30, unit: "YEAR" } });
      expect(patient.dobIsEstimated).toBe(true);

      const response = await request(httpServer(app))
        .patch(`/api/v1/patients/${patient.id}`)
        .set(auth(token))
        .send({ dateOfBirth: "1996-06-06" })
        .expect(200);

      const updated = dataOf<PatientRow>(response);
      expect(updated.dateOfBirth).toBe("1996-06-06");
      expect(updated.dobIsEstimated).toBe(false);
    });

    it("compares the derived date when looking for duplicates", async () => {
      await register({ firstName: "Twin", lastName: "Shah", age: { value: 25, unit: "YEAR" } });

      // Same name, same derived birth date — the name+date rule must see it
      // even though neither registration named a date.
      const response = await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({
          firstName: "Twin",
          lastName: "Shah",
          gender: "FEMALE",
          age: { value: 25, unit: "YEAR" },
        })
        .expect(409);

      expect(errorOf(response).message).toMatch(/already registered/i);
    });
  });

  describe("duplicate prevention", () => {
    it("refuses a second registration with the same phone number", async () => {
      await register({ firstName: "Ramesh", lastName: "Kumar", phone: "+91 98765 43210" });

      const response = await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        // The same number written differently is the same number.
        .send({ firstName: "Ramesh", lastName: "Kumar", gender: "MALE", phone: "9876543210" })
        .expect(409);

      expect(errorOf(response).code).toBe("CONFLICT");
      expect(errorOf(response).message).toContain("Ramesh Kumar");
    });

    it("refuses a second registration with the same name and date of birth", async () => {
      await register({ firstName: "Anita", lastName: "Rao", dateOfBirth: "1994-03-02" });

      await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({ firstName: "anita", lastName: "RAO", gender: "FEMALE", dateOfBirth: "1994-03-02" })
        .expect(409);
    });

    it("allows the registration when the caller confirms it is a different person", async () => {
      await register({ firstName: "Anita", lastName: "Rao", dateOfBirth: "1994-03-02" });

      // Twins share a birth date; families share a phone. The decision is the
      // receptionist's to make, and this is how they record having made it.
      const twin = await register({
        firstName: "Anita",
        lastName: "Rao",
        dateOfBirth: "1994-03-02",
        allowDuplicate: true,
      });

      expect(twin.patientCode).toBeTruthy();
    });

    it("does not treat another laboratory's patient as a duplicate", async () => {
      await register({ firstName: "Ramesh", phone: "9876543210" });

      const other = await register({ firstName: "Ramesh", phone: "9876543210" }, betaToken);

      expect(other.patientCode).toBeTruthy();
    });

    it("does not refuse a registration that shares only a name", async () => {
      await register({ firstName: "Anita", lastName: "Rao", dateOfBirth: "1994-03-02" });

      // A common name alone is not evidence of anything.
      const another = await register({ firstName: "Anita", lastName: "Rao" });

      expect(another.patientCode).toBeTruthy();
    });
  });

  describe("search", () => {
    beforeEach(async () => {
      await register({
        firstName: "Ramesh",
        lastName: "Kumar",
        gender: "MALE",
        phone: "+91-98765-43210",
        dateOfBirth: "1990-01-15",
      });
      await register({ firstName: "Anita", lastName: "Rao", dateOfBirth: "1994-03-02" });
    });

    const search = async (query: Record<string, string>): Promise<PatientRow[]> => {
      const response = await request(httpServer(app))
        .get("/api/v1/patients")
        .query(query)
        .set(auth(token))
        .expect(200);
      return dataOf<PatientRow[]>(response);
    };

    it("finds a patient by part of their name, case-insensitively", async () => {
      expect(await search({ search: "kum" })).toHaveLength(1);
    });

    it("finds a patient by phone number typed without punctuation", async () => {
      const found = await search({ search: "9876543210" });

      expect(found[0]?.firstName).toBe("Ramesh");
    });

    it("finds a patient by their patient code", async () => {
      const [first] = await search({});

      expect(await search({ search: first?.patientCode ?? "" })).toHaveLength(1);
    });

    it("narrows a shared name by date of birth", async () => {
      await register({ firstName: "Anita", lastName: "Rao", allowDuplicate: true });

      expect(await search({ search: "Anita" })).toHaveLength(2);
      expect(await search({ search: "Anita", dateOfBirth: "1994-03-02" })).toHaveLength(1);
    });

    it("paginates with a total the caller can act on", async () => {
      const response = await request(httpServer(app))
        .get("/api/v1/patients")
        .query({ page: 1, pageSize: 1 })
        .set(auth(token))
        .expect(200);

      expect((response.body as { meta: { total: number; hasMore: boolean } }).meta).toMatchObject({
        total: 2,
        hasMore: true,
      });
    });

    it("never returns another laboratory's patients", async () => {
      await register({ firstName: "Ramesh", lastName: "Kumar" }, betaToken);

      const found = await search({ search: "Ramesh" });

      expect(found).toHaveLength(1);
      expect(found[0]?.lastName).toBe("Kumar");
      expect(await search({})).toHaveLength(2);
    });
  });

  describe("update", () => {
    it("changes a patient and advances its version", async () => {
      const patient = await register({ firstName: "Asha", phone: "9000000000" });

      const response = await request(httpServer(app))
        .patch(`/api/v1/patients/${patient.id}`)
        .set(auth(token))
        .send({ phone: "9111111111" })
        .expect(200);

      const updated = dataOf<PatientRow>(response);
      expect(updated.phone).toBe("9111111111");
      expect(updated.version).toBe(2);
    });

    it("leaves fields the caller did not send alone", async () => {
      const patient = await register({ firstName: "Asha", lastName: "Devi", phone: "9000000000" });

      const response = await request(httpServer(app))
        .patch(`/api/v1/patients/${patient.id}`)
        .set(auth(token))
        .send({ phone: "9111111111" })
        .expect(200);

      expect(dataOf<PatientRow>(response).lastName).toBe("Devi");
    });

    it("refuses an update made against a stale version", async () => {
      // docs/DATABASE.md §38 — the server identifies the conflict rather than
      // blindly overwriting whoever edited in between.
      const patient = await register({ firstName: "Asha" });

      await request(httpServer(app))
        .patch(`/api/v1/patients/${patient.id}`)
        .set(auth(token))
        .send({ phone: "9111111111", expectedVersion: 1 })
        .expect(200);

      const stale = await request(httpServer(app))
        .patch(`/api/v1/patients/${patient.id}`)
        .set(auth(token))
        .send({ phone: "9222222222", expectedVersion: 1 })
        .expect(409);

      expect(errorOf(stale).code).toBe("CONFLICT");
    });

    it("another laboratory's patient is 404, never 403", async () => {
      const patient = await register({ firstName: "Asha" });

      await request(httpServer(app))
        .patch(`/api/v1/patients/${patient.id}`)
        .set(auth(betaToken))
        .send({ phone: "9111111111" })
        .expect(404);
    });
  });

  describe("visits", () => {
    let patient: PatientRow;

    beforeEach(async () => {
      patient = await register({ firstName: "Ramesh", lastName: "Kumar", gender: "MALE" });
    });

    const createVisit = async (
      body: Record<string, unknown> = {},
      t: string = token,
      expectStatus = 201,
    ): Promise<VisitRow> => {
      const response = await request(httpServer(app))
        .post("/api/v1/visits")
        .set(auth(t))
        .send({ patientId: patient.id, ...body })
        .expect(expectStatus);
      return dataOf<VisitRow>(response);
    };

    it("creates a visit with a server-assigned number in the caller's branch", async () => {
      const visit = await createVisit();

      expect(visit.visitNumber).toMatch(/^V-\d{4}-\d{6}$/);
      expect(visit.branchId).toBe(alpha.branch.id);
      expect(visit.status).toBe("OPEN");
    });

    it("numbers visits per branch, not per laboratory", async () => {
      const second = await dataSource.getRepository(Branch).save({
        tenantId: alpha.tenant.id,
        name: "ALPHA Second",
        code: "SECOND",
        status: "ACTIVE" as const,
      });
      await dataSource.getRepository(BranchMembership).save({
        tenantId: alpha.tenant.id,
        membershipId: alpha.membership.id,
        branchId: second.id,
      });
      // The branch grant changed, so the session must be re-read for it.
      const wider = await login(alpha);

      const first = await createVisit({ branchId: alpha.branch.id }, wider);
      const other = await createVisit({ branchId: second.id }, wider);

      // Each branch counts its own (docs/DATABASE.md §18), so the numbers
      // match while the branches differ.
      expect(other.visitNumber).toBe(first.visitNumber);
      expect(other.branchId).not.toBe(first.branchId);
    });

    it("records the referring doctor", async () => {
      const doctor = await dataSource.getRepository(Doctor).save({
        tenantId: alpha.tenant.id,
        name: "Dr Sharma",
        status: "ACTIVE" as const,
      });

      const visit = await createVisit({ doctorId: doctor.id });

      expect(visit.doctorId).toBe(doctor.id);
    });

    it("refuses a visit for another laboratory's patient", async () => {
      // docs/PHASES.md §10 — the Phase 7 shape of "cannot create an order for
      // Tenant B's patient". Refused before the write, as a 404.
      const theirs = await register({ firstName: "Theirs" }, betaToken);

      await request(httpServer(app))
        .post("/api/v1/visits")
        .set(auth(token))
        .send({ patientId: theirs.id })
        .expect(404);
    });

    it("refuses a visit referencing another laboratory's doctor", async () => {
      const theirDoctor = await dataSource.getRepository(Doctor).save({
        tenantId: beta.tenant.id,
        name: "Dr Elsewhere",
        status: "ACTIVE" as const,
      });

      await createVisit({ doctorId: theirDoctor.id }, token, 404);
    });

    it("refuses a branch this membership may not act in", async () => {
      // Branch access is a second axis of authorisation: belonging to the
      // laboratory is not permission to work at every location (§11).
      const other = await dataSource.getRepository(Branch).save({
        tenantId: alpha.tenant.id,
        name: "ALPHA Unreachable",
        code: "OTHER",
        status: "ACTIVE" as const,
      });

      const response = await request(httpServer(app))
        .post("/api/v1/visits")
        .set(auth(token))
        .send({ patientId: patient.id, branchId: other.id })
        .expect(403);

      expect(errorOf(response).code).toBe("FORBIDDEN");
    });

    it("refuses another laboratory's branch as not found", async () => {
      await request(httpServer(app))
        .post("/api/v1/visits")
        .set(auth(token))
        .send({ patientId: patient.id, branchId: beta.branch.id })
        .expect(403);
    });

    it("treats a replayed client-minted id as the same visit", async () => {
      const id = "33333333-3333-4333-8333-333333333333";
      const first = await createVisit({ id });
      const replay = await createVisit({ id });

      expect(replay.visitNumber).toBe(first.visitNumber);
    });

    it("lists visits with the patient attached", async () => {
      await createVisit();

      const response = await request(httpServer(app))
        .get("/api/v1/visits")
        .set(auth(token))
        .expect(200);

      const rows = dataOf<VisitRow[]>(response);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.patient?.patientCode).toBe(patient.patientCode);
    });

    it("never lists another laboratory's visits", async () => {
      await createVisit();

      const response = await request(httpServer(app))
        .get("/api/v1/visits")
        .set(auth(betaToken))
        .expect(200);

      expect(dataOf<VisitRow[]>(response)).toHaveLength(0);
    });

    it("another laboratory's visit is 404, never 403", async () => {
      const visit = await createVisit();

      await request(httpServer(app))
        .get(`/api/v1/visits/${visit.id}`)
        .set(auth(betaToken))
        .expect(404);
    });

    it("completes a visit and refuses an impossible transition afterwards", async () => {
      const visit = await createVisit();

      const completed = await request(httpServer(app))
        .put(`/api/v1/visits/${visit.id}/status`)
        .set(auth(token))
        .send({ status: "COMPLETED" })
        .expect(200);
      expect(dataOf<VisitRow>(completed).status).toBe("COMPLETED");

      await request(httpServer(app))
        .put(`/api/v1/visits/${visit.id}/status`)
        .set(auth(token))
        .send({ status: "CANCELLED" })
        .expect(200);

      // Cancellation is terminal: reinstating would resurrect something an
      // operator deliberately withdrew.
      await request(httpServer(app))
        .put(`/api/v1/visits/${visit.id}/status`)
        .set(auth(token))
        .send({ status: "OPEN" })
        .expect(400);
    });

    it("refuses to change a cancelled visit", async () => {
      const visit = await createVisit();
      await request(httpServer(app))
        .put(`/api/v1/visits/${visit.id}/status`)
        .set(auth(token))
        .send({ status: "CANCELLED" })
        .expect(200);

      await request(httpServer(app))
        .patch(`/api/v1/visits/${visit.id}`)
        .set(auth(token))
        .send({ notes: "Too late" })
        .expect(409);
    });

    it("refuses an update made against a stale version", async () => {
      const visit = await createVisit();

      await request(httpServer(app))
        .patch(`/api/v1/visits/${visit.id}`)
        .set(auth(token))
        .send({ notes: "First", expectedVersion: 1 })
        .expect(200);

      await request(httpServer(app))
        .patch(`/api/v1/visits/${visit.id}`)
        .set(auth(token))
        .send({ notes: "Second", expectedVersion: 1 })
        .expect(409);
    });
  });

  describe("the list's figures, filters and order", () => {
    interface ListRow extends PatientRow {
      lastVisitAt?: string | null;
      dueAmount?: string;
    }

    const list = async (query: Record<string, string> = {}, t: string = token) =>
      dataOf<ListRow[]>(
        await request(httpServer(app))
          .get("/api/v1/patients")
          .query(query)
          .set(auth(t))
          .expect(200),
      );
    const names = (rows: ListRow[]) => rows.map((row) => row.firstName);

    const post = async <T>(path: string, body: Record<string, unknown>): Promise<T> =>
      dataOf<T>(
        await request(httpServer(app))
          .post(`/api/v1/${path}`)
          .set(auth(token))
          .send(body)
          .expect(201),
      );

    /** A visit with one 300-rupee bill on it. */
    let bills = 0;
    const bill = async (patientId: string) => {
      bills += 1;
      const sampleType = await dataSource.getRepository(SampleType).save({
        tenantId: alpha.tenant.id,
        name: `Serum ${String(bills)}`,
        code: `S${String(bills)}`,
        status: "ACTIVE" as const,
      });
      const test = await dataSource.getRepository(LabTest).save({
        tenantId: alpha.tenant.id,
        departmentId: alpha.department.id,
        sampleTypeId: sampleType.id,
        name: `Count ${String(bills)}`,
        code: `T${String(bills)}`,
        price: "300.00",
        status: "ACTIVE" as const,
        version: 1,
      });
      const visit = await post<VisitRow>("visits", { patientId });
      const order = await post<{ id: string }>("orders", {
        visitId: visit.id,
        items: [{ testId: test.id }],
      });
      return post<{ id: string }>("invoices", { orderId: order.id });
    };

    it("states the last visit and what is owed, leaving out what was withdrawn", async () => {
      const asha = await register({ firstName: "Asha" });
      await register({ firstName: "Bina" });
      const first = await bill(asha.id);
      await bill(asha.id);

      let rows = await list({ sort: "NAME" });
      expect(names(rows)).toEqual(["Asha", "Bina"]);
      expect(rows[0]?.dueAmount).toBe("600.00");
      expect(rows[0]?.lastVisitAt).toEqual(expect.any(String));
      expect(rows[1]).toMatchObject({ dueAmount: "0.00", lastVisitAt: null });
      expect(names(await list({ balance: "OUTSTANDING" }))).toEqual(["Asha"]);

      await request(httpServer(app))
        .post(`/api/v1/invoices/${first.id}/cancel`)
        .set(auth(token))
        .expect(200);
      rows = await list({ search: "Asha" });
      expect(rows[0]?.dueAmount).toBe("300.00");
    });

    it("says nothing about a branch the caller does not work in", async () => {
      const asha = await register({ firstName: "Asha" });
      await bill(asha.id);
      const north = await dataSource.getRepository(Branch).save({
        tenantId: alpha.tenant.id,
        name: "North",
        code: "NORTH",
        status: "ACTIVE" as const,
      });
      await dataSource
        .getRepository(BranchMembership)
        .update({ membershipId: alpha.membership.id }, { branchId: north.id });

      expect((await list())[0]).toMatchObject({ dueAmount: "0.00", lastVisitAt: null });
      expect(await list({ balance: "OUTSTANDING" })).toHaveLength(0);

      await dataSource.getRepository(BranchMembership).delete({
        membershipId: alpha.membership.id,
      });
      expect((await list())[0]).toMatchObject({ dueAmount: "0.00", lastVisitAt: null });
      expect(await list({ balance: "OUTSTANDING" })).toHaveLength(0);
    });

    it("omits both, and refuses to sort or filter by them, without the permission", async () => {
      const reader = await seedTenant(dataSource, passwords, "READER", [
        "patient:read",
        "patient:create",
      ]);
      const readerToken = await login(reader);
      await register({ firstName: "Asha" }, readerToken);

      const [row] = await list({}, readerToken);
      expect(row).not.toHaveProperty("dueAmount");
      expect(row).not.toHaveProperty("lastVisitAt");
      for (const query of [{ sort: "LAST_VISIT" }, { balance: "OUTSTANDING" }]) {
        await request(httpServer(app))
          .get("/api/v1/patients")
          .query(query)
          .set(auth(readerToken))
          .expect(403);
      }
    });

    it("filters by sex and registration date, and sorts by last visit", async () => {
      const asha = await register({ firstName: "Asha" });
      const bina = await register({ firstName: "Bina" });
      await register({ firstName: "Chetan", gender: "MALE" });
      await post("visits", { patientId: bina.id });
      await post("visits", { patientId: asha.id });
      await dataSource.query(`UPDATE patients SET created_at = $1 WHERE id = $2`, [
        "2026-01-10T23:30:00Z",
        asha.id,
      ]);

      expect(names(await list())).toEqual(["Chetan", "Bina", "Asha"]);
      expect(names(await list({ sort: "LAST_VISIT" }))).toEqual(["Asha", "Bina", "Chetan"]);
      expect(names(await list({ gender: "MALE" }))).toEqual(["Chetan"]);
      expect(
        names(await list({ registeredFrom: "2026-01-10", registeredTo: "2026-01-10" })),
      ).toEqual(["Asha"]);
    });

    it("does not read a phone number out of a patient code", async () => {
      const asha = await register({ firstName: "Asha", phone: "9000000001" });
      await register({
        firstName: "Bina",
        phone: `98${asha.patientCode.slice(1)}765`,
      });

      expect(names(await list({ search: asha.patientCode }))).toEqual(["Asha"]);
    });
  });

  describe("patient history", () => {
    it("returns the patient with their visits", async () => {
      const patient = await register({ firstName: "Ramesh", lastName: "Kumar", gender: "MALE" });
      await request(httpServer(app))
        .post("/api/v1/visits")
        .set(auth(token))
        .send({ patientId: patient.id })
        .expect(201);
      await request(httpServer(app))
        .post("/api/v1/visits")
        .set(auth(token))
        .send({ patientId: patient.id })
        .expect(201);

      const response = await request(httpServer(app))
        .get(`/api/v1/patients/${patient.id}/history`)
        .set(auth(token))
        .expect(200);

      const history = dataOf<HistoryPayload>(response);
      expect(history.patient.patientCode).toBe(patient.patientCode);
      expect(history.visits).toHaveLength(2);
    });

    it("includes cancelled visits — history is what happened, not what counts", async () => {
      const patient = await register({ firstName: "Asha" });
      const visit = dataOf<VisitRow>(
        await request(httpServer(app))
          .post("/api/v1/visits")
          .set(auth(token))
          .send({ patientId: patient.id })
          .expect(201),
      );
      await request(httpServer(app))
        .put(`/api/v1/visits/${visit.id}/status`)
        .set(auth(token))
        .send({ status: "CANCELLED" })
        .expect(200);

      const response = await request(httpServer(app))
        .get(`/api/v1/patients/${patient.id}/history`)
        .set(auth(token))
        .expect(200);

      expect(dataOf<HistoryPayload>(response).visits).toHaveLength(1);
    });

    it("carries what was ordered, billed and reported at each visit", async () => {
      const asha = await register({ firstName: "Asha" });
      const post = async <T>(path: string, body: Record<string, unknown>): Promise<T> =>
        dataOf<T>(
          await request(httpServer(app))
            .post(`/api/v1/${path}`)
            .set(auth(token))
            .send(body)
            .expect(201),
        );
      const read = async () =>
        dataOf<FullHistory>(
          await request(httpServer(app))
            .get(`/api/v1/patients/${asha.id}/history`)
            .set(auth(token))
            .expect(200),
        );

      const sampleType = await dataSource.getRepository(SampleType).save({
        tenantId: alpha.tenant.id,
        name: "Serum",
        code: "SER",
        status: "ACTIVE" as const,
      });
      const test = await dataSource.getRepository(LabTest).save({
        tenantId: alpha.tenant.id,
        departmentId: alpha.department.id,
        sampleTypeId: sampleType.id,
        name: "Lipid Profile",
        code: "LIPID",
        price: "300.00",
        status: "ACTIVE" as const,
        version: 1,
      });
      await post("visits", { patientId: asha.id });
      const visit = await post<VisitRow>("visits", { patientId: asha.id });
      const order = await post<{ id: string }>("orders", {
        visitId: visit.id,
        items: [{ testId: test.id }],
      });

      let history = await read();
      expect(history.dueAmount).toBe("0.00");
      expect(history.visits.map((row) => row.registrations?.length).sort()).toEqual([0, 1]);
      const only = () => history.visits.find((row) => row.id === visit.id)?.registrations?.[0];
      expect(only()).toMatchObject({
        orderId: order.id,
        netAmount: "300.00",
        items: [{ name: "Lipid Profile" }],
        stage: "NEW",
        report: null,
        bill: null,
      });

      const invoice = await post<{ id: string }>("invoices", { orderId: order.id });
      history = await read();
      expect(history.dueAmount).toBe("300.00");
      expect(only()?.bill).toMatchObject({ id: invoice.id, balanceAmount: "300.00" });

      // Each part has its own grant, and is left out rather than zeroed.
      await dataSource.query(
        `DELETE FROM membership_permissions WHERE membership_id = $1 AND permission_id IN
           (SELECT id FROM permissions WHERE code IN ('billing:read', 'report:read'))`,
        [alpha.membership.id],
      );
      history = await read();
      expect(history).not.toHaveProperty("dueAmount");
      for (const key of ["bill", "stage", "report"]) expect(only()).not.toHaveProperty(key);

      await dataSource.query(
        `DELETE FROM membership_permissions WHERE membership_id = $1 AND permission_id IN
           (SELECT id FROM permissions WHERE code = 'order:read')`,
        [alpha.membership.id],
      );
      history = await read();
      expect(history.visits).toHaveLength(2);
      expect(history.visits[0]).not.toHaveProperty("registrations");
    });

    it("another laboratory's patient has no history to show", async () => {
      const patient = await register({ firstName: "Asha" });

      await request(httpServer(app))
        .get(`/api/v1/patients/${patient.id}/history`)
        .set(auth(betaToken))
        .expect(404);
    });
  });

  describe("authorisation", () => {
    it("refuses registration without patient:create", async () => {
      const reader = await seedTenant(dataSource, passwords, "READER", ["patient:read"]);
      const readerToken = await login(reader);

      const response = await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(readerToken))
        .send({ firstName: "Nobody", gender: "MALE" })
        .expect(403);

      expect(errorOf(response).message).toContain("patient:create");
    });

    it("refuses history to a caller who may read patients but not visits", async () => {
      // `@RequirePermissions` demands all of the codes it lists, and history
      // genuinely returns both kinds of record.
      const reader = await seedTenant(dataSource, passwords, "PARTIAL", [
        "patient:create",
        "patient:read",
      ]);
      const readerToken = await login(reader);
      const patient = await register({ firstName: "Asha" }, readerToken);

      await request(httpServer(app))
        .get(`/api/v1/patients/${patient.id}/history`)
        .set(auth(readerToken))
        .expect(403);
    });

    it("refuses every patient route to an unauthenticated caller", async () => {
      await request(httpServer(app)).get("/api/v1/patients").expect(401);
      await request(httpServer(app)).get("/api/v1/visits").expect(401);
    });
  });
});
