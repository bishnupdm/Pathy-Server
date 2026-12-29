import "./platform-environment.js";
import "./environment.js";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";

import { configureApp } from "../src/bootstrap.js";
import type { ListItem } from "../src/platform/master-data/master-data.service.js";
import { createTestingApp, dataOf, errorOf, truncateAll } from "./fixtures.js";
import { Platform } from "./platform-fixtures.js";
import type { Call } from "./platform-fixtures.js";

interface Made {
  id: string;
}
interface Range extends Made {
  lowValue: string;
  highValue: string;
}
interface Detail extends Made {
  name: string;
  price: string;
  status: string;
  parameters: (Made & { code: string; options: Made[]; referenceRanges: Range[] })[];
}

describe("the master list", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let platform: Platform;
  let support: Call;

  beforeAll(async () => {
    const moduleRef = await createTestingApp();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.init();
    dataSource = moduleRef.get(DataSource);
    platform = new Platform(app, dataSource);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await truncateAll(dataSource);
    await platform.reset();
    support = await platform.operator("SUPPORT");
  });

  const made = async (path: string, body: object): Promise<string> =>
    dataOf<Made>(await support("post", `master-data/${path}`, body).expect(201)).id;
  const read = async (id: string): Promise<Detail> =>
    dataOf<Detail>(await support("get", `master-data/tests/${id}`).expect(200));
  const codes = (response: { body: unknown }) =>
    (response.body as { data: { code: string }[] }).data.map(({ code }) => code);
  const log = async () =>
    dataOf<{ action: string; subject: string; detail: string }[]>(
      await support("get", "log?pageSize=100").expect(200),
    )
      .filter(({ action }) => action.startsWith("master."))
      .map(({ action, subject, detail }) => [action, subject, detail].join(" | "));

  /** A blood count, with a number that has a normal range and a choice. */
  async function bloodCount() {
    const departmentId = await made("lists/departments", { name: "Haematology", code: "HAE" });
    const sampleTypeId = await made("lists/sample-types", { name: "Blood", code: "BLD" });
    const id = await made("tests", {
      name: "Blood count",
      code: "CBC",
      departmentId,
      sampleTypeId,
      price: "250",
    });
    const hb = await made(`tests/${id}/parameters`, { name: "Haemoglobin", code: "HB" });
    const smear = await made(`tests/${id}/parameters`, {
      name: "Smear",
      code: "SM",
      dataType: "OPTION",
      displayOrder: 1,
    });
    return { id, hb, smear, departmentId, sampleTypeId };
  }

  it("is edited on the admin site, and each laboratory gets it as it then is", async () => {
    const { id, hb, smear, departmentId } = await bloodCount();
    const ranges = `master-data/tests/${id}/parameters/${hb}/reference-ranges`;
    await support("post", ranges, { gender: "MALE", lowValue: "12", highValue: "17" }).expect(201);
    await support("post", ranges, { gender: "MALE", lowValue: "13", highValue: "17" }).expect(201);
    const women = dataOf<Made>(
      await support("post", ranges, { gender: "FEMALE", lowValue: "12" }).expect(201),
    );
    await support("delete", `${ranges}/${women.id}`).expect(200);
    const options = `tests/${id}/parameters/${smear}/options`;
    const wrong = await made(options, { value: "Nrmal" });
    await made(options, { value: "Normal" });
    await support("delete", `master-data/${options}/${wrong}`).expect(200);
    await support("patch", `master-data/tests/${id}`, {
      price: "300",
      method: "Counter",
      departmentId,
    }).expect(200);
    // The same again says nothing in the log.
    await support("patch", `master-data/tests/${id}`, { price: "300.00" }).expect(200);

    expect(await read(id)).toMatchObject({
      price: "300.00",
      parameters: [
        { code: "HB", referenceRanges: [{ lowValue: "13.0000", highValue: "17.0000" }] },
        { code: "SM", options: [{ value: "Normal" }] },
      ],
    });
    expect((await log()).reverse()).toEqual([
      "master.added | Haematology | Department",
      "master.added | Blood | Specimen type",
      "master.added | Blood count | Test",
      "master.changed | Blood count | Haemoglobin added",
      "master.changed | Blood count | Smear added",
      "master.changed | Blood count | Haemoglobin: normal range set to 12 to 17",
      "master.changed | Blood count | Haemoglobin: normal range set to 13 to 17",
      "master.changed | Blood count | Haemoglobin: normal range set to 12 to any",
      "master.changed | Blood count | Haemoglobin: a normal range removed",
      "master.changed | Blood count | Smear: choice Nrmal added",
      "master.changed | Blood count | Smear: choice Normal added",
      "master.changed | Blood count | Smear: choice Nrmal removed",
      "master.changed | Blood count | price 250.00 to 300.00, method none to Counter",
    ]);

    // Given to one laboratory, then changed: the first keeps what it was given.
    const alpha = await platform.laboratory("ALPHA");
    const beta = await platform.laboratory("BETA");
    const give = (tenantId: string) => support("post", `laboratories/${tenantId}/starter-tests`);
    expect(dataOf(await give(alpha.tenant.id).expect(200))).toEqual({ tests: 1 });
    await support("patch", `master-data/tests/${id}`, { price: "400" }).expect(200);
    const second = await made("tests", { name: "Old", code: "OLD", requiresSpecimen: false });
    await support("put", `master-data/tests/${second}/status`, { status: "INACTIVE" }).expect(200);
    expect(dataOf(await give(beta.tenant.id).expect(200))).toEqual({ tests: 1 });

    const prices = await Promise.all(
      [alpha, beta].map(async (lab) =>
        dataOf<{ code: string; price: string }[]>(
          await (await platform.owner(lab))("get", "tests?status=ALL").expect(200),
        ).map(({ code, price }) => `${code} ${price}`),
      ),
    );
    expect(prices).toEqual([["CBC 300.00"], ["CBC 400.00"]]);
    // And no laboratory can reach the master's own.
    await (await platform.owner(alpha))("get", `tests/${id}`).expect(404);
  });

  it("is searched, filtered and retired like a laboratory's own", async () => {
    const { id, departmentId } = await bloodCount();
    await dataSource.query(`UPDATE "tests" SET "sample_type_id" = NULL WHERE "id" = $1`, [id]);
    await made("tests", { name: "Urea", code: "UREA", price: "90", requiresSpecimen: false });
    const list = async (query: string) =>
      codes(await support("get", `master-data/tests?${query}`).expect(200));

    expect(await list("")).toEqual(["CBC", "UREA"]);
    expect(await list("search=ure")).toEqual(["UREA"]);
    expect(await list(`departmentId=${departmentId}`)).toEqual(["CBC"]);
    expect(await list("attention=true")).toEqual(["CBC"]);
    await support("put", `master-data/tests/${id}/status`, { status: "INACTIVE" }).expect(200);
    expect(await list("")).toEqual(["UREA"]);
    expect(await list("status=INACTIVE")).toEqual(["CBC"]);
    await support("put", `master-data/tests/${id}/status`, { status: "ACTIVE" }).expect(200);

    // The short lists, retired ones as well: a test may still name one.
    const item = `master-data/lists/departments/${departmentId}`;
    await support("patch", item, { name: "Blood science" }).expect(200);
    await support("put", `${item}/status`, { status: "INACTIVE" }).expect(200);
    const lists = dataOf<Record<string, ListItem[]>>(
      await support("get", "master-data/lists").expect(200),
    );
    expect(lists).toEqual({
      departments: [{ id: departmentId, name: "Blood science", code: "HAE", status: "INACTIVE" }],
      "sample-types": [expect.objectContaining({ code: "BLD" })],
      containers: [],
    });
    expect((await log()).slice(0, 4)).toEqual([
      "master.retired | Blood science | Department",
      "master.changed | Blood science | name Haematology to Blood science",
      "master.reinstated | Blood count | Test",
      "master.retired | Blood count | Test",
    ]);
  });

  it("refuses what a laboratory's own screen would", async () => {
    const { id, hb, smear } = await bloodCount();
    const refused = async (status: number, path: string, body: object) =>
      errorOf(await support("post", `master-data/${path}`, body).expect(status)).message;

    expect(await refused(409, "tests", { name: "X", code: "CBC", requiresSpecimen: false })).toBe(
      'The code "CBC" is already used.',
    );
    await refused(400, "tests", { name: "X", code: "X", requiresSpecimen: true });
    const parameters = `tests/${id}/parameters`;
    expect(await refused(409, parameters, { name: "Again", code: "HB" })).toBe(
      'The code "HB" is already used in this test.',
    );
    await refused(400, parameters, {
      name: "Ratio",
      code: "R",
      isCalculated: true,
      formula: "[HB] / [NONE]",
    });
    const ranges = `${parameters}/${hb}/reference-ranges`;
    await refused(400, ranges, { lowValue: "17", highValue: "12" });
    await refused(400, ranges, { ageMin: 9, ageMax: 2, lowValue: "1" });
    await refused(400, `${parameters}/${hb}/options`, { value: "Normal" });
    await made(`${parameters}/${smear}/options`, { value: "Normal" });
    await refused(409, `${parameters}/${smear}/options`, { value: "Normal" });
    await refused(400, "lists/doctors", { name: "X", code: "X" });
  });

  it("reads in a file whole, or not at all", async () => {
    const send = async (content: string, dryRun: boolean) =>
      dataOf<{ applied: boolean; issues: unknown[] }>(
        await support("post", "master-data/tests/import", {
          format: "CSV",
          content,
          dryRun,
        }).expect(200),
      );
    const file = "testName,testCode,price,requiresSpecimen\nUrea,UREA,90,no\nCalcium,CA,120,no";
    expect(await send(file, true)).toMatchObject({ applied: false, issues: [] });
    expect(await send(file, false)).toMatchObject({ applied: true });
    const again = await send(`${file}\nIron,FE,200,no`, false);
    expect(again.applied).toBe(false);
    expect(again.issues).toHaveLength(2);
    expect(codes(await support("get", "master-data/tests").expect(200))).toEqual(["CA", "UREA"]);
    // Only the one that wrote something.
    expect(await log()).toEqual(["master.imported | Tests | 2 tests"]);
  });

  it("is changed by support, begun by an owner and only read by the rest", async () => {
    const alpha = await platform.laboratory("ALPHA");
    const { id } = await bloodCount();
    for (const role of ["BILLING", "VIEWER"] as const) {
      const call = await platform.operator(role);
      await call("get", `master-data/tests/${id}`).expect(200);
      await call("get", "master-data/lists").expect(200);
      await call("patch", `master-data/tests/${id}`, { price: "1" }).expect(403);
      await call("post", "master-data/tests/import", { format: "CSV", content: "x" }).expect(403);
      await call("post", "master-data/lists/containers", { name: "X", code: "X" }).expect(403);
    }
    await support("post", "master-data/start", { tenantId: alpha.tenant.id }).expect(403);
    // Somebody signed in to a laboratory is not an operator, owner or not.
    await (await platform.owner(alpha))("get", "platform/master-data/tests").expect(401);
  });

  it("is no laboratory, wherever they are listed, counted or acted on", async () => {
    await platform.laboratory("ALPHA");
    await bloodCount();
    const [master] = await dataSource.query<{ id: string }[]>(
      `SELECT "id" FROM "tenants" WHERE "status" = 'MASTER'`,
    );
    const id = master?.id ?? "";
    const owner = await platform.operator();

    const listed = await owner("get", "laboratories").expect(200);
    expect(codes(listed)).toHaveLength(1);
    expect((listed.body as { meta: { total: number } }).meta.total).toBe(1);
    expect(dataOf(await owner("get", "master-data/sources").expect(200))).toEqual([]);
    const { months, now } = dataOf<{
      months: { joined: number }[];
      now: Record<string, number>;
    }>(await owner("get", "metrics").expect(200));
    expect(months.at(-1)?.joined).toBe(1);
    expect(now.open).toBe(1);

    await owner("get", `laboratories/${id}`).expect(404);
    await owner("post", `laboratories/${id}/suspend`, { reason: "No" }).expect(404);
    await owner("post", `laboratories/${id}/reopen`).expect(404);
    await owner("post", `laboratories/${id}/close`, { labId: "MASTER000", reason: "" }).expect(404);
    await owner("post", `laboratories/${id}/starter-tests`).expect(404);
    await owner("post", "master-data/start", { tenantId: id }).expect(404);
  });
});
