import { deflateSync } from "node:zlib";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { DataSource } from "typeorm";
import request from "supertest";
import cookieParser from "cookie-parser";

import { BranchMembership } from "../src/branch/entities/branch-membership.entity.js";
import { Branch } from "../src/branch/entities/branch.entity.js";
import { PasswordService } from "../src/auth/password.service.js";
import { BillDocumentService } from "../src/billing/document/bill-document.service.js";
import { BillHtmlService } from "../src/billing/document/bill-html.service.js";
import { SampleType } from "../src/master-data/entities/sample-type.entity.js";
import { Test as LabTest } from "../src/master-data/entities/test.entity.js";
import type { DocumentChrome } from "../src/documents/document-chrome.js";
import { DocumentChromeService } from "../src/documents/document-chrome.service.js";
import {
  chromeCss,
  chromeFooterHtml,
  chromeFrameOpen,
  chromeHeaderHtml,
  pdfOptionsFor,
} from "../src/documents/document-chrome.html.js";
import { probeImage } from "../src/files/image-probe.js";
import type { ReportDocument } from "../src/reports/report-document.js";
import { ReportHtmlService } from "../src/reports/report-html.service.js";
import {
  createTestingApp,
  dataOf,
  httpServer,
  seedTenant,
  truncateAll,
  withOneConnection,
} from "./fixtures.js";
import type { TenantFixture, TokenResponse } from "./fixtures.js";

/** As `GET /document-templates/:type` returns it. */
interface TemplateRow {
  id: string;
  theme: string;
  pageImageFileId: string | null;
  branchId: string | null;
  documentType: string;
  name: string;
  status: string;
  pageSize: string;
  textSizePx: number;
  headerMode: string;
  headerFileId: string | null;
  headerHeightMm: number;
  footerHeightMm: number;
  letterheadTopMm: number;
  letterheadBottomMm: number;
  footerMode: string;
  footerAccreditationText: string | null;
  showReferenceRanges: boolean;
  isOverride: boolean;
  currentVersionNumber: number | null;
}

interface BrandingRow {
  name: string | null;
  tagline: string | null;
  logoFileId: string | null;
  primaryColor: string | null;
  fontFamily: string;
}

interface ChromeRow {
  theme: string;
  pageImage: string | null;
  page: { size: string; marginTopMm: number; marginBottomMm: number };
  palette: { primary: string; secondary: string; text: string; accent: string };
  fontStack: string;
  header: {
    mode: string;
    theme: string;
    name: string;
    heightMm: number;
    address: string | null;
    contact: string[];
    contactKinds?: string[];
  } | null;
  footer: { theme: string; heightMm: number; lines: string[]; showPageNumbers: boolean } | null;
  body: { showReferenceRanges: boolean };
  title: string | null;
}

/**
 * A real 64 × 64 PNG, byte for byte.
 *
 * Built here rather than read from a fixture file so the suite has no
 * binary asset to keep: `probeImage` is asserted against these exact bytes,
 * so a transcription error would fail loudly rather than silently weaken
 * the check.
 *
 * **64 on its short edge is deliberate**, and the first version of this
 * fixture was 2 × 2 and refused: `MIN_IMAGE_EDGE` is the floor below which
 * artwork prints visibly soft when scaled into a header band. A fixture
 * that slipped under the guard would be a suite that tested the upload path
 * with the dimension check effectively disabled.
 */
const PNG_64 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAUElEQVR42u3PQQkAAAgEsOthLH/2" +
    "D2IE38JgBZaafi0CAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIC" +
    "ApcFXIKAtRFLwrAAAAAASUVORK5CYII=",
  "base64",
);

/** Smaller than `MIN_IMAGE_EDGE`, to prove the floor is enforced. */
const PNG_2X2 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAACZgbYnAAAAFUlEQVR4nGP8z8DwnwEJMKEL" +
    "DAZBAEUqAQMhHbFwAAAAAElFTkSuQmCC",
  "base64",
);

/**
 * A real PNG of any size, built here rather than kept as a fixture.
 *
 * The suite needs several shapes — A4-proportioned, landscape, far too
 * small — and a binary asset per shape is a set of files nobody can read
 * in a diff. This is the minimal encoder: signature, IHDR, one deflated
 * IDAT, IEND, with a correct CRC on each chunk. `probeImage` reads these
 * same bytes, so a mistake here fails loudly rather than weakening a
 * check.
 */
