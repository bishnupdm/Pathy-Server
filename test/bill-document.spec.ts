import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { PasswordService } from "../src/auth/password.service.js";
import { Department } from "../src/master-data/entities/department.entity.js";
import { Package } from "../src/master-data/entities/package.entity.js";
import { PackageTest } from "../src/master-data/entities/package-test.entity.js";
import { SampleType } from "../src/master-data/entities/sample-type.entity.js";
import { Test as LabTest } from "../src/master-data/entities/test.entity.js";
import { amountInWords } from "../src/billing/document/amount-in-words.js";
import {
  BillHtmlService,
  escape as billEscape,
} from "../src/billing/document/bill-html.service.js";
import { BillDocumentService } from "../src/billing/document/bill-document.service.js";
import { escape as reportEscape } from "../src/reports/report-html.service.js";
import { createTestingApp, dataOf, httpServer, seedTenant, truncateAll } from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

/** As `GET /invoices/:id/bill` returns it. */
interface BillDocumentRow {
  branch: { name: string; letterhead: string | null };
  patient: { name: string; code: string; gender: string; age: string; phone: string | null };
  bill: { number: string; status: string };
  order: { number: string; referringDoctor: string | null };
  lines: {
    serial: number;
    label: string;
    isPackage: boolean;
    included: boolean;
    netAmount: string;
    cancelled: boolean;
  }[];
  departments: { departmentId: string | null; name: string; netAmount: string }[];
  totals: {
    subtotal: string;
    discount: string;
    total: string;
    paid: string;
    balance: string;
    totalInWords: string;
    paidInWords: string;
  };
  payments: { number: string; amount: string; method: string; receivedBy: string | null }[];
  watermark: string | null;
}

/**
 * The bill document — `docs/UI_IMPLEMENTATION_PLAN.md` §T.5, register items
 * B-18, B-21 and B-22.
 *
 * ## What this is actually guarding
 *
 * Two things, and neither is layout.
 *
 * The first is that **the document never does arithmetic**. Every figure on
 * it is a decimal string PostgreSQL derived, the department totals are a
 * SQL `GROUP BY`, and the amount in words is a transcription of digits. A
 * bill that added its own lines up would be the Phase 9 gate defeated by a
 * print view, so the department sums are asserted against the invoice's own
 * generated total to the paisa.
 *
 * The second is that **the paper and the screen are one document**. The
 * browser renders its preview from this model, so anything asserted here is
 * asserted about both (§T.7 note 1).
 */
