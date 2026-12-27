import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import {
  createTestingApp,
  dataOf,
  errorOf,
  httpServer,
  seedTenant,
  truncateAll,
} from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

interface Record_ {
  id: string;
  name: string;
  code: string;
  status: string;
}

interface Range {
  id: string;
  version: number;
  lowValue: string | null;
  highValue: string | null;
  effectiveTo: string | null;
}

describe("master data", () => {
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

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    token = await login(alpha);
    betaToken = await login(beta);
  });

  describe("tenant scoping", () => {
    it("lists only the caller's own records", async () => {
      const response = await request(httpServer(app))
        .get("/api/v1/departments")
        .set(auth(token))
        .expect(200);

      const rows = dataOf<Record_[]>(response);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(alpha.department.id);
    });

    it("another laboratory's record is 404, never 403", async () => {
      await request(httpServer(app))
        .get(`/api/v1/departments/${beta.department.id}`)
        .set(auth(token))
        .expect(404);
    });

    it("cannot update another laboratory's record", async () => {
      await request(httpServer(app))
        .patch(`/api/v1/departments/${beta.department.id}`)
        .set(auth(token))
        .send({ name: "Hijacked" })
        .expect(404);

      const untouched = await dataSource.query<{ name: string }[]>(
        `SELECT name FROM departments WHERE id = $1`,
        [beta.department.id],
      );
      expect(untouched[0]?.name).toBe("Biochemistry");
    });

    it("cannot retire another laboratory's record", async () => {
      await request(httpServer(app))
        .put(`/api/v1/departments/${beta.department.id}/status`)
        .set(auth(token))
        .send({ status: "INACTIVE" })
        .expect(404);
    });

    it("both laboratories may use the same code", async () => {
      // Seeded fixtures already share the code BIO; creating the same code
      // in each again proves uniqueness is per tenant, not global.
      for (const t of [token, betaToken]) {
        await request(httpServer(app))
          .post("/api/v1/sample-types")
          .set(auth(t))
          .send({ name: "Serum", code: "SER" })
          .expect(201);
      }
    });

    it("a test cannot reference another laboratory's department", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/tests")
        .set(auth(token))
        .send({ name: "Glucose", code: "GLU", departmentId: beta.department.id })
        .expect(404);

      expect(errorOf(response).code).toBe("NOT_FOUND");
    });
  });

  describe("validation and conflicts", () => {
    it("normalises codes to upper case", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/containers")
        .set(auth(token))
        .send({ name: "Red Top", code: "  red  " })
        .expect(201);

      expect(dataOf<Record_>(response).code).toBe("RED");
    });

    it("rejects a duplicate code within the laboratory", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/departments")
        .set(auth(token))
        .send({ name: "Another", code: "BIO" })
        .expect(409);

      expect(errorOf(response).message).toContain("BIO");
    });

    it("rejects a code with unsafe characters", async () => {
      await request(httpServer(app))
        .post("/api/v1/departments")
        .set(auth(token))
        .send({ name: "Bad", code: "a b/c" })
        .expect(400);
    });
  });

  describe("retirement and deletion", () => {
    it("hides retired records by default and shows them on request", async () => {
      await request(httpServer(app))
        .put(`/api/v1/departments/${alpha.department.id}/status`)
        .set(auth(token))
        .send({ status: "INACTIVE" })
        .expect(200);

      const active = await request(httpServer(app))
        .get("/api/v1/departments")
        .set(auth(token))
        .expect(200);
      expect(dataOf<Record_[]>(active)).toHaveLength(0);

      const all = await request(httpServer(app))
        .get("/api/v1/departments?status=ALL")
        .set(auth(token))
        .expect(200);
      expect(dataOf<Record_[]>(all)).toHaveLength(1);
    });

    it("refuses to delete a record something depends on", async () => {
      await request(httpServer(app))
        .post("/api/v1/tests")
        .set(auth(token))
        .send({ name: "Glucose", code: "GLU", departmentId: alpha.department.id })
        .expect(201);

      // ON DELETE RESTRICT raises SQLSTATE 23001, not 23503 — surfaced as a
      // conflict telling the caller to retire instead.
      const response = await request(httpServer(app))
        .delete(`/api/v1/departments/${alpha.department.id}`)
        .set(auth(token))
        .expect(409);

      expect(errorOf(response).message).toMatch(/INACTIVE/);
    });

    it("deletes a record nothing depends on", async () => {
      await request(httpServer(app))
        .delete(`/api/v1/departments/${alpha.department.id}`)
        .set(auth(token))
        .expect(200);
    });
  });

  /**
   * A test's specimen configuration — the three fields the test-master
   * drawer writes, and the rule that keeps the pair orderable.
   *
   * These exist because the drawer offering the fields is only half of it.
   * The catalogue this was found in had all eighty of its tests at
   * `requires_specimen = true` with no `sample_type_id`, which is the state
   * that cannot be ordered — so what matters is both that the fields
   * persist and that a save cannot leave the pair in that state.
   */
  describe("a test's specimen configuration", () => {
    /** The two masters a test points at, plus a second container. */
    const masters = async () => {
      const make = async (resource: string, name: string, code: string) =>
        dataOf<Record_>(
          await request(httpServer(app))
            .post(`/api/v1/${resource}`)
            .set(auth(token))
            .send({ name, code })
            .expect(201),
        );

      return {
        edta: await make("sample-types", "EDTA Whole Blood", "EDTA"),
        serum: await make("sample-types", "Serum", "SER"),
        lavender: await make("containers", "Lavender-top", "LAV"),
        citrate: await make("containers", "Blue-top", "BLUE"),
      };
    };

    interface TestRow extends Record_ {
      departmentId: string | null;
      requiresSpecimen: boolean;
      sampleTypeId: string | null;
      containerId: string | null;
    }

    it("stores the department, specimen type and container it was created with", async () => {
      const { edta, lavender } = await masters();

      const created = dataOf<TestRow>(
        await request(httpServer(app))
          .post("/api/v1/tests")
          .set(auth(token))
          .send({
            name: "Complete Blood Count",
            code: "CBC",
            departmentId: alpha.department.id,
            requiresSpecimen: true,
            sampleTypeId: edta.id,
            containerId: lavender.id,
          })
          .expect(201),
      );

      expect(created.departmentId).toBe(alpha.department.id);
      expect(created.requiresSpecimen).toBe(true);
      expect(created.sampleTypeId).toBe(edta.id);
      expect(created.containerId).toBe(lavender.id);

      // And read back, which is what the edit drawer populates from.
      const read = dataOf<TestRow>(
        await request(httpServer(app))
          .get(`/api/v1/tests/${created.id}`)
          .set(auth(token))
          .expect(200),
      );

      expect(read.sampleTypeId).toBe(edta.id);
      expect(read.containerId).toBe(lavender.id);
      expect(read.departmentId).toBe(alpha.department.id);
    });

    it("persists a changed specimen type and container", async () => {
      const { edta, serum, lavender, citrate } = await masters();

      const created = dataOf<TestRow>(
        await request(httpServer(app))
          .post("/api/v1/tests")
          .set(auth(token))
          .send({ name: "PT", code: "PT", requiresSpecimen: true, sampleTypeId: edta.id })
          .expect(201),
      );
      expect(created.containerId).toBeNull();

      const updated = dataOf<TestRow>(
        await request(httpServer(app))
          .patch(`/api/v1/tests/${created.id}`)
          .set(auth(token))
          .send({ sampleTypeId: serum.id, containerId: citrate.id })
          .expect(200),
      );

      expect(updated.sampleTypeId).toBe(serum.id);
      expect(updated.containerId).toBe(citrate.id);
      expect(lavender.id).not.toBe(citrate.id);
    });

    it("clears a container when the drawer sends null for it", async () => {
      // The drawer posts `null` for a blank `clearable` field, because
      // omitting it has to mean "leave it alone". Without this, the control
      // is one-way: a container could be set and never unset.
      const { edta, lavender } = await masters();

      const created = dataOf<TestRow>(
        await request(httpServer(app))
          .post("/api/v1/tests")
          .set(auth(token))
          .send({ name: "ESR", code: "ESR", sampleTypeId: edta.id, containerId: lavender.id })
          .expect(201),
      );

      const cleared = dataOf<TestRow>(
        await request(httpServer(app))
          .patch(`/api/v1/tests/${created.id}`)
          .set(auth(token))
          .send({ containerId: null })
          .expect(200),
      );

      expect(cleared.containerId).toBeNull();
      expect(cleared.sampleTypeId).toBe(edta.id);
    });

    it("stores a test declared as needing no specimen, with neither reference", async () => {
      const declared = dataOf<TestRow>(
        await request(httpServer(app))
          .post("/api/v1/tests")
          .set(auth(token))
          .send({ name: "Consultation", code: "CONS", requiresSpecimen: false })
          .expect(201),
      );

      expect(declared.requiresSpecimen).toBe(false);
      expect(declared.sampleTypeId).toBeNull();
    });

    it("refuses to create a test that needs a specimen and names no type", async () => {
      // The misconfiguration itself, submitted deliberately. Stored, it
      // would be a test nothing could order — which is exactly the state
      // the eighty-test catalogue this was found in was in.
      const refused = await request(httpServer(app))
        .post("/api/v1/tests")
        .set(auth(token))
        .send({ name: "CPK", code: "CPK", requiresSpecimen: true })
        .expect(400);

      expect(errorOf(refused).code).toBe("VALIDATION_FAILED");
      expect(errorOf(refused).message).toContain("CPK");
      expect(errorOf(refused).message).toContain("specimen type");
    });

    it("refuses a container named with no specimen type to put it in", async () => {
      const { lavender } = await masters();

      await request(httpServer(app))
        .post("/api/v1/tests")
        .set(auth(token))
        .send({ name: "Orphan", code: "ORPH", containerId: lavender.id })
        .expect(400);
    });

    it("still creates a test whose body says nothing about specimens", async () => {
      // Deliberately unchanged. `POST /tests {name, code}` is how most of
      // this suite makes a test, and the gate is about a caller *stating*
      // the specimen configuration incompletely — not about forbidding the
      // state, which has to stay representable for the migration's sake.
      const created = dataOf<TestRow>(
        await request(httpServer(app))
          .post("/api/v1/tests")
          .set(auth(token))
          .send({ name: "Glucose", code: "GLU" })
          .expect(201),
      );

      expect(created.requiresSpecimen).toBe(true);
      expect(created.sampleTypeId).toBeNull();
    });

    it("refuses a patch that would clear the specimen type of a test that needs one", async () => {
      const { edta } = await masters();

      const created = dataOf<TestRow>(
        await request(httpServer(app))
          .post("/api/v1/tests")
          .set(auth(token))
          .send({ name: "HbA1c", code: "HBA1C", sampleTypeId: edta.id })
          .expect(201),
      );

      const refused = await request(httpServer(app))
        .patch(`/api/v1/tests/${created.id}`)
        .set(auth(token))
        .send({ sampleTypeId: null })
        .expect(400);

      expect(errorOf(refused).message).toContain("HbA1c");

      // Unchanged, so the refusal cost nothing.
      const read = dataOf<TestRow>(
        await request(httpServer(app))
          .get(`/api/v1/tests/${created.id}`)
          .set(auth(token))
          .expect(200),
      );
      expect(read.sampleTypeId).toBe(edta.id);
    });

    it("allows clearing the specimen type together with declaring none is needed", async () => {
      const { edta } = await masters();

      const created = dataOf<TestRow>(
        await request(httpServer(app))
          .post("/api/v1/tests")
          .set(auth(token))
          .send({ name: "Report fee", code: "FEE", sampleTypeId: edta.id })
          .expect(201),
      );

      const updated = dataOf<TestRow>(
        await request(httpServer(app))
          .patch(`/api/v1/tests/${created.id}`)
          .set(auth(token))
          .send({ requiresSpecimen: false, sampleTypeId: null })
          .expect(200),
      );

      expect(updated.requiresSpecimen).toBe(false);
      expect(updated.sampleTypeId).toBeNull();
    });

    it("refuses a patch that starts requiring a specimen without naming one", async () => {
      const declared = dataOf<TestRow>(
        await request(httpServer(app))
          .post("/api/v1/tests")
          .set(auth(token))
          .send({ name: "Consultation", code: "CONS", requiresSpecimen: false })
          .expect(201),
      );

      await request(httpServer(app))
        .patch(`/api/v1/tests/${declared.id}`)
        .set(auth(token))
        .send({ requiresSpecimen: true })
        .expect(400);
    });

    it("leaves an already-unconfigured test editable in every other field", async () => {
      // The catalogue the `requires_specimen` migration created is full of
      // these, and a blanket write-time refusal would have made every one
      // of them uneditable — so correcting a price would have been
      // impossible until somebody had fixed the very thing they opened the
      // drawer for.
      const stranded = dataOf<TestRow>(
        await request(httpServer(app))
          .post("/api/v1/tests")
          .set(auth(token))
          .send({ name: "Legacy assay", code: "LEG" })
          .expect(201),
      );

      const repriced = dataOf<TestRow & { price: string }>(
        await request(httpServer(app))
          .patch(`/api/v1/tests/${stranded.id}`)
          .set(auth(token))
          .send({ price: "450.00", name: "Legacy assay (renamed)" })
          .expect(200),
      );

      expect(repriced.price).toBe("450.00");
      expect(repriced.sampleTypeId).toBeNull();
    });

    it("cannot point a test at another laboratory's specimen type", async () => {
      const betaType = dataOf<Record_>(
        await request(httpServer(app))
          .post("/api/v1/sample-types")
          .set(auth(betaToken))
          .send({ name: "Serum", code: "SER" })
          .expect(201),
      );

      // 404, never 403 — a 403 would confirm the row exists.
      await request(httpServer(app))
        .post("/api/v1/tests")
        .set(auth(token))
        .send({ name: "Glucose", code: "GLU", sampleTypeId: betaType.id })
        .expect(404);
    });
  });

  describe("narrowing the list of tests", () => {
    const add = async (body: Record<string, unknown>, t = token) =>
      dataOf<Record_>(
        await request(httpServer(app)).post("/api/v1/tests").set(auth(t)).send(body).expect(201),
      );
    const codes = async (query: string) =>
      dataOf<Record_[]>(
        await request(httpServer(app)).get(`/api/v1/tests?${query}`).set(auth(token)).expect(200),
      ).map((row) => row.code);

    it("finds those with no price or no specimen type, and those of a department", async () => {
      const ready = { requiresSpecimen: false, price: "250.00" };
      await add({ name: "Ready", code: "READY", ...ready, departmentId: alpha.department.id });
      await add({ name: "Free", code: "FREE", requiresSpecimen: false });
      await add({ name: "No tube", code: "TUBE", price: "0.50" });
      const gone = await add({ name: "Gone", code: "GONE" });
      await request(httpServer(app))
        .put(`/api/v1/tests/${gone.id}/status`)
        .set(auth(token))
        .send({ status: "INACTIVE" })
        .expect(200);
      await add({ name: "Theirs", code: "THEIRS" }, betaToken);

      expect(await codes("attention=true")).toEqual(["FREE", "TUBE"]);
      expect(await codes("attention=false")).toEqual(["FREE", "TUBE", "READY"]);
      expect(await codes(`departmentId=${alpha.department.id}`)).toEqual(["READY"]);
      expect(await codes(`departmentId=${alpha.department.id}&attention=true`)).toEqual([]);
      expect(await codes(`departmentId=${beta.department.id}`)).toEqual([]);
    });

    it("narrows by specimen type and result type together", async () => {
      const serum = dataOf<Record_>(
        await request(httpServer(app))
          .post("/api/v1/sample-types")
          .set(auth(token))
          .send({ name: "Serum", code: "SER" })
          .expect(201),
      );
      const drawn = { requiresSpecimen: true, sampleTypeId: serum.id };
      await add({ name: "Culture", code: "CULT", ...drawn, resultType: "MICROBIOLOGY" });
      await add({ name: "Glucose", code: "GLU", ...drawn });
      await add({ name: "Other", code: "OTHER", resultType: "MICROBIOLOGY" });

      expect(await codes(`sampleTypeId=${serum.id}`)).toEqual(["CULT", "GLU"]);
      expect(await codes("resultType=MICROBIOLOGY")).toEqual(["CULT", "OTHER"]);
      expect(await codes(`sampleTypeId=${serum.id}&resultType=MICROBIOLOGY`)).toEqual(["CULT"]);
      await request(httpServer(app))
        .get("/api/v1/tests?resultType=NONSENSE")
        .set(auth(token))
        .expect(400);
    });

    it("clears what the form was emptied of", async () => {
      const test = await add({
        name: "Glucose",
        code: "GLU",
        method: "Trinder",
        description: "Fasting",
        turnaroundTime: 60,
      });
      const cleared = await request(httpServer(app))
        .patch(`/api/v1/tests/${test.id}`)
        .set(auth(token))
        .send({ method: null, description: null, turnaroundTime: null })
        .expect(200);
      expect(dataOf(cleared)).toMatchObject({
        method: null,
        description: null,
        turnaroundTime: null,
      });
    });
  });

  describe("reference ranges are versioned, never edited", () => {
    async function seedParameter(): Promise<{ testId: string; parameterId: string }> {
      const test = dataOf<Record_>(
        await request(httpServer(app))
          .post("/api/v1/tests")
          .set(auth(token))
          .send({ name: "Glucose", code: "GLU" })
          .expect(201),
      );
      const parameter = dataOf<Record_>(
        await request(httpServer(app))
          .post(`/api/v1/tests/${test.id}/parameters`)
          .set(auth(token))
          .send({ name: "Glucose", code: "GLU", dataType: "NUMERIC", unit: "mg/dL" })
          .expect(201),
      );
      return { testId: test.id, parameterId: parameter.id };
    }

    it("a revision supersedes the previous range and keeps it", async () => {
      const { testId, parameterId } = await seedParameter();
      const path = `/api/v1/tests/${testId}/parameters/${parameterId}/reference-ranges`;

      const first = dataOf<Range>(
        await request(httpServer(app))
          .post(path)
          .set(auth(token))
          .send({ lowValue: "70", highValue: "99" })
          .expect(201),
      );
      expect(first.version).toBe(1);

      const second = dataOf<Range>(
        await request(httpServer(app))
          .post(path)
          .set(auth(token))
          .send({ lowValue: "74", highValue: "106" })
          .expect(201),
      );
      expect(second.version).toBe(2);

      // Current view shows only the range in force…
      const current = dataOf<Range[]>(
        await request(httpServer(app)).get(path).set(auth(token)).expect(200),
      );
      expect(current).toHaveLength(1);
      expect(current[0]?.version).toBe(2);

      // …and the superseded one is preserved, closed, not deleted
      // (docs/DATABASE.md §13, §43).
      const history = dataOf<Range[]>(
        await request(httpServer(app)).get(`${path}?history=true`).set(auth(token)).expect(200),
      );
      expect(history).toHaveLength(2);
      expect(history.find((r) => r.version === 1)?.effectiveTo).not.toBeNull();
    });

    it("ranges for different age bands do not supersede each other", async () => {
      const { testId, parameterId } = await seedParameter();
      const path = `/api/v1/tests/${testId}/parameters/${parameterId}/reference-ranges`;

      await request(httpServer(app))
        .post(path)
        .set(auth(token))
        .send({ ageMin: 0, ageMax: 12, lowValue: "60", highValue: "100" })
        .expect(201);
      await request(httpServer(app))
        .post(path)
        .set(auth(token))
        .send({ ageMin: 13, ageMax: 120, lowValue: "70", highValue: "99" })
        .expect(201);

      // A laboratory holds several concurrent ranges — paediatric and adult —
      // and revising one must not close the others.
      const current = dataOf<Range[]>(
        await request(httpServer(app)).get(path).set(auth(token)).expect(200),
      );
      expect(current).toHaveLength(2);
    });

    it("options are refused on a non-OPTION parameter", async () => {
      const { testId, parameterId } = await seedParameter();

      const response = await request(httpServer(app))
        .post(`/api/v1/tests/${testId}/parameters/${parameterId}/options`)
        .set(auth(token))
        .send({ value: "POSITIVE" })
        .expect(400);

      expect(errorOf(response).message).toMatch(/OPTION/);
    });
  });

  describe("permissions", () => {
    it("reading requires masterdata:read", async () => {
      const reader = await seedTenant(dataSource, passwords, "GAMMA", ["patient:read"]);
      const t = await login(reader);

      await request(httpServer(app)).get("/api/v1/departments").set(auth(t)).expect(403);
    });

    it("masterdata:read alone does not permit changes", async () => {
      const reader = await seedTenant(dataSource, passwords, "GAMMA", ["masterdata:read"]);
      const t = await login(reader);

      await request(httpServer(app)).get("/api/v1/departments").set(auth(t)).expect(200);
      await request(httpServer(app))
        .post("/api/v1/departments")
        .set(auth(t))
        .send({ name: "Nope", code: "NOPE" })
        .expect(403);
    });

    it("doctors use their own permission, separate from master data", async () => {
      const reader = await seedTenant(dataSource, passwords, "GAMMA", ["masterdata:read"]);
      const t = await login(reader);

      await request(httpServer(app)).get("/api/v1/doctors").set(auth(t)).expect(403);
    });
  });

  describe("pagination and search", () => {
    it("reports page, size and total", async () => {
      const response = await request(httpServer(app))
        .get("/api/v1/departments?page=1&pageSize=10")
        .set(auth(token))
        .expect(200);

      expect((response.body as { meta: unknown }).meta).toEqual({
        page: 1,
        pageSize: 10,
        total: 1,
        hasMore: false,
      });
    });

    it("search matches name and code, case-insensitively", async () => {
      const byName = await request(httpServer(app))
        .get("/api/v1/departments?search=biochem")
        .set(auth(token))
        .expect(200);
      expect(dataOf<Record_[]>(byName)).toHaveLength(1);

      const byCode = await request(httpServer(app))
        .get("/api/v1/departments?search=bio")
        .set(auth(token))
        .expect(200);
      expect(dataOf<Record_[]>(byCode)).toHaveLength(1);

      const noMatch = await request(httpServer(app))
        .get("/api/v1/departments?search=zzz")
        .set(auth(token))
        .expect(200);
      expect(dataOf<Record_[]>(noMatch)).toHaveLength(0);
    });

    it("caps page size so one request cannot pull the whole table", async () => {
      await request(httpServer(app))
        .get("/api/v1/departments?pageSize=5000")
        .set(auth(token))
        .expect(400);
    });
  });
});
