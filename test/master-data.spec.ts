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