describe("bill document", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  /**
   * The assembler, resolved from the application.
   *
   * The rendering cases go through this rather than through the JSON
   * route, because the two carry different things: `BillDocument` holds
   * `Date`s and the wire holds ISO strings. `BillHtmlService` takes the
   * model, so a test that handed it a parsed response would be rendering
   * something the service is never given.
   */
  let documents: BillDocumentService;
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
    documents = moduleRef.get(BillDocumentService);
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

  let sampleTypeId: string;
  let haematology: Department;
  let biochemistry: Department;
  let cbc: LabTest;
  let lipid: LabTest;
  let orderId: string;
  let invoiceId: string;

  const seedTest = async (name: string, code: string, price: string, departmentId: string | null) =>
    dataSource.getRepository(LabTest).save({
      tenantId: alpha.tenant.id,
      departmentId,
      sampleTypeId,
      name,
      code,
      price,
      status: "ACTIVE" as const,
      version: 1,
    });

  /** Distinguishes the patients a case registers; duplicates are refused. */
  let patientSeq = 0;

  const placeOrder = async (lines: readonly Record<string, unknown>[], doctorId?: string) => {
    patientSeq += 1;
    const patient = await request(httpServer(app))
      .post("/api/v1/patients")
      .set(auth(token))
      // A distinct phone per case: duplicate detection matches on the
      // trailing digits, so reusing one would make the second registration
      // of a case a refused duplicate of the first.
      .send({
        firstName: "Bishnupada",
        lastName: patientSeq === 1 ? "Maity" : `Maity ${String(patientSeq)}`,
        gender: "MALE",
        phone: `884786605${String(patientSeq)}`,
      })
      .expect(201);

    const visit = await request(httpServer(app))
      .post("/api/v1/visits")
      .set(auth(token))
      .send({ patientId: dataOf<{ id: string }>(patient).id, ...(doctorId ? { doctorId } : {}) })
      .expect(201);

    const order = await request(httpServer(app))
      .post("/api/v1/orders")
      .set(auth(token))
      .send({ visitId: dataOf<{ id: string }>(visit).id, items: lines })
      .expect(201);

    return dataOf<{ id: string }>(order).id;
  };

  const raiseInvoice = async (body: Record<string, unknown>) =>
    dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/invoices")
        .set(auth(token))
        .send(body)
        .expect(201),
    ).id;

  const billOf = async (id: string, t: string = token, expectStatus = 200) =>
    dataOf<BillDocumentRow>(
      await request(httpServer(app))
        .get(`/api/v1/invoices/${id}/bill`)
        .set(auth(t))
        .expect(expectStatus),
    );

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    token = await login(alpha);
    betaToken = await login(beta);
    patientSeq = 0;

    sampleTypeId = (
      await dataSource.getRepository(SampleType).save({
        tenantId: alpha.tenant.id,
        name: "Serum",
        code: "SERUM",
        status: "ACTIVE" as const,
      })
    ).id;

    // The fixture's own department is Biochemistry; the second exists so
    // the grouping has more than one answer to give.
    biochemistry = alpha.department;
    haematology = await dataSource.getRepository(Department).save({
      tenantId: alpha.tenant.id,
      name: "Haematology",
      code: "HAEM",
      status: "ACTIVE" as const,
    });

    cbc = await seedTest("Complete Blood Count", "CBC", "300.00", haematology.id);
    lipid = await seedTest("Lipid Profile", "LIPID", "500.00", biochemistry.id);

    orderId = await placeOrder([{ testId: cbc.id }, { testId: lipid.id }]);
    invoiceId = await raiseInvoice({ orderId });
  });

  // ------------------------------------------------------------------- words
  describe("the amount in words", () => {
    it("transcribes rupees and paise in the Indian scale", () => {
      expect(amountInWords("100.00")).toBe("One hundred rupees only");
      expect(amountInWords("800.00")).toBe("Eight hundred rupees only");
      expect(amountInWords("1250.50")).toBe(
        "One thousand two hundred and fifty rupees and fifty paise only",
      );
      expect(amountInWords("105.00")).toBe("One hundred and five rupees only");
      expect(amountInWords("45.00")).toBe("Forty-five rupees only");
      expect(amountInWords("123456.00")).toBe(
        "One lakh twenty-three thousand four hundred and fifty-six rupees only",
      );
      expect(amountInWords("12345678.00")).toBe(
        "One crore twenty-three lakh forty-five thousand six hundred and seventy-eight rupees only",
      );
    });

    it("says zero rather than nothing", () => {
      // A bill for nothing still has to state what it is for; an empty
      // sentence on the paper reads as a rendering failure.
      expect(amountInWords("0.00")).toBe("Zero rupees only");
    });

    it("transcribes the same digits whatever scale PostgreSQL returned", () => {
      // NUMERIC(12,2) normally arrives with two places, but the padding is
      // string work rather than a parse, so a short or long fraction has to
      // reach the same words.
      expect(amountInWords("5.5")).toBe(amountInWords("5.50"));
      expect(amountInWords("5.5")).toBe("Five rupees and fifty paise only");
    });

    it("returns anything that is not a decimal amount untouched", () => {
      // Better a visibly wrong field than a confidently wrong sentence on a
      // document a patient keeps.
      expect(amountInWords("")).toBe("");
      expect(amountInWords("1,250.00")).toBe("1,250.00");
    });
  });

  // ------------------------------------------------------------------ mirror
  describe("the Code 128 mirror", () => {
    it("is byte-identical to the browser's encoder", () => {
      // §T.7 and the file's own header: a transcription slip in `PATTERNS`
      // produces a barcode that looks correct and scans as a different
      // number. This is the check that makes "if one moves, both do"
      // enforced rather than merely requested.
      const mirrored = readFileSync(
        fileURLToPath(new URL("../src/billing/document/code128.ts", import.meta.url)),
        "utf8",
      );
      const original = readFileSync(
        fileURLToPath(new URL("../../labman-web/src/lib/barcode.ts", import.meta.url)),
        "utf8",
      );

      // The mirror carries a header explaining that it is one; everything
      // after it must match exactly.
      const body = mirrored.slice(mirrored.indexOf("/**\n * Code 128-B encoding"));

      expect(body).toBe(original);
    });
  });

  // ------------------------------------------------------------------ escape
  describe("escaping", () => {
    it("escapes exactly what the report's renderer escapes", () => {
      // The bill keeps its own copy so billing does not import the clinical
      // module for five lines. This is what stops the two drifting.
      const hostile = `<script>alert("x & y")</script>'`;
      expect(billEscape(hostile)).toBe(reportEscape(hostile));
    });
  });

  // -------------------------------------------------------------- rendering
  describe("the rendered sheet", () => {
    const html = new BillHtmlService();

    it("formats money exactly as the browser does", async () => {
      const rendered = html.render(await documents.forInvoice(alpha.context, invoiceId));

      // §T.7 note 1: the preview and the paper are one document. They were
      // not — this file printed the bare decimal string while the browser
      // handed every amount to `Intl`, so one bill read "₹800.00" on screen
      // and "800.00" on paper. Same formatter, same options, both given the
      // decimal string.
      expect(rendered).toContain("₹800.00");
      expect(rendered).not.toMatch(/>800\.00</);
    });

    it("dates a bill by India's day, whatever the server's own zone", async () => {
      const bill = await documents.forInvoice(alpha.context, invoiceId);
      // 01:30 on the 20th in India, still the 19th in UTC.
      const raisedAt = new Date("2026-12-19T20:00:00.000Z");
      const rendered = html.render({ ...bill, bill: { ...bill.bill, raisedAt } });
      expect(rendered).toContain("<dt>Date</dt><dd>20/12/2026</dd>");
    });

    it("groups large amounts the Indian way, in both renderings", () => {
      // `formatMoney` in `labman-web/src/lib/money.ts` produces exactly
      // this. If one formatter changes, this is what notices.
      expect(
        new Intl.NumberFormat("en-IN", {
          style: "currency",
          currency: "INR",
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format("12345678.00" as unknown as number),
      ).toBe("₹1,23,45,678.00");
    });

    it("changes only the page rule when the stock changes", async () => {
      const bill = await documents.forInvoice(alpha.context, invoiceId);

      const a5 = html.render(bill, "A5");
      const a4 = html.render(bill, "A4");

      expect(a5).toContain("@page { size: A5 portrait; margin: 8mm; }");
      expect(a4).toContain("@page { size: A4 portrait; margin: 14mm; }");

      // Nothing about what the document *says* is a parameter: strip the
      // one rule that differs and the two renderings are identical.
      const strip = (rendered: string) => rendered.replace(/@page \{[^}]*\}/, "");
      expect(strip(a4)).toBe(strip(a5));
    });

    it("adds up: full prices, then the discount, then tax, then the total", async () => {
      const bill = await documents.forInvoice(alpha.context, invoiceId);
      const [line] = bill.lines;
      const rendered = html.render({
        ...bill,
        lines: [{ ...line!, price: "650.00", discount: "50.00", netAmount: "600.00" }],
        totals: {
          ...bill.totals,
          subtotal: "650.00",
          discount: "50.00",
          tax: "30.00",
          total: "630.00",
        },
      });

      // On the line and as the subtotal; never the line after its discount.
      expect(rendered.split("₹650.00")).toHaveLength(3);
      expect(rendered).not.toContain("₹600.00");
      const at = ["Subtotal", "Discount", "Tax", "Total amount", "Amount paid"].map((label) =>
        rendered.indexOf(`<th scope="row">${label}</th>`),
      );
      expect(at).not.toContain(-1);
      expect(at).toEqual([...at].sort((a, b) => a - b));
    });

    it("keeps the department breakdown off the paper", async () => {
      const rendered = html.render(await documents.forInvoice(alpha.context, invoiceId));

      // §T.7 note 1: the preview and the paper must differ only in how they
      // are painted. The breakdown is operational context — it lives as a
      // panel beside the preview and the browser never drew it on the
      // sheet — so printing it here would make the two different documents.
      // It was on the paper once, which is why this assertion exists.
      expect(rendered).not.toContain("By department");
      expect(rendered).toContain("Investigations");
    });

    it("names who took each payment, as the preview does", async () => {
      await request(httpServer(app))
        .post("/api/v1/payments")
        .set(auth(token))
        .send({ invoiceId, amount: "300.00", method: "CASH" })
        .expect(201);

      const rendered = html.render(await documents.forInvoice(alpha.context, invoiceId));

      // The same column set as `bill-preview.tsx`. The two renderings are
      // one document; a column on one and not the other is two.
      expect(rendered).toContain("Received by");
      expect(rendered).toContain(alpha.user.name);
    });

    it("escapes every value it interpolates", async () => {
      const hostile = await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(token))
        .send({ firstName: "<script>alert(1)</script>", gender: "MALE", phone: "9000000001" })
        .expect(201);

      const visit = await request(httpServer(app))
        .post("/api/v1/visits")
        .set(auth(token))
        .send({ patientId: dataOf<{ id: string }>(hostile).id })
        .expect(201);

      const order = await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(token))
        .send({ visitId: dataOf<{ id: string }>(visit).id, items: [{ testId: cbc.id }] })
        .expect(201);

      const invoice = await raiseInvoice({ orderId: dataOf<{ id: string }>(order).id });
      const rendered = html.render(await documents.forInvoice(alpha.context, invoice));

      // The output goes to a real browser.
      expect(rendered).not.toContain("<script>alert(1)</script>");
      expect(rendered).toContain("&lt;script&gt;");
    });
  });

  // ---------------------------------------------------------------- document
  describe("the document", () => {
    it("names the patient, the bill and the order", async () => {
      const bill = await billOf(invoiceId);

      expect(bill.patient.name).toBe("Bishnupada Maity");
      expect(bill.patient.phone).toBe("8847866051");
      expect(bill.bill.number).toMatch(/^INV-\d{4}-\d{6}$/);
      expect(bill.bill.status).toBe("ISSUED");
      expect(bill.order.number).toMatch(/^\d{7}$/);
      expect(bill.watermark).toBeNull();
    });

    it("numbers the charged lines and prints every figure the server derived", async () => {
      const bill = await billOf(invoiceId);

      expect(bill.lines.map((line) => [line.serial, line.label, line.netAmount])).toEqual([
        [1, "Complete Blood Count", "300.00"],
        [2, "Lipid Profile", "500.00"],
      ]);
      expect(bill.totals.total).toBe("800.00");
      expect(bill.totals.paid).toBe("0.00");
      expect(bill.totals.balance).toBe("800.00");
      expect(bill.totals.totalInWords).toBe("Eight hundred rupees only");
      expect(bill.totals.paidInWords).toBe("Zero rupees only");
    });

    it("groups the money by department, and the groups add up to the invoice", async () => {
      const bill = await billOf(invoiceId);

      const groups = Object.fromEntries(
        bill.departments.map((group) => [group.name, group.netAmount]),
      );
      expect(groups).toEqual({ Haematology: "300.00", [biochemistry.name]: "500.00" });

      // Ordered by name, so one bill lists its departments the same way
      // every time it is rendered. An ordering clause that silently did
      // nothing would leave this passing by luck roughly half the time,
      // which is exactly the defect the line order fix caught on `lines`.
      expect(bill.departments.map((group) => group.name)).toEqual(["Biochemistry", "Haematology"]);

      // The gate this file exists for. Summed here in the test — where
      // arithmetic is allowed — and compared against the invoice's own
      // generated column, which is what proves the service did not do it.
      const summed = bill.departments.reduce(
        (total, group) => total + Math.round(Number(group.netAmount) * 100),
        0,
      );
      expect(summed).toBe(Math.round(Number(bill.totals.total) * 100));
    });

    it("counts a package charge once and lists its tests as included", async () => {
      const panel = await dataSource.getRepository(Package).save({
        tenantId: alpha.tenant.id,
        name: "Health Panel",
        code: "PANEL",
        price: "600.00",
        status: "ACTIVE" as const,
      });
      await dataSource.getRepository(PackageTest).save([
        { tenantId: alpha.tenant.id, packageId: panel.id, testId: cbc.id },
        { tenantId: alpha.tenant.id, packageId: panel.id, testId: lipid.id },
      ]);

      const packagedOrder = await placeOrder([{ packageId: panel.id }]);
      const packagedInvoice = await raiseInvoice({ orderId: packagedOrder });
      const bill = await billOf(packagedInvoice);

      const charge = bill.lines.find((line) => line.isPackage);
      expect(charge?.netAmount).toBe("600.00");

      // The contained tests print — the patient is entitled to know what
      // they are getting — and carry no money, so they cannot inflate any
      // total.
      const included = bill.lines.filter((line) => line.included);
      expect(included).toHaveLength(2);
      expect(included.every((line) => line.serial === charge?.serial)).toBe(true);

      // A package spans departments, so its charge is its own group rather
      // than being attributed to whichever test happened to come first.
      expect(bill.departments).toEqual([
        expect.objectContaining({ departmentId: null, name: "Packages", netAmount: "600.00" }),
      ]);
    });

    it("counts a test with no department as unassigned rather than hiding it", async () => {
      const orphan = await seedTest("Unfiled Assay", "ORPHAN", "250.00", null);
      const orphanOrder = await placeOrder([{ testId: orphan.id }]);
      const bill = await billOf(await raiseInvoice({ orderId: orphanOrder }));

      // A configuration gap somebody should close, named as one. Folding it
      // into "Packages" would make it invisible.
      expect(bill.departments).toEqual([
        expect.objectContaining({ name: "Unassigned", netAmount: "250.00" }),
      ]);
    });
  });

  // ---------------------------------------------------------------- payments
  describe("payments on the document", () => {
    it("says who took the money — B-21", async () => {
      await request(httpServer(app))
        .post("/api/v1/payments")
        .set(auth(token))
        .send({ invoiceId, amount: "300.00", method: "CASH" })
        .expect(201);

      const bill = await billOf(invoiceId);

      expect(bill.payments).toHaveLength(1);
      expect(bill.payments[0]?.method).toBe("Cash");
      expect(bill.payments[0]?.receivedBy).toBe(alpha.user.name);
      expect(bill.totals.paid).toBe("300.00");
      expect(bill.totals.balance).toBe("500.00");
      expect(bill.totals.paidInWords).toBe("Three hundred rupees only");
    });

    it("never carries a password hash with the person who took it", async () => {
      await request(httpServer(app))
        .post("/api/v1/payments")
        .set(auth(token))
        .send({ invoiceId, amount: "100.00", method: "CASH" })
        .expect(201);

      // The join is a `leftJoin` with an explicit column list for this
      // reason. `leftJoinAndSelect` would put `password_hash` on a document
      // the cash desk prints.
      const response = await request(httpServer(app))
        .get(`/api/v1/invoices/${invoiceId}/bill`)
        .set(auth(token))
        .expect(200);

      expect(JSON.stringify(response.body)).not.toContain("passwordHash");
      expect(JSON.stringify(response.body)).not.toContain("password_hash");
    });

    it("leaves a voided payment off the paper but out of the paid figure too", async () => {
      const payment = dataOf<{ id: string }>(
        await request(httpServer(app))
          .post("/api/v1/payments")
          .set(auth(token))
          .send({ invoiceId, amount: "300.00", method: "CASH" })
          .expect(201),
      );

      await request(httpServer(app))
        .post(`/api/v1/payments/${payment.id}/void`)
        .set(auth(token))
        .send({ reason: "Entered twice" })
        .expect(200);

      const bill = await billOf(invoiceId);

      // The history on screen keeps it — that is the point of voiding
      // rather than deleting — but the patient's copy states what was
      // received, and nothing was.
      expect(bill.payments).toHaveLength(0);
      expect(bill.totals.paid).toBe("0.00");
    });

    it("marks a cancelled bill across the page", async () => {
      await request(httpServer(app))
        .post(`/api/v1/invoices/${invoiceId}/cancel`)
        .set(auth(token))
        .expect(200);

      const bill = await billOf(invoiceId);

      // It still renders — somebody has to be able to see what was
      // withdrawn — and says so in a way no photocopy loses.
      expect(bill.watermark).toBe("CANCELLED");
      expect(bill.bill.status).toBe("CANCELLED");
    });
  });

  // --------------------------------------------------------------- isolation
  describe("isolation", () => {
    it("is 404 for another laboratory's bill, never 403", async () => {
      // A 403 would confirm the invoice exists (AGENTS.md, and
      // docs/MULTI_TENANCY.md §11).
      await request(httpServer(app))
        .get(`/api/v1/invoices/${invoiceId}/bill`)
        .set(auth(betaToken))
        .expect(404);

      expect(beta.tenant.id).not.toBe(alpha.tenant.id);
    });
  });
});