function pngOf(width: number, height: number): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    // One filter byte per scanline, then RGB triples. The colour is
    // irrelevant; only the dimensions are under test.
    raw[y * (width * 3 + 1)] = 0;
  }

  const table: number[] = [];
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }

  const crc = (buffer: Buffer): number => {
    let c = 0xffffffff;
    for (const byte of buffer) c = (table[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, checksum]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Document templates — `docs/UI_IMPLEMENTATION_PLAN.md` §AD.
 *
 * Added by explicit instruction, outside the phase plan, on the same
 * footing as the bill document (§T) and the reporting register (§U).
 *
 * ## What this is actually guarding
 *
 * Four things, and none of them is layout.
 *
 * The first is that **resolution has one answer**. A branch override beats
 * the tenant default, an inactive override is skipped, and the branch's own
 * legal name and address still beat the laboratory's branding — so the
 * inheritance is asserted at every one of those joints rather than only at
 * the happy one.
 *
 * The second is that **an issued document does not change when its
 * template does.** An invoice is stamped with the version in force when it
 * was raised, and re-rendering it reads the stamp. This is the acceptance
 * criterion the whole versioning design exists for, and it is asserted
 * against the stored snapshot rather than against a rendering, so it holds
 * on a machine with no Chromium.
 *
 * The third is that **nothing is claimed on a laboratory's behalf.** A
 * fresh template's footer carries no accreditation, no certification and no
 * thank-you line, and the resolved chrome's `lines` is empty. A default
 * that shipped one would be a regulatory statement made by this software.
 *
 * The fourth is that **an upload is read, not believed.** A JPEG renamed
 * `.png` is refused, and so is a file that is not an image at all.
 */
describe("document templates", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let passwords: PasswordService;
  let chromes: DocumentChromeService;

  let alpha: TenantFixture;
  let beta: TenantFixture;
  let token: string;
  let betaToken: string;

  beforeAll(async () => {
    const moduleRef = await createTestingApp();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.enableVersioning({ type: VersioningType.URI, prefix: "v" });
    app.setGlobalPrefix("api");
    await app.init();

    dataSource = moduleRef.get(DataSource);
    passwords = moduleRef.get(PasswordService);
    chromes = moduleRef.get(DocumentChromeService);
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

  const templateOf = async (type: string, t: string = token, scope = "") =>
    dataOf<TemplateRow>(
      await request(httpServer(app))
        .get(`/api/v1/document-templates/${type}${scope}`)
        .set(auth(t))
        .expect(200),
    );

  const brandingOf = async (t: string = token) =>
    dataOf<BrandingRow>(
      await request(httpServer(app)).get("/api/v1/branding").set(auth(t)).expect(200),
    );

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
    token = await login(alpha);
    betaToken = await login(beta);
  });

  // ------------------------------------------------------------- retrieval

  describe("retrieval", () => {
    it("creates each document's default on first read, and changes nothing by existing", async () => {
      const report = await templateOf("REPORT");
      const invoice = await templateOf("INVOICE");
      const receipt = await templateOf("RECEIPT");

      expect(report.documentType).toBe("REPORT");
      expect(report.branchId).toBeNull();
      expect(report.isOverride).toBe(false);

      // A report is A4 and a counter document is A5 — the stock each was
      // already printed on before templates existed.
      expect(report.pageSize).toBe("A4");
      expect(invoice.pageSize).toBe("A5");
      expect(receipt.pageSize).toBe("A5");

      // A designed band holds a mark beside four contact rows, which is
      // what moved these from §AD's 30/24 — the numbers are the layout's,
      // not an arbitrary default.
      expect(report.headerHeightMm).toBe(38);
      expect(invoice.headerHeightMm).toBe(28);

      // The head is typeset from branding, not an uploaded design: a
      // laboratory that has never opened this screen has supplied no
      // artwork, and a default of UPLOAD would be unrenderable.
      expect(report.headerMode).toBe("BUILT");
      expect(report.headerFileId).toBeNull();
    });

    it("claims nothing on the laboratory's behalf", async () => {
      const report = await templateOf("REPORT");
      expect(report.footerAccreditationText).toBeNull();

      const chrome = await chromeFor("REPORT");
      expect(chrome.footer?.lines ?? []).toEqual([]);
    });

    it("lists all three documents in one call", async () => {
      const body = await request(httpServer(app))
        .get("/api/v1/document-templates")
        .set(auth(token))
        .expect(200);

      const rows = dataOf<TemplateRow[]>(body);
      expect(rows.map((row) => row.documentType).sort()).toEqual(["INVOICE", "RECEIPT", "REPORT"]);
    });

    it("refuses a document type that does not exist", async () => {
      await request(httpServer(app))
        .get("/api/v1/document-templates/LETTER")
        .set(auth(token))
        .expect(400);
    });
  });

  // ---------------------------------------------------------------- updates

  describe("updates", () => {
    it("changes only what the request names, and writes a version", async () => {
      const before = await templateOf("REPORT");

      const updated = dataOf<TemplateRow>(
        await request(httpServer(app))
          .put("/api/v1/document-templates/REPORT")
          .set(auth(token))
          .send({ headerHeightMm: 42.5, footerAccreditationText: "NABL accredited, M-0001" })
          .expect(200),
      );

      expect(updated.headerHeightMm).toBe(42.5);
      expect(updated.footerAccreditationText).toBe("NABL accredited, M-0001");
      // Untouched by a request that never mentioned it.
      expect(updated.showReferenceRanges).toBe(before.showReferenceRanges);
      expect(updated.pageSize).toBe(before.pageSize);

      // Every write freezes a version, because an issued document is
      // pinned to one.
      expect(updated.currentVersionNumber).toBe((before.currentVersionNumber ?? 0) + 1);
    });

    it("saves with only one database connection to be had", async () => {
      const save = () =>
        withOneConnection(dataSource, () =>
          request(httpServer(app))
            .put("/api/v1/document-templates/REPORT")
            .set(auth(token))
            .send({ headerHeightMm: 41 }),
        );

      // The first save also writes the laboratory's empty branding row.
      expect((await save()).status).toBe(200);
      expect((await save()).status).toBe(200);
    });

    it("refuses an out-of-range measurement rather than storing it", async () => {
      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ headerHeightMm: 400 })
        .expect(400);

      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ marginTopMm: 1 })
        .expect(400);
    });

    it("refuses an uploaded header mode with no image, in a sentence", async () => {
      const response = await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ headerMode: "UPLOAD" })
        .expect(400);

      expect(JSON.stringify(response.body)).toContain("Upload a header image");
    });

    it("puts a template back to its built-in settings", async () => {
      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ headerHeightMm: 61, footerThankYouText: "Thank you" })
        .expect(200);

      const reset = dataOf<TemplateRow>(
        await request(httpServer(app))
          .post("/api/v1/document-templates/REPORT/reset")
          .set(auth(token))
          .expect(200),
      );

      expect(reset.headerHeightMm).toBe(38);
      expect(reset.footerAccreditationText).toBeNull();
      // A reset is itself a version, so a document stamped before it still
      // renders as it did.
      expect(reset.currentVersionNumber).toBeGreaterThan(1);
    });
  });

  // --------------------------------------------------------------- branding

  describe("branding", () => {
    it("is created empty on first read and is shared by every document", async () => {
      const branding = await brandingOf();
      expect(branding.name).toBeNull();
      expect(branding.fontFamily).toBe("HELVETICA");

      await request(httpServer(app))
        .put("/api/v1/branding")
        .set(auth(token))
        .send({ name: "Pramalis Pathology Lab", tagline: "Accurate results." })
        .expect(200);

      // One change, three documents.
      for (const type of ["REPORT", "INVOICE", "RECEIPT"] as const) {
        const chrome = await chromeFor(type);
        expect(chrome.header?.name).toBe("Pramalis Pathology Lab");
      }
    });

    it("loses to a branch that states its own legal name", async () => {
      await request(httpServer(app))
        .put("/api/v1/branding")
        .set(auth(token))
        .send({ name: "Pramalis Pathology Lab", phone: "+91 00000 00000" })
        .expect(200);

      await request(httpServer(app))
        .put(`/api/v1/branches/${alpha.branch.id}/report-identity`)
        .set(auth(token))
        .send({ legalName: "Pramalis Diagnostics Private Limited" })
        .expect(200);

      const chrome = await chromeFor("REPORT");
      // The entity accountable for the document wins; the laboratory's own
      // name is the fallback beneath it (docs/DATABASE.md §5.1).
      expect(chrome.header?.name).toBe("Pramalis Diagnostics Private Limited");
    });

    it("refuses a colour that is not a colour", async () => {
      await request(httpServer(app))
        .put("/api/v1/branding")
        .set(auth(token))
        .send({ primaryColor: "red" })
        .expect(400);

      await request(httpServer(app))
        .put("/api/v1/branding")
        .set(auth(token))
        .send({ primaryColor: "#1B5A53" })
        .expect(200);

      // Stored lower case, so one spelling is one value to compare.
      expect((await brandingOf()).primaryColor).toBe("#1b5a53");
    });

    it("hands the renderer an ink even when the laboratory has chosen none", async () => {
      const chrome = await chromeFor("REPORT");
      expect(chrome.palette.primary).toMatch(/^#[0-9a-f]{6}$/);
      expect(chrome.palette.text).toMatch(/^#[0-9a-f]{6}$/);
      expect(chrome.fontStack).toContain("Helvetica");
    });
  });

  // ---------------------------------------------------------------- uploads

  describe("uploads", () => {
    it("stores a header image and switches the band to it", async () => {
      const updated = dataOf<TemplateRow>(
        await request(httpServer(app))
          .post("/api/v1/document-templates/REPORT/image?band=HEADER")
          .set(auth(token))
          .attach("file", PNG_64, { filename: "head.png", contentType: "image/png" })
          .expect(200),
      );

      // One call, not upload-then-activate: the only reason to upload a
      // header is to print it.
      expect(updated.headerFileId).not.toBeNull();
      expect(updated.headerMode).toBe("UPLOAD");
    });

    it("refuses a file whose bytes are not the type it claims", async () => {
      const response = await request(httpServer(app))
        .post("/api/v1/document-templates/REPORT/image?band=HEADER")
        .set(auth(token))
        .attach("file", Buffer.from("not an image at all"), {
          filename: "head.png",
          contentType: "image/png",
        })
        .expect(400);

      expect(JSON.stringify(response.body)).toContain("not a readable PNG");
    });

    it("refuses a type this system will not embed, whatever it is called", async () => {
      await request(httpServer(app))
        .post("/api/v1/branding/logo")
        .set(auth(token))
        .attach("file", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), {
          filename: "logo.svg",
          contentType: "image/svg+xml",
        })
        .expect(400);
    });

    it("reads the dimensions out of the bytes", () => {
      // The probe is asserted directly as well as through the route: it is
      // the thing standing between an uploaded file and a document, and a
      // transcription error in the signature table would otherwise only
      // show up as a refusal nobody could explain.
      expect(probeImage(PNG_64)).toEqual({ format: "image/png", width: 64, height: 64 });
      expect(probeImage(PNG_2X2)).toEqual({ format: "image/png", width: 2, height: 2 });
      expect(probeImage(Buffer.from("nope"))).toBeNull();
    });

    it("refuses artwork too small to print, naming the size it read", async () => {
      // A readable PNG, and still refused: the bytes parse, the type
      // agrees with the label, and 2 × 2 scaled into a 30mm band is a
      // header nobody can read. That is a different refusal from a corrupt
      // file and says so.
      const response = await request(httpServer(app))
        .post("/api/v1/document-templates/REPORT/image?band=HEADER")
        .set(auth(token))
        .attach("file", PNG_2X2, { filename: "tiny.png", contentType: "image/png" })
        .expect(400);

      expect(JSON.stringify(response.body)).toContain("2 × 2 pixels");
    });

    it("serves a stored image back as bytes, and refuses another laboratory's", async () => {
      await request(httpServer(app))
        .post("/api/v1/document-templates/REPORT/image?band=HEADER")
        .set(auth(token))
        .attach("file", PNG_64, { filename: "head.png", contentType: "image/png" })
        .expect(200);

      const served = await request(httpServer(app))
        .get("/api/v1/document-templates/REPORT/image?band=HEADER")
        .set(auth(token))
        .expect(200);

      expect(served.headers["content-type"]).toBe("image/png");
      expect(served.headers["cache-control"]).toBe("no-store");

      // Beta has its own template, which has no image — never Alpha's.
      await request(httpServer(app))
        .get("/api/v1/document-templates/REPORT/image?band=HEADER")
        .set(auth(betaToken))
        .expect(400);
    });
  });

  // ---------------------------------------------------- branch inheritance

  describe("branch inheritance", () => {
    it("reads the laboratory default until a branch overrides it", async () => {
      const scope = `?branchId=${alpha.branch.id}`;

      const inherited = await templateOf("REPORT", token, scope);
      expect(inherited.isOverride).toBe(false);

      // A read never creates an override: that would be a read deciding to
      // stop inheriting.
      await request(httpServer(app))
        .put(`/api/v1/document-templates/REPORT${scope}`)
        .set(auth(token))
        .send({ headerHeightMm: 50 })
        .expect(400);

      const override = dataOf<TemplateRow>(
        await request(httpServer(app))
          .post(`/api/v1/document-templates/REPORT/override${scope}`)
          .set(auth(token))
          .expect(200),
      );

      expect(override.isOverride).toBe(true);
      expect(override.branchId).toBe(alpha.branch.id);

      await request(httpServer(app))
        .put(`/api/v1/document-templates/REPORT${scope}`)
        .set(auth(token))
        .send({ headerHeightMm: 50 })
        .expect(200);

      // The laboratory default is untouched by a branch's override.
      expect((await templateOf("REPORT")).headerHeightMm).toBe(38);
      expect((await templateOf("REPORT", token, scope)).headerHeightMm).toBe(50);
    });

    it("lets a branch override again after resetting", async () => {
      const scope = `?branchId=${alpha.branch.id}`;

      await request(httpServer(app))
        .post(`/api/v1/document-templates/REPORT/override${scope}`)
        .set(auth(token))
        .expect(200);
      await request(httpServer(app))
        .post(`/api/v1/document-templates/REPORT/reset${scope}`)
        .set(auth(token))
        .expect(200);

      // A reset retires the row rather than deleting it — a version holds a
      // RESTRICT key onto it — so overriding again revives it, and the
      // branch keeps one numbered sequence of versions rather than two.
      const again = dataOf<TemplateRow>(
        await request(httpServer(app))
          .post(`/api/v1/document-templates/REPORT/override${scope}`)
          .set(auth(token))
          .expect(200),
      );

      expect(again.isOverride).toBe(true);
      expect(again.status).toBe("ACTIVE");

      await request(httpServer(app))
        .put(`/api/v1/document-templates/REPORT${scope}`)
        .set(auth(token))
        .send({ headerHeightMm: 36 })
        .expect(200);

      expect((await templateOf("REPORT", token, scope)).headerHeightMm).toBe(36);
    });

    it("starts a new override from what the laboratory prints now", async () => {
      const scope = `?branchId=${alpha.branch.id}`;
      const send = (method: "post" | "put", path: string, body: object = {}) => {
        const url = `/api/v1/document-templates/REPORT${path}`;
        const agent = request(httpServer(app));
        const call = method === "post" ? agent.post(url) : agent.put(url);
        return call.set(auth(token)).send(body).expect(200);
      };

      await send("post", `/override${scope}`);
      await send("put", scope, { headerHeightMm: 50 });
      await send("post", `/reset${scope}`);
      await send("put", "", { headerHeightMm: 44 });

      // Not the 50 this branch had before it was reset.
      const again = dataOf<TemplateRow>(await send("post", `/override${scope}`));
      expect(again.branchId).toBe(alpha.branch.id);
      expect(again.headerHeightMm).toBe(44);
    });

    it("prints a hidden address nowhere in the header", async () => {
      await request(httpServer(app))
        .put("/api/v1/branding")
        .set(auth(token))
        .send({ address: "9 Hidden Lane", website: "lab.test" })
        .expect(200);
      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ headerShowAddress: false })
        .expect(200);

      const { header } = await chromeFor("REPORT");
      expect(header?.address).toBeNull();
      expect(header?.contact).toContain("lab.test");
      expect(header?.contact).not.toContain("9 Hidden Lane");
    });

    it("prints the address once on the plain head, and names every row", async () => {
      const save = (path: string, body: object) =>
        request(httpServer(app)).put(`/api/v1/${path}`).set(auth(token)).send(body).expect(200);

      await save("branding", { address: "9 Lake Lane", website: "lab.test" });
      const designed = (await chromeFor("REPORT")).header;
      expect(designed?.contact).toContain("9 Lake Lane");
      expect(designed?.contactKinds?.[designed.contact.indexOf("lab.test")]).toBe("WEB");

      await save("document-templates/REPORT", { theme: "CLASSIC" });
      const plain = (await chromeFor("REPORT")).header;
      expect(plain?.address).toBe("9 Lake Lane");
      expect(plain?.contact).not.toContain("9 Lake Lane");
    });

    it("falls back to the default when an override is retired", async () => {
      const scope = `?branchId=${alpha.branch.id}`;

      await request(httpServer(app))
        .post(`/api/v1/document-templates/REPORT/override${scope}`)
        .set(auth(token))
        .expect(200);
      await request(httpServer(app))
        .put(`/api/v1/document-templates/REPORT${scope}`)
        .set(auth(token))
        .send({ headerHeightMm: 50 })
        .expect(200);

      // Resetting a branch override restores inheritance — that is what
      // reset means for a row whose whole purpose is to differ.
      await request(httpServer(app))
        .post(`/api/v1/document-templates/REPORT/reset${scope}`)
        .set(auth(token))
        .expect(200);

      const chrome = await chromeFor("REPORT");
      expect(chrome.header?.heightMm).toBe(38);

      // And the read agrees with the resolver: a retired override is not
      // this branch's template, so showing its settings would show an
      // administrator a layout nothing is printed under.
      const read = await templateOf("REPORT", token, scope);
      expect(read.isOverride).toBe(false);
      expect(read.headerHeightMm).toBe(38);
    });
  });

  // ----------------------------------------------------------- the preview

  describe("the preview", () => {
    it("answers with the resolved chrome and a sample that is obviously a sample", async () => {
      const body = await request(httpServer(app))
        .get("/api/v1/document-templates/REPORT/preview")
        .set(auth(token))
        .expect(200);

      const { chrome, document } = dataOf<{
        chrome: ChromeRow;
        document: { watermark: string | null; patient: { name: string } };
      }>(body);

      expect(chrome.page.size).toBe("A4");
      expect(chrome.body.showReferenceRanges).toBe(true);

      // Nothing on a settings screen is a real patient, and the page says
      // so across every rendering of it.
      expect(document.watermark).toBe("PREVIEW");
      expect(document.patient.name).toContain("Sample");
    });

    it("reflects an unsaved-then-saved change", async () => {
      await request(httpServer(app))
        .put("/api/v1/document-templates/INVOICE")
        .set(auth(token))
        .send({ title: "Tax Invoice", showBalanceDue: false })
        .expect(200);

      const chrome = await chromeFor("INVOICE");
      expect(chrome.title).toBe("Tax Invoice");
    });
  });

  // ----------------------------------------------- historical preservation

  /** docs/UI_IMPLEMENTATION_PLAN.md §BQ. */
  describe("the report's text size", () => {
    const save = (body: object) =>
      request(httpServer(app)).put("/api/v1/document-templates/REPORT").set(auth(token)).send(body);

    const resolved = (type: "REPORT" | "INVOICE" | "RECEIPT" = "REPORT") =>
      chromes.forBranch(alpha.context, alpha.branch.id, type);

    /** The size the results print in, and the patient's block. */
    const printed = async (chrome?: DocumentChrome) => {
      const html = new ReportHtmlService().render(
        {
          branch: { name: "Alpha", footer: null },
          patient: { name: "Ananya", code: "P1", gender: "FEMALE", age: "34 y" },
          order: { number: "2600001", priority: "ROUTINE", referringDoctor: null },
          report: null,
          timeline: { registeredAt: null, collectedAt: null, receivedAt: null, reportedAt: null },
          awaiting: [],
          sections: [],
          signatories: [],
          watermark: null,
        } as unknown as ReportDocument,
        chrome ?? (await resolved()),
      );
      const scales = [...html.matchAll(/(?::root|\.parties) \{ --report-text: ([\d.]+)/g)];
      return scales.map((match) => Number((Number(match[1]) * 12.7).toFixed(1)));
    };

    it("starts at what it always was, prints at the size typed, and goes back on reset", async () => {
      expect((await resolved()).body.textSizePx).toBe(12.7);
      expect(await printed()).toEqual([12.7, 12.7]);

      const saved = dataOf<TemplateRow>(await save({ textSizePx: 14.5 }).expect(200));
      expect(saved.textSizePx).toBe(14.5);
      expect(await printed()).toEqual([14.5, 14.5]);

      const reset = await request(httpServer(app))
        .post("/api/v1/document-templates/REPORT/reset")
        .set(auth(token))
        .expect(200);
      expect(dataOf<TemplateRow>(reset).textSizePx).toBe(12.7);
    });

    it("stops the patient's block where its columns would meet", async () => {
      await save({ textSizePx: 18 }).expect(200);
      expect(await printed()).toEqual([18, 16]);

      await save({ pageSize: "A5" }).expect(200);
      expect(await printed()).toEqual([18, 12.7]);

      await save({ textSizePx: 11 }).expect(200);
      expect(await printed()).toEqual([11, 11]);
    });

    it("draws a template from before there was a choice as it was", async () => {
      const chrome = await resolved();
      const body = { ...chrome.body };
      delete body.textSizePx;
      expect(await printed({ ...chrome, body })).toEqual([12.7, 12.7]);
    });

    it("refuses a size that would not fit, here and in the database", async () => {
      await save({ textSizePx: 9.5 }).expect(400);
      await save({ textSizePx: 19 }).expect(400);
      await save({}).expect(200);
      await expect(
        dataSource.query(`UPDATE "document_templates" SET "text_size_px" = 19`),
      ).rejects.toThrow("ck_document_templates_text_size");
    });

    it("goes to a branch that starts from the laboratory's design", async () => {
      await save({ textSizePx: 14 }).expect(200);
      const own = await request(httpServer(app))
        .post(`/api/v1/document-templates/REPORT/override?branchId=${alpha.branch.id}`)
        .set(auth(token));
      expect(dataOf<TemplateRow>(own).textSizePx).toBe(14);
    });

    it("says nothing of it on a bill, so a bill's stored design still matches", async () => {
      expect((await resolved("INVOICE")).body).not.toHaveProperty("textSizePx");
      expect((await resolved("RECEIPT")).body).not.toHaveProperty("textSizePx");
    });
  });

  describe("historical preservation", () => {
    it("pins an invoice to the template version it was raised under", async () => {
      await request(httpServer(app))
        .put("/api/v1/branding")
        .set(auth(token))
        .send({ name: "Before The Rebrand" })
        .expect(200);

      const invoiceId = await raiseInvoiceFor(alpha, token);

      const stampedBefore = await stampOf("invoices", invoiceId);
      expect(stampedBefore).not.toBeNull();

      // The laboratory rebrands, and every setting on the template moves.
      await request(httpServer(app))
        .put("/api/v1/branding")
        .set(auth(token))
        .send({ name: "After The Rebrand", primaryColor: "#1b5a53" })
        .expect(200);
      await request(httpServer(app))
        .put("/api/v1/document-templates/INVOICE")
        .set(auth(token))
        .send({ headerHeightMm: 55, title: "Tax Invoice" })
        .expect(200);

      // What applies now has changed...
      const now = await chromeFor("INVOICE");
      expect(now.header?.name).toBe("After The Rebrand");
      expect(now.header?.heightMm).toBe(55);

      // ...and what that invoice was issued under has not.
      const asIssued = await chromes.forVersion(
        alpha.context,
        stampedBefore,
        alpha.branch.id,
        "INVOICE",
      );
      expect(asIssued.header?.name).toBe("Before The Rebrand");
      expect(asIssued.header?.heightMm).toBe(28);
      expect(asIssued.title).toBeNull();
    });

    it("pins a payment's receipt the same way", async () => {
      const invoiceId = await raiseInvoiceFor(alpha, token);

      const payment = dataOf<{ id: string }>(
        await request(httpServer(app))
          .post("/api/v1/payments")
          .set(auth(token))
          .send({ invoiceId, amount: "100.00", method: "CASH" })
          .expect(201),
      );

      const stamped = await stampOf("payments", payment.id);
      expect(stamped).not.toBeNull();

      await request(httpServer(app))
        .put("/api/v1/document-templates/RECEIPT")
        .set(auth(token))
        .send({ title: "Cash Memo" })
        .expect(200);

      const asIssued = await chromes.forVersion(alpha.context, stamped, alpha.branch.id, "RECEIPT");
      expect(asIssued.title).toBeNull();
      expect((await chromeFor("RECEIPT")).title).toBe("Cash Memo");
    });

    it("puts each branch's own head on its bills and receipts, from the design they share", async () => {
      const north = await dataSource.getRepository(Branch).save({
        tenantId: alpha.tenant.id,
        name: "Alpha North",
        code: "NORTH",
        status: "ACTIVE" as const,
      });
      await dataSource.getRepository(BranchMembership).save({
        tenantId: alpha.tenant.id,
        membershipId: alpha.membership.id,
        branchId: north.id,
      });
      const branches = [
        { id: alpha.branch.id, name: "Main Road" },
        { id: north.id, name: "North Road" },
      ];
      for (const { id, name } of branches) {
        await dataSource.query(`UPDATE "branches" SET "legal_name" = $2 WHERE "id" = $1`, [
          id,
          name,
        ]);
      }
      // Saved once, by somebody who works in both.
      for (const type of ["INVOICE", "RECEIPT"]) {
        await request(httpServer(app))
          .put(`/api/v1/document-templates/${type}`)
          .set(auth(token))
          .send({ headerHeightMm: 30 })
          .expect(200);
      }

      for (const { id, name } of branches) {
        const invoiceId = await raiseInvoiceFor(alpha, token, id);
        const payment = dataOf<{ id: string }>(
          await request(httpServer(app))
            .post("/api/v1/payments")
            .set(auth(token))
            .send({ invoiceId, amount: "100.00", method: "CASH" })
            .expect(201),
        );

        for (const path of [`invoices/${invoiceId}/bill`, `payments/${payment.id}/receipt`]) {
          const { chrome } = dataOf<{ chrome: ChromeRow }>(
            await request(httpServer(app)).get(`/api/v1/${path}`).set(auth(token)).expect(200),
          );
          expect(chrome.header).toMatchObject({ name, heightMm: 30 });
        }
      }
    });

    it("puts a new name on the next bill without the design being saved again", async () => {
      const rename = (name: string) =>
        request(httpServer(app))
          .put("/api/v1/branding")
          .set(auth(token))
          .send({ name })
          .expect(200);
      const headOf = async (stamp: string | null) =>
        (await chromes.forVersion(alpha.context, stamp, alpha.branch.id, "INVOICE")).header?.name;

      await rename("Old Name");
      const first = await stampOf("invoices", await raiseInvoiceFor(alpha, token));
      // The same paper is the same version: a bill does not write one each time.
      expect(await stampOf("invoices", await raiseInvoiceFor(alpha, token))).toBe(first);

      await rename("New Name");
      const next = await stampOf("invoices", await raiseInvoiceFor(alpha, token));

      expect(await headOf(next)).toBe("New Name");
      expect(await headOf(first)).toBe("Old Name");
    });

    it("renders a receipt from the payment, and never from an unpaid invoice", async () => {
      const invoiceId = await raiseInvoiceFor(alpha, token);

      // There is no route from an invoice to a receipt — which is how "do
      // not generate a receipt for an unpaid invoice" is true by
      // construction rather than by a check somebody could forget.
      await request(httpServer(app))
        .get(`/api/v1/invoices/${invoiceId}/receipt`)
        .set(auth(token))
        .expect(404);

      const payment = dataOf<{ id: string }>(
        await request(httpServer(app))
          .post("/api/v1/payments")
          .set(auth(token))
          .send({ invoiceId, amount: "40.00", method: "UPI", reference: "UPI-1" })
          .expect(201),
      );

      const receipt = dataOf<{
        payment: { number: string; amount: string; method: string; reference: string | null };
        invoice: { total: string; previouslyPaid: string; balanceAfter: string };
        amountInWords: string;
      }>(
        await request(httpServer(app))
          .get(`/api/v1/payments/${payment.id}/receipt`)
          .set(auth(token))
          .expect(200),
      );

      expect(receipt.payment.amount).toBe("40.00");
      expect(receipt.payment.method).toBe("UPI");
      expect(receipt.invoice.previouslyPaid).toBe("0");
      // 100.00 charged, 40.00 received: the ledger is PostgreSQL's, to the
      // paisa, and nothing subtracted decimal strings in JavaScript.
      expect(receipt.invoice.balanceAfter).toBe("60.00");
      expect(receipt.amountInWords.toLowerCase()).toContain("forty");
    });

    it("reports the balance as it stood at each payment, not as it stands now", async () => {
      const invoiceId = await raiseInvoiceFor(alpha, token);

      const first = dataOf<{ id: string }>(
        await request(httpServer(app))
          .post("/api/v1/payments")
          .set(auth(token))
          .send({ invoiceId, amount: "40.00", method: "CASH" })
          .expect(201),
      );
      await request(httpServer(app))
        .post("/api/v1/payments")
        .set(auth(token))
        .send({ invoiceId, amount: "60.00", method: "CASH" })
        .expect(201);

      const receipt = dataOf<{ invoice: { previouslyPaid: string; balanceAfter: string } }>(
        await request(httpServer(app))
          .get(`/api/v1/payments/${first.id}/receipt`)
          .set(auth(token))
          .expect(200),
      );

      // The first receipt still says 60.00 was outstanding, which is what
      // the patient was handed. Reporting today's balance would tell them
      // their own receipt had been wrong.
      expect(receipt.invoice.previouslyPaid).toBe("0");
      expect(receipt.invoice.balanceAfter).toBe("60.00");
    });
  });

  // ----------------------------------------------------------- the design

  describe("the designed theme", () => {
    it("is what a new laboratory gets", async () => {
      // The default document should look like a laboratory's letterhead,
      // not like a typeset memo — which is the whole of what §AE was
      // asked for.
      expect((await templateOf("REPORT")).theme).toBe("CURVE");
      expect((await templateOf("INVOICE")).theme).toBe("CURVE");
      expect((await templateOf("RECEIPT")).theme).toBe("CURVE");
    });

    it("brings its own ink, and loses it the moment a laboratory chooses", async () => {
      // A design in undifferentiated black is not a design. But the
      // laboratory's own colours win whichever layout it prints in.
      const shipped = await chromeFor("REPORT");
      expect(shipped.palette.accent).toBe("#17b3a3");
      expect(shipped.palette.primary).toBe("#0f3c4c");

      await request(httpServer(app))
        .put("/api/v1/branding")
        .set(auth(token))
        .send({ accentColor: "#8b1e3f", primaryColor: "#201a2e" })
        .expect(200);

      const chosen = await chromeFor("REPORT");
      expect(chosen.palette.accent).toBe("#8b1e3f");
      expect(chosen.palette.primary).toBe("#201a2e");
    });

    it.each([
      ["BOLD", "#1d3557"],
      ["ELEGANT", "#5a1e3c"],
    ])("draws %s with its own ink and every contact detail", async (theme, primary) => {
      const save = (path: string, body: object) =>
        request(httpServer(app)).put(`/api/v1/${path}`).set(auth(token)).send(body).expect(200);
      await save("branding", {
        name: "Alpha <Labs>",
        phone: "+91 1",
        address: "12 Lake Road",
        registrationNumber: "CIN-1",
      });
      await save("document-templates/REPORT", { theme, footerThankYouText: "Thank you" });

      const chrome = await chromes.forBranch(alpha.context, alpha.branch.id, "REPORT");
      expect(chrome.palette.primary).toBe(primary);

      const header = chromeHeaderHtml(chrome);
      expect(header).toContain("Alpha &lt;Labs&gt;");
      for (const printed of ["+91 1", "12 Lake Road", "Reg. CIN-1", primary]) {
        expect(header).toContain(printed);
      }
      expect(chromeFooterHtml(chrome)).toContain("Thank you");
    });

    it("holds a repeated header clear of every page with the frame, not a margin", async () => {
      // A fixed band pushed into an @page margin prints across the foot of
      // the page before, which is what every built report did.
      const chrome = await chromes.forBranch(alpha.context, alpha.branch.id, "REPORT");
      const css = chromeCss(chrome);
      expect(css).toMatch(/margin: 0\s*;/);
      expect(css).not.toMatch(/[^-](top|bottom): -/);
      expect(chromeFrameOpen(chrome)).toContain("<thead>");

      // A transformed path is dropped from the second page on.
      expect(chromeHeaderHtml(chrome) + chromeFooterHtml(chrome)).not.toContain("transform=");

      const once = await chromes.forBranch(alpha.context, alpha.branch.id, "RECEIPT");
      expect(chromeFrameOpen(once)).toBe("");
      expect(chromeCss(once)).not.toContain("position: fixed; left");
    });

    it("prints a bill on the paper asked for, numbered, with its footer at the foot", async () => {
      const chrome = await chromes.forBranch(alpha.context, alpha.branch.id, "INVOICE");
      const bill = await app
        .get(BillDocumentService)
        .forInvoice(alpha.context, await raiseInvoiceFor(alpha, token));
      const rendered = new BillHtmlService().render(bill, "A4", {
        ...chrome,
        page: { ...chrome.page, size: "A5" },
        body: { ...chrome.body, showBarcode: false },
      });

      // The template's own page rule comes last, and used to win.
      expect(rendered.match(/size: A[45]/g)?.at(-1)).toBe("size: A4");
      expect(rendered).toMatch(/\.sheet \{ min-height: \d/);
      expect(rendered).not.toContain('<svg class="barcode"');
      expect(rendered).toContain(`<dt>Bill no.</dt><dd>${bill.bill.number}</dd>`);
    });

    it("keeps CLASSIC on the ink it always had, so configuring nothing stays a no-op", async () => {
      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ theme: "CLASSIC" })
        .expect(200);

      const chrome = await chromeFor("REPORT");
      expect(chrome.palette.primary).toBe("#16181d");
      expect(chrome.header?.theme).toBe("CLASSIC");
    });

    it("claims nothing in its badge strip until the laboratory writes one", async () => {
      // The design this came from carries NABL and ISO badges. Shipping
      // those as defaults would assert two accreditations on behalf of
      // every tenant that installs this software.
      expect((await chromeFor("REPORT")).footer?.lines ?? []).toEqual([]);

      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ footerAccreditationText: "NABL Accredited Laboratory" })
        .expect(200);

      expect((await chromeFor("REPORT")).footer?.lines).toEqual(["NABL Accredited Laboratory"]);
    });

    it("orders the claims so the three badge slots line up with their columns", async () => {
      // The strip draws the first three, and the browser's editor writes
      // back to the column at each position. If this order moves, a
      // laboratory's motto lands in its accreditation field.
      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({
          footerAccreditationText: "NABL Accredited Laboratory",
          footerCertificationText: "ISO 15189:2012 Certified",
          footerThankYouText: "Your Health Our Priority",
          footerRegistrationText: "Reg. 12345",
        })
        .expect(200);

      expect((await chromeFor("REPORT")).footer?.lines).toEqual([
        "NABL Accredited Laboratory",
        "ISO 15189:2012 Certified",
        "Your Health Our Priority",
        "Reg. 12345",
      ]);
    });

    it("lists the website as its own row, and drops it when withheld", async () => {
      await request(httpServer(app))
        .put("/api/v1/branding")
        .set(auth(token))
        .send({ phone: "+91 1", email: "a@b.test", website: "x.test" })
        .expect(200);

      expect((await chromeFor("REPORT")).header?.name).toBeTruthy();

      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ headerShowWebsite: false })
        .expect(200);

      const chrome = await chromeFor("REPORT");
      expect(JSON.stringify(chrome.header)).not.toContain("x.test");
    });
  });

  // --------------------------------------------- the full-page letterhead

  describe("a whole-page letterhead", () => {
    /** A4-shaped: 210 × 297 in proportion, well above the size floor. */
    const PNG_A4 = pngOf(210, 297);

    it("is taken as one image, and switches the document to it", async () => {
      const updated = dataOf<TemplateRow>(
        await request(httpServer(app))
          .post("/api/v1/document-templates/REPORT/image?band=PAGE")
          .set(auth(token))
          .attach("file", PNG_A4, { filename: "page.png", contentType: "image/png" })
          .expect(200),
      );

      expect(updated.pageImageFileId).not.toBeNull();
      expect(updated.headerMode).toBe("FULL_PAGE");
    });

    it("refuses artwork that is not shaped like the page", async () => {
      // It will be printed edge to edge, so a shape that is not A4 is
      // stretched — and a laboratory finds that out on paper.
      const response = await request(httpServer(app))
        .post("/api/v1/document-templates/REPORT/image?band=PAGE")
        .set(auth(token))
        .attach("file", pngOf(300, 200), { filename: "wide.png", contentType: "image/png" })
        .expect(400);

      expect(JSON.stringify(response.body)).toContain("not an A4 page");
    });

    it("draws no band, and keeps the letterhead's own space clear", async () => {
      await request(httpServer(app))
        .post("/api/v1/document-templates/REPORT/image?band=PAGE")
        .set(auth(token))
        .attach("file", PNG_A4, { filename: "page.png", contentType: "image/png" })
        .expect(200);

      const chrome = await chromeFor("REPORT");

      // Measured from the paper's edge, so no margin is added on top.
      expect(chrome.pageImage).toMatch(/^data:image\/png;base64,/);
      expect(chrome.header?.heightMm).toBe(50);
      expect(chrome.footer?.heightMm).toBe(38);
      expect(chrome.page).toMatchObject({ marginTopMm: 0, marginBottomMm: 0 });
    });

    it("keeps the letterhead's space and the design's heights apart", async () => {
      await request(httpServer(app))
        .post("/api/v1/document-templates/REPORT/image?band=PAGE")
        .set(auth(token))
        .attach("file", PNG_A4, { filename: "page.png", contentType: "image/png" })
        .expect(200);
      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ letterheadTopMm: 90, letterheadBottomMm: 20, footerMode: "NONE" })
        .expect(200);

      // The clear space holds even where the design has no footer.
      const letterhead = await chromeFor("REPORT");
      expect(letterhead.header?.heightMm).toBe(90);
      expect(letterhead.footer?.heightMm).toBe(20);

      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ headerMode: "BUILT", footerMode: "BUILT", headerHeightMm: 41 })
        .expect(200);

      const design = await chromeFor("REPORT");
      expect(design.header?.heightMm).toBe(41);
      expect(design.footer?.heightMm).toBe(26);
      expect(design.page.marginTopMm).toBe(12);
      expect(await templateOf("REPORT")).toMatchObject({
        letterheadTopMm: 90,
        letterheadBottomMm: 20,
      });
    });

    it("goes back to the header there was before the letterhead", async () => {
      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ headerMode: "NONE" })
        .expect(200);
      await request(httpServer(app))
        .post("/api/v1/document-templates/REPORT/image?band=PAGE")
        .set(auth(token))
        .attach("file", PNG_A4, { filename: "page.png", contentType: "image/png" })
        .expect(200);

      const cleared = dataOf<TemplateRow>(
        await request(httpServer(app))
          .delete("/api/v1/document-templates/REPORT/image?band=PAGE")
          .set(auth(token))
          .expect(200),
      );
      expect(cleared.headerMode).toBe("NONE");
    });

    it("numbers the pages above the letterhead's foot, except on older versions", async () => {
      await request(httpServer(app))
        .post("/api/v1/document-templates/REPORT/image?band=PAGE")
        .set(auth(token))
        .attach("file", PNG_A4, { filename: "page.png", contentType: "image/png" })
        .expect(200);

      const chrome = await chromes.forBranch(alpha.context, alpha.branch.id, "REPORT");
      expect(pdfOptionsFor(chrome).pageNumbers).toMatchObject({ bottomMm: 38 });

      const { footer } = chrome;
      if (footer === null) throw new Error("The letterhead has no foot.");
      const { numbersOnLetterhead, ...before } = footer;
      expect(numbersOnLetterhead).toBe(true);
      expect(pdfOptionsFor({ ...chrome, footer: before })).toEqual({});
    });

    it("gives the bands back when the mode is switched away", async () => {
      await request(httpServer(app))
        .post("/api/v1/document-templates/REPORT/image?band=PAGE")
        .set(auth(token))
        .attach("file", PNG_A4, { filename: "page.png", contentType: "image/png" })
        .expect(200);

      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ headerMode: "BUILT" })
        .expect(200);

      // The artwork is kept, not discarded — switching back must not mean
      // uploading it again.
      const template = await templateOf("REPORT");
      expect(template.pageImageFileId).not.toBeNull();
      expect((await chromeFor("REPORT")).pageImage).toBeNull();
    });

    it("refuses the mode with no artwork behind it", async () => {
      const response = await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ headerMode: "FULL_PAGE" })
        .expect(400);

      expect(JSON.stringify(response.body)).toContain("full-page letterhead");
    });
  });

  // ------------------------------------------------------------ concurrency

  describe("concurrency", () => {
    it("creates one default when several requests race for it", async () => {
      // Read-then-insert: without `ensureDefault` resolving the unique
      // violation, two of these would both read nothing, both insert, and
      // one would 500. It is not hypothetical — `billing.spec.ts`'s
      // concurrent invoice cases hit exactly this, which in production is
      // the first two bills raised at a laboratory that has never opened
      // the templates screen.
      const answers = await Promise.all(
        Array.from({ length: 5 }, () =>
          request(httpServer(app))
            .get("/api/v1/document-templates/REPORT")
            .set(auth(token))
            .expect(200),
        ),
      );

      const ids = new Set(answers.map((answer) => dataOf<TemplateRow>(answer).id));
      expect(ids.size).toBe(1);
    });

    it("numbers versions densely when several writes race", async () => {
      await templateOf("REPORT");

      // The template's row is locked before the next number is read, so
      // PostgreSQL serialises these rather than letting two of them claim
      // the same version number.
      const answers = await Promise.all(
        [31, 32, 33, 34].map((height) =>
          request(httpServer(app))
            .put("/api/v1/document-templates/REPORT")
            .set(auth(token))
            .send({ headerHeightMm: height })
            .expect(200),
        ),
      );

      const numbers = answers
        .map((answer) => dataOf<TemplateRow>(answer).currentVersionNumber)
        .sort((left, right) => (left ?? 0) - (right ?? 0));

      expect(new Set(numbers).size).toBe(numbers.length);
      expect(numbers.at(-1)).toBe(numbers.length);
    });
  });

  // -------------------------------------------------------------- isolation

  describe("isolation and permissions", () => {
    it("keeps one laboratory's branding out of another's documents", async () => {
      await request(httpServer(app))
        .put("/api/v1/branding")
        .set(auth(token))
        .send({ name: "Alpha Pathology" })
        .expect(200);

      const betaBranding = await brandingOf(betaToken);
      expect(betaBranding.name).toBeNull();

      const betaChrome = await chromes.forBranch(beta.context, beta.branch.id, "REPORT");
      expect(betaChrome.header?.name).not.toBe("Alpha Pathology");
    });

    it("gives two laboratories two templates under one document type", async () => {
      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(token))
        .send({ headerHeightMm: 44 })
        .expect(200);

      expect((await templateOf("REPORT", betaToken)).headerHeightMm).toBe(38);
    });

    it("refuses a caller who may read settings but not change them", async () => {
      const reader = await seedTenant(dataSource, passwords, "READER", ["tenant:read"]);
      const readerToken = await login(reader);

      await request(httpServer(app))
        .get("/api/v1/document-templates/REPORT")
        .set(auth(readerToken))
        .expect(200);

      await request(httpServer(app))
        .put("/api/v1/document-templates/REPORT")
        .set(auth(readerToken))
        .send({ headerHeightMm: 44 })
        .expect(403);

      await request(httpServer(app))
        .put("/api/v1/branding")
        .set(auth(readerToken))
        .send({ name: "Nope" })
        .expect(403);
    });

    it("refuses a caller with no laboratory-settings grant at all", async () => {
      const none = await seedTenant(dataSource, passwords, "NONE", ["patient:read"]);
      const noneToken = await login(none);

      await request(httpServer(app))
        .get("/api/v1/document-templates/REPORT")
        .set(auth(noneToken))
        .expect(403);
    });
  });

  // ------------------------------------------------------------- internals

  /** The resolved chrome, as the preview route hands it over. */
  async function chromeFor(type: string, scope = ""): Promise<ChromeRow> {
    const body = await request(httpServer(app))
      .get(`/api/v1/document-templates/${type}/preview${scope}`)
      .set(auth(token))
      .expect(200);

    return dataOf<{ chrome: ChromeRow }>(body).chrome;
  }

  /** The template version a document was stamped with, read from the row. */
  async function stampOf(table: string, id: string): Promise<string | null> {
    const [row] = await dataSource.query<{ template_version_id: string | null }[]>(
      `SELECT "template_version_id" FROM "${table}" WHERE "id" = $1`,
      [id],
    );
    return row?.template_version_id ?? null;
  }

  /** One patient, one visit, one order of one ₹100 test, and its invoice. */
  async function raiseInvoiceFor(
    fixture: TenantFixture,
    t: string,
    branchId = fixture.branch.id,
  ): Promise<string> {
    const sampleType = await dataSource.getRepository(SampleType).save({
      tenantId: fixture.tenant.id,
      name: "Serum",
      code: `SERUM-${Math.random().toString(36).slice(2, 8)}`,
      status: "ACTIVE" as const,
    });

    const test = await dataSource.getRepository(LabTest).save({
      tenantId: fixture.tenant.id,
      departmentId: fixture.department.id,
      sampleTypeId: sampleType.id,
      name: "Lipid profile",
      code: `LIPID-${Math.random().toString(36).slice(2, 8)}`,
      price: "100.00",
      status: "ACTIVE" as const,
      version: 1,
    });

    const patient = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/patients")
        .set(auth(t))
        .send({
          firstName: "Ananya",
          lastName: `Sample ${Math.random().toString(36).slice(2, 6)}`,
          gender: "FEMALE",
        })
        .expect(201),
    );

    const visit = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/visits")
        .set(auth(t))
        .send({ patientId: patient.id, branchId })
        .expect(201),
    );

    const order = dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/orders")
        .set(auth(t))
        .send({ visitId: visit.id, items: [{ testId: test.id }] })
        .expect(201),
    );

    return dataOf<{ id: string }>(
      await request(httpServer(app))
        .post("/api/v1/invoices")
        .set(auth(t))
        .send({ orderId: order.id })
        .expect(201),
    ).id;
  }
});
