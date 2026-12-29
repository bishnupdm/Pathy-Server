import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { PackageTest } from "../src/master-data/entities/package-test.entity.js";
import { Package } from "../src/master-data/entities/package.entity.js";
import { SampleType } from "../src/master-data/entities/sample-type.entity.js";
import { Test as LabTest } from "../src/master-data/entities/test.entity.js";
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

interface Line {
  id: string;
  testId: string | null;
  packageId: string | null;
  status: string;
}
interface Case {
  id: string;
  status: string;
  totalAmount: string;
  netAmount: string;
  items: Line[];
}
interface Bill {
  id: string;
  invoiceNumber: string;
  subtotal: string;
  discount: string;
  tax: string;
  total: string;
  status: string;
}
interface Changed {
  order: Case;
  invoice: Bill | null;
}
interface BillPaper {
  lines: { label: string }[];
  departments: { price: string }[];
  totals: { total: string };
}

/**
 * Changing the tests on a case that already exists (docs/API.md §15).
 *
 * What matters here is the bill: it is replaced in the same step or not at all,
 * and what each bill says it was for never changes afterwards.
 */
describe("changing the tests on a case", () => {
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

  const login = async (email: string, password: string) =>
    dataOf<TokenResponse>(
      await request(httpServer(app))
        .post("/api/v1/auth/login")
        .send({ email, password })
        .expect(200),
    ).accessToken;

  const call = (method: "get" | "post", path: string, body?: object, as = token) => {
    const server = request(httpServer(app));
    const url = `/api/v1${path}`;
    const sent = method === "get" ? server.get(url) : server.post(url);
    return sent.set({ Authorization: `Bearer ${as}` }).send(body);
  };
  const get = async <T>(path: string) => dataOf<T>(await call("get", path).expect(200));
  const post = async <T>(path: string, body: object = {}, as = token) =>
    dataOf<T>(await call("post", path, body, as).expect(({ status }) => status < 300));

  let serum: string;
  const seedTest = (code: string, price: string, extra: Partial<LabTest> = {}) =>
    dataSource.getRepository(LabTest).save({
      tenantId: alpha.tenant.id,
      departmentId: alpha.department.id,
      sampleTypeId: serum,
      name: code,
      code,
      price,
      status: "ACTIVE" as const,
      version: 1,
      ...extra,
    });

  const placeCase = async (items: readonly object[], as = token): Promise<Case> => {
    const patient = await post<{ id: string }>(
      "/patients",
      { firstName: "Asha", lastName: "Rao", gender: "FEMALE" },
      as,
    );
    const visit = await post<{ id: string }>("/visits", { patientId: patient.id }, as);
    return post<Case>("/orders", { visitId: visit.id, items }, as);
  };

  const change = (id: string, body: object, status = 200, as = token) =>
    call("post", `/orders/${id}/tests`, body, as).expect(status);
  const changed = async (id: string, body: object) => dataOf<Changed>(await change(id, body));
  const refusal = async (id: string, body: object, status: number, as = token) =>
    errorOf(await change(id, body, status, as)).message;

  const lineOf = (order: Case, { id }: { id: string }) =>
    order.items.find(
      (line) => (line.testId ?? line.packageId) === id && line.status !== "CANCELLED",
    )?.id ?? "";
  const live = (order: Case) =>
    order.items.filter((line) => line.status !== "CANCELLED").map((line) => line.testId);

  let cbc: LabTest;
  let lipid: LabTest;
  let sugar: LabTest;
  let order: Case;
  let bill: Bill;

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    token = await login(alpha.user.email, alpha.password);
    serum = (
      await dataSource.getRepository(SampleType).save({
        tenantId: alpha.tenant.id,
        name: "Serum",
        code: "SERUM",
        status: "ACTIVE" as const,
      })
    ).id;
    cbc = await seedTest("CBC", "300.00");
    lipid = await seedTest("LIPID", "500.00");
    sugar = await seedTest("SUGAR", "120.50");
    order = await placeCase([{ testId: cbc.id }, { testId: lipid.id }]);
    bill = await post<Bill>("/invoices", { orderId: order.id, additionalDiscount: "50.00" });
  });

  describe("the bill", () => {
    it("is cancelled and replaced, keeping the discount given at the counter", async () => {
      const after = await changed(order.id, {
        replaces: bill.id,
        add: [{ testId: sugar.id }],
        remove: [lineOf(order, cbc)],
      });

      expect(live(after.order).sort()).toEqual([lipid.id, sugar.id].sort());
      expect(after.invoice).toMatchObject({
        subtotal: "620.50",
        discount: "50.00",
        total: "570.50",
        status: "ISSUED",
      });
      expect(after.invoice?.invoiceNumber).not.toBe(bill.invoiceNumber);
      expect((await get<Bill>(`/invoices/${bill.id}`)).status).toBe("CANCELLED");
    });

    it("carries the lines' own discounts once, and the tax", async () => {
      const other = await placeCase([
        { testId: cbc.id, discount: "100.00" },
        { testId: lipid.id, discount: "20.00" },
      ]);
      const raised = await post<Bill>("/invoices", {
        orderId: other.id,
        additionalDiscount: "30.00",
        tax: "9.00",
      });
      expect(raised.discount).toBe("150.00");

      // The 100.00 goes with the test it was on; the 30.00 was on the bill.
      const { invoice } = await changed(other.id, {
        replaces: raised.id,
        remove: [lineOf(other, cbc)],
      });
      expect(invoice).toMatchObject({
        subtotal: "500.00",
        discount: "50.00",
        tax: "9.00",
        total: "459.00",
      });
    });

    it("takes a new discount, and refuses one that is more than the tests cost", async () => {
      const message = await refusal(
        order.id,
        { replaces: bill.id, remove: [lineOf(order, lipid)], additionalDiscount: "300.01" },
        400,
      );
      expect(message).toMatch(/discount cannot exceed/i);
      // Nothing of a refused change is left behind.
      expect((await get<Bill>(`/invoices/${bill.id}`)).status).toBe("ISSUED");
      expect(live(await get<Case>(`/orders/${order.id}`))).toHaveLength(2);

      const { invoice } = await changed(order.id, { replaces: bill.id, additionalDiscount: "0" });
      expect(invoice?.total).toBe("800.00");
    });

    it("prints what it was raised for, whatever the case holds later", async () => {
      const paper = async (id: string) => {
        const { lines, departments, totals } = await get<BillPaper>(`/invoices/${id}/bill`);
        return {
          lines: lines.map((line) => line.label).sort(),
          departments: departments.map((row) => row.price),
          total: totals.total,
        };
      };
      const first = await paper(bill.id);
      expect(first).toEqual({
        lines: ["CBC", "LIPID"],
        departments: ["800.00"],
        total: "750.00",
      });

      const second = await changed(order.id, {
        replaces: bill.id,
        add: [{ testId: sugar.id }],
        remove: [lineOf(order, cbc)],
      });
      const third = await changed(order.id, {
        replaces: second.invoice?.id,
        add: [{ testId: cbc.id }],
        remove: [lineOf(order, lipid)],
      });

      expect(await paper(bill.id)).toEqual(first);
      expect(await paper(second.invoice?.id ?? "")).toEqual({
        lines: ["LIPID", "SUGAR"],
        departments: ["620.50"],
        total: "570.50",
      });
      expect(await paper(third.invoice?.id ?? "")).toEqual({
        lines: ["CBC", "SUGAR"],
        departments: ["420.50"],
        total: "370.50",
      });
    });

    it("is not touched once money has been received on it", async () => {
      const payment = await post<{ id: string }>("/payments", {
        invoiceId: bill.id,
        amount: "10.00",
        method: "CASH",
      });
      const body = { replaces: bill.id, add: [{ testId: sugar.id }] };

      expect(await refusal(order.id, body, 409)).toMatch(/Money has been received/);
      expect(live(await get<Case>(`/orders/${order.id}`))).toHaveLength(2);

      await post(`/payments/${payment.id}/void`, { reason: "Wrong case" });
      expect((await changed(order.id, body)).invoice?.total).toBe("870.50");
    });

    it("is replaced or paid, never both", async () => {
      const [edit, payment] = await Promise.all([
        call("post", `/orders/${order.id}/tests`, {
          replaces: bill.id,
          add: [{ testId: sugar.id }],
        }),
        call("post", "/payments", { invoiceId: bill.id, amount: "750.00", method: "CASH" }),
      ]);

      expect([edit.status, payment.status].sort()).toEqual(
        edit.status === 200 ? [200, 409] : [201, 409],
      );
      const old = await get<Bill>(`/invoices/${bill.id}`);
      expect(old.status).toBe(edit.status === 200 ? "CANCELLED" : "PAID");
    });

    it("has to be the one the caller was looking at", async () => {
      const add = [{ testId: sugar.id }];
      const unnamed = await refusal(order.id, { add }, 409);
      expect(unnamed).toMatch(/bill for this case has changed/);

      await changed(order.id, { replaces: bill.id, add });
      await refusal(order.id, { replaces: bill.id, remove: [lineOf(order, cbc)] }, 409);
      expect(live(await get<Case>(`/orders/${order.id}`))).toHaveLength(3);
    });

    it("is replaced once, however often the same request arrives", async () => {
      const body = { id: randomUUID(), replaces: bill.id, add: [{ testId: sugar.id }] };

      const together = await Promise.all([1, 2, 3].map(() => changed(order.id, body)));
      const again = await changed(order.id, body);

      for (const answer of [...together, again]) expect(answer.invoice?.id).toBe(body.id);
      const all = await get<Bill[]>(`/invoices?orderId=${order.id}&status=ALL`);
      expect(all).toHaveLength(2);
      // No number was used up by the ones that found it done.
      const next = await placeCase([{ testId: cbc.id }]);
      const following = await post<Bill>("/invoices", { orderId: next.id });
      const count = (number: string) => Number(number.split("-").at(-1));
      expect(count(following.invoiceNumber)).toBe(count(again.invoice?.invoiceNumber ?? "") + 1);
    });

    it("is not needed: a case with none has only its tests changed", async () => {
      await post(`/invoices/${bill.id}/cancel`);
      const after = await changed(order.id, { add: [{ testId: sugar.id }] });

      expect(after.invoice).toBeNull();
      expect(after.order.totalAmount).toBe("920.50");
      expect(await refusal(order.id, { additionalDiscount: "10.00" }, 400)).toMatch(/no bill/);
    });
  });

  describe("the tests", () => {
    const unbilled = async (items: readonly object[]) => {
      const fresh = await placeCase(items);
      return { fresh, go: (body: object) => changed(fresh.id, body) };
    };
    const seedPackage = async (tests: readonly LabTest[]) => {
      const bundle = await dataSource.getRepository(Package).save({
        tenantId: alpha.tenant.id,
        name: "Health check",
        code: "HC",
        price: "700.00",
        status: "ACTIVE" as const,
      });
      await dataSource.getRepository(PackageTest).save(
        tests.map((test) => ({
          tenantId: alpha.tenant.id,
          packageId: bundle.id,
          testId: test.id,
        })),
      );
      return bundle;
    };

    it("can be added back after being taken off", async () => {
      const { fresh, go } = await unbilled([{ testId: cbc.id }, { testId: lipid.id }]);

      await go({ remove: [lineOf(fresh, cbc)] });
      const { order: back } = await go({ add: [{ testId: cbc.id }] });

      expect(back.netAmount).toBe("800.00");
      expect(back.items).toHaveLength(3);

      // The line that went says when it went, so it is not written to again.
      const old = back.items.find((line) => line.status === "CANCELLED")?.id ?? "";
      await request(httpServer(app))
        .put(`/api/v1/orders/${fresh.id}/items/${old}/status`)
        .set({ Authorization: `Bearer ${token}` })
        .send({ status: "PENDING" })
        .expect(409);
    });

    it("go with their package, which can be swapped for one of them", async () => {
      const bundle = await seedPackage([cbc, lipid]);
      const { fresh, go } = await unbilled([{ packageId: bundle.id }]);
      const included = fresh.items.find((line) => line.testId === cbc.id)?.id;
      expect(await refusal(fresh.id, { remove: [included] }, 400)).toMatch(/part of a package/);

      const charge = fresh.items.find((line) => line.testId === null)?.id;
      const swapped = await go({ remove: [charge], add: [{ testId: cbc.id }] });
      expect(live(swapped.order)).toEqual([cbc.id]);
      expect(swapped.order.netAmount).toBe("300.00");

      // The package again, which only its own lines leave with the second time.
      const again = await go({
        remove: [lineOf(swapped.order, cbc)],
        add: [{ packageId: bundle.id }],
      });
      expect(live(again.order)).toHaveLength(3);
      expect(again.order.netAmount).toBe("700.00");
    });

    it("cannot all be taken off, or put on twice", async () => {
      const { fresh } = await unbilled([{ testId: cbc.id }]);
      const line = lineOf(fresh, cbc);

      expect(await refusal(fresh.id, { remove: [line] }, 400)).toMatch(/at least one test/);
      expect(await refusal(fresh.id, { add: [{ testId: cbc.id }] }, 409)).toMatch(
        /already on this case/,
      );
      await change(fresh.id, { remove: [randomUUID()] }, 404);
    });

    it("stay once their sample is collected", async () => {
      const [tube] = await get<{ id: string }[]>(`/orders/${order.id}/samples`);
      await post(`/samples/${tube?.id ?? ""}/collect`);

      const message = await refusal(
        order.id,
        { replaces: bill.id, remove: [lineOf(order, cbc)] },
        409,
      );
      expect(message).toMatch(/already been collected/);
    });

    it("stay once a result is entered, and the case closes when what is left is done", async () => {
      const report = await seedTest("BIOPSY", "900.00", {
        resultType: "NARRATIVE",
        requiresSpecimen: false,
        sampleTypeId: null,
      });
      const { fresh, go } = await unbilled([{ testId: report.id }, { testId: cbc.id }]);
      const line = lineOf(fresh, report);
      const sheet = `/order-items/${line}/narrative-result`;

      // Opening a sheet and saving nothing in it is not a result.
      await post(sheet, { impression: "" });
      await go({ remove: [line], add: [{ testId: report.id }] });
      const current = await get<Case>(`/orders/${fresh.id}`);
      const second = lineOf(current, report);

      await post(`/order-items/${second}/narrative-result/submit`, { impression: "Benign." });
      expect(await refusal(fresh.id, { remove: [second] }, 409)).toMatch(
        /result has been entered for "BIOPSY"/,
      );

      const verifier = await seedColleague(dataSource, passwords, alpha, "VERIFIER");
      await post(
        `/order-items/${second}/narrative-result/verify`,
        {},
        await login(verifier.user.email, verifier.password),
      );
      expect((await get<Case>(`/orders/${fresh.id}`)).status).not.toBe("COMPLETED");

      const { order: closed } = await go({ remove: [lineOf(current, cbc)] });
      expect(closed.status).toBe("COMPLETED");
      expect(await refusal(fresh.id, { add: [{ testId: cbc.id }] }, 409)).toMatch(/completed/);
    });

    it("leave no tube to draw, until one of them needs it again", async () => {
      const urine = await dataSource.getRepository(SampleType).save({
        tenantId: alpha.tenant.id,
        name: "Urine",
        code: "URINE",
        status: "ACTIVE" as const,
      });
      const routine = await seedTest("URINE-RE", "80.00", { sampleTypeId: urine.id });
      const { fresh, go } = await unbilled([{ testId: cbc.id }, { testId: routine.id }]);

      const tubes = async () => {
        const [ofCase, queue, dashboard] = await Promise.all([
          get<{ barcode: string }[]>(`/orders/${fresh.id}/samples`),
          get<{ barcode: string }[]>(`/samples?status=OUTSTANDING&orderId=${fresh.id}`),
          get<{ samples: { awaitingCollection: number } }>("/dashboard"),
        ]);
        const barcodes = ofCase.map((tube) => tube.barcode).sort();
        expect(queue.map((tube) => tube.barcode).sort()).toEqual(barcodes);
        // One more is waiting, for the case every test here starts with.
        expect(dashboard.samples.awaitingCollection).toBe(barcodes.length + 1);
        return barcodes;
      };

      const before = await tubes();
      expect(before).toHaveLength(2);
      await go({ remove: [lineOf(fresh, routine)] });
      expect(await tubes()).toHaveLength(1);
      await go({ add: [{ testId: routine.id }] });
      expect(await tubes()).toEqual(before);
    });
  });

  describe("who may", () => {
    it("needs order:update, and billing:create where there is a bill", async () => {
      const as = async (code: string, permissions: readonly string[]) => {
        const person = await seedColleague(dataSource, passwords, alpha, code, permissions);
        return login(person.user.email, person.password);
      };
      const reader = await as("READER", ["order:read", "billing:create"]);
      const editor = await as("EDITOR", ["order:read", "order:update"]);
      const body = { replaces: bill.id, add: [{ testId: sugar.id }] };

      await change(order.id, body, 403, reader);
      expect(await refusal(order.id, body, 403, editor)).toMatch(/new bill/);

      await post(`/invoices/${bill.id}/cancel`);
      await change(order.id, { add: body.add }, 200, editor);
    });

    it("another laboratory's case is not found, nor are its lines or its bill", async () => {
      const beta = await seedTenant(dataSource, passwords, "BETA");
      const theirs = await login(beta.user.email, beta.password);

      await change(order.id, { replaces: bill.id, remove: [lineOf(order, cbc)] }, 404, theirs);
      const mine = await placeCase([{ testId: cbc.id }]);
      await change(mine.id, { remove: [lineOf(order, cbc)] }, 404);
      await change(mine.id, { replaces: bill.id, add: [{ testId: lipid.id }] }, 409);
      expect((await get<Bill>(`/invoices/${bill.id}`)).status).toBe("ISSUED");
    });
  });
});
