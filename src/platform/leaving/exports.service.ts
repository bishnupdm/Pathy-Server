import { createHash, randomBytes } from "node:crypto";

import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { DataSource } from "typeorm";
import type { QueryRunner } from "typeorm";

import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { FilesService } from "../../files/files.service.js";
import { ReportPdfService } from "../../reports/report-pdf.service.js";
import { systemContext } from "../../tenant/types/tenant-context.js";
import { PlatformEmailsService } from "../billing/platform-emails.service.js";
import { PlatformLogService } from "../platform-log.service.js";
import type { Actor } from "../platform-log.service.js";
import { exportedTables } from "./laboratory-tables.js";
import { zip } from "./zip.js";
import type { ZipEntry } from "./zip.js";

export interface FileMonth {
  /** "2026-12". */
  month: string;
  files: number;
}

const TICKET_MINUTES = 5;
/** Each holds a database connection for as long as somebody's line takes. */
const AT_ONCE = 2;
const ROWS = 500;
const monthOf = (time: string) => `to_char(${time} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM')`;

const REPORT_NAME = `'reports/' || r."report_number" || ' version ' || v."version_number"`;

/** A laboratory's files: the ones it stored, and the reports, drawn as they are read. */
const FILES = `
  SELECT ${monthOf(`f."created_at"`)} AS "month", f."created_at" AS "at",
         f."storage_provider" AS "provider", f."storage_key" AS "key",
         f."id",
         CASE WHEN v."id" IS NULL THEN 'pictures/' || f."id" ELSE ${REPORT_NAME} END AS "name"
    FROM "files" f
    LEFT JOIN "report_versions" v ON v."file_id" = f."id" AND v."tenant_id" = f."tenant_id"
    LEFT JOIN "reports" r ON r."id" = v."report_id"
   WHERE f."tenant_id" = $1
  UNION ALL
  SELECT ${monthOf(`v."generated_at"`)}, v."generated_at", NULL, NULL, v."id", ${REPORT_NAME}
    FROM "report_versions" v JOIN "reports" r ON r."id" = v."report_id"
   WHERE v."tenant_id" = $1 AND v."file_id" IS NULL`;

interface Sheet {
  /** What each column is called, and the SQL for it. */
  readonly columns: Readonly<Record<string, string>>;
  readonly from: string;
}

const local = (time: string) =>
  `to_char(${time} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI')`;
const PATIENT = `concat_ws(' ', p."first_name", p."last_name")`;

/** Two for a person to read. The rest is a file for each table, by id. */
const CASES: Sheet = {
  columns: {
    Case: `o."order_number"`,
    Registered: local(`o."created_at"`),
    Branch: `b."name"`,
    "Patient ID": `p."patient_code"`,
    Patient: PATIENT,
    Sex: `p."gender"`,
    "Date of birth": `p."date_of_birth"`,
    Phone: `p."phone"`,
    "Referred by": `d."name"`,
    Tests: `(SELECT string_agg(x."name", ', ' ORDER BY x."name") FROM "order_items" i
               JOIN "tests" x ON x."id" = i."test_id" WHERE i."order_id" = o."id")`,
    Status: `o."status"`,
    Total: `o."net_amount"`,
    Paid: `(SELECT v."paid_amount" FROM "invoices" v
             WHERE v."order_id" = o."id" AND v."status" <> 'CANCELLED' LIMIT 1)`,
  },
  from: `
    FROM "orders" o
    JOIN "branches" b ON b."id" = o."branch_id"
    JOIN "patients" p ON p."id" = o."patient_id"
    JOIN "visits" s ON s."id" = o."visit_id"
    LEFT JOIN "doctors" d ON d."id" = s."doctor_id"
   WHERE o."tenant_id" = $1 ORDER BY o."created_at"`,
};
const RESULTS: Sheet = {
  columns: {
    Case: `o."order_number"`,
    "Patient ID": `p."patient_code"`,
    Patient: PATIENT,
    Test: `x."name"`,
    Measured: `t."name"`,
    Result: `coalesce(r."value_numeric"::text, r."value_text")`,
    Unit: `r."unit"`,
    Flag: `r."flag"`,
    Status: `r."status"`,
    Verified: local(`r."verified_at"`),
  },
  from: `
    FROM "results" r
    JOIN "test_parameters" t ON t."id" = r."test_parameter_id"
    JOIN "order_items" i ON i."id" = r."order_item_id"
    JOIN "tests" x ON x."id" = i."test_id"
    JOIN "orders" o ON o."id" = i."order_id"
    JOIN "patients" p ON p."id" = o."patient_id"
   WHERE r."tenant_id" = $1 ORDER BY o."created_at", x."name", t."display_order"`,
};
/**
 * A spreadsheet runs anything that starts like a formula: a name typed as
 * `=HYPERLINK(…)`, or a result of `+ve`. An apostrophe in front stops it, and a
 * negative number is left alone, as in the browser's own files. The other
 * files are exact, because another system reads those.
 */
const forReading = ({ columns, from }: Sheet): Sheet => ({
  columns: Object.fromEntries(
    Object.entries(columns).map(([name, value]) => [
      name,
      `regexp_replace((${value})::text, '^([=+@\\t\\r]|-.*[^0-9.])', '''\\1')`,
    ]),
  ),
  from,
});
const PEOPLE: Sheet = {
  columns: {
    id: `u."id"`,
    name: `u."name"`,
    email: `u."email"`,
    phone: `u."phone"`,
    status: `m."status"`,
    is_owner: `m."is_owner"`,
  },
  from: `
    FROM "tenant_memberships" m JOIN "users" u ON u."id" = m."user_id"
   WHERE m."tenant_id" = $1 ORDER BY u."name"`,
};

/**
 * A laboratory taking a copy of everything it has (docs/SAAS_PLAN.md §7).
 *
 * Asking gives a ticket and the ticket gives the file, once and within
 * minutes: a browser cannot send a sign-in with a download, and a link that
 * went on working would be every patient's record at one address.
 */
@Injectable()
export class ExportsService {
  private running = 0;

  constructor(
    private readonly dataSource: DataSource,
    private readonly files: FilesService,
    private readonly reports: ReportPdfService,
    private readonly emails: PlatformEmailsService,
    private readonly log: PlatformLogService,
  ) {}

  /** Files are downloaded a month at a time: a year of reports is long to draw. */
  months(tenantId: string): Promise<FileMonth[]> {
    return this.dataSource.query<FileMonth[]>(
      `SELECT "month", count(*)::int AS "files" FROM (${FILES}) "each"
        GROUP BY 1 ORDER BY 1 DESC`,
      [tenantId],
    );
  }

  /** `month` for that month's files, and null for the records. */
  async begin(
    actor: Actor,
    tenantId: string,
    to: { name: string; email: string },
    month: string | null,
  ): Promise<{ ticket: string }> {
    // Here first, where the page can still say so: a download that is refused
    // takes the browser away to the refusal.
    this.assertRoom();
    const ticket = randomBytes(32).toString("base64url");
    await this.dataSource.transaction(async (manager) => {
      const [made] = await manager.query<{ id: string; lab: string }[]>(
        `INSERT INTO "data_exports" ("tenant_id", "month", "token_hash", "expires_at")
         VALUES ($1, $2, $3, now() + make_interval(mins => ${String(TICKET_MINUTES)}))
         RETURNING "id", (SELECT "name" FROM "tenants" WHERE "id" = $1) AS "lab"`,
        [tenantId, month, digest(ticket)],
      );
      if (!made) throw new Error("The download was not started.");
      const what = month === null ? "all records" : `the files of ${month}`;
      await this.log.record(manager, actor, "data.exported", {
        tenantId,
        subject: made.lab,
        detail: what,
      });
      // To the owner's own address: they should hear of it if it was not them.
      await this.emails.queue(manager, {
        about: `export:${made.id}`,
        tenantId,
        to: to.email,
        subject: `${made.lab}: data was downloaded`,
        letter: {
          name: to.name,
          lines: [
            `Somebody signed in as you downloaded ${what} of ${made.lab}.`,
            "If that was not you, change your password now and tell us.",
          ],
        },
      });
    });
    return { ticket };
  }

  async open(ticket: string): Promise<{ name: string; parts: AsyncGenerator<Buffer> }> {
    this.assertRoom();
    const [rows] = await this.dataSource.query<
      [{ tenant_id: string; month: string | null }[], number]
    >(
      `UPDATE "data_exports" SET "downloaded_at" = now()
        WHERE "token_hash" = $1 AND "downloaded_at" IS NULL AND "expires_at" > now()
        RETURNING "tenant_id", "month"`,
      [digest(ticket)],
    );
    if (!rows[0]) {
      throw new NotFoundException({
        code: ApiErrorCode.NOT_FOUND,
        message: "This download was already used or has run out. Start it again.",
      });
    }
    return this.make(rows[0].tenant_id, rows[0].month);
  }

  private assertRoom(): void {
    if (this.running < AT_ONCE) return;
    throw new ServiceUnavailableException({
      code: ApiErrorCode.SERVICE_UNAVAILABLE,
      message: "Others are downloading at the moment. Try again in a few minutes.",
    });
  }

  /** The file itself. Also what the script on the server writes to disk. */
  async make(
    tenantId: string,
    month: string | null,
  ): Promise<{ name: string; parts: AsyncGenerator<Buffer> }> {
    const [lab] = await this.dataSource.query<{ code: string; name: string; today: string }[]>(
      `SELECT "code", "name",
              to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS "today"
         FROM "tenants" WHERE "id" = $1`,
      [tenantId],
    );
    if (!lab) {
      throw new UnprocessableEntityException({
        code: ApiErrorCode.NOT_FOUND,
        message: "No such laboratory.",
      });
    }
    return {
      name: `${lab.code}-${month === null ? `records-${lab.today}` : `files-${month}`}.zip`,
      parts: this.counted(
        zip(month === null ? this.records(tenantId, lab.name) : this.month(tenantId, month)),
      ),
    };
  }

  private async *counted(parts: AsyncGenerator<Buffer>): AsyncGenerator<Buffer> {
    this.running += 1;
    try {
      yield* parts;
    } finally {
      this.running -= 1;
    }
  }

  /** All of it as it was at one moment, however long it takes to read. */
  private async *records(tenantId: string, lab: string): AsyncGenerator<ZipEntry> {
    const runner = this.dataSource.createQueryRunner();
    try {
      await runner.startTransaction("REPEATABLE READ");
      yield { name: "READ ME.txt", data: only(readMe(lab)) };
      yield { name: "Cases.csv", data: csv(runner, forReading(CASES), tenantId) };
      yield { name: "Results.csv", data: csv(runner, forReading(RESULTS), tenantId) };
      yield { name: "records/people.csv", data: csv(runner, PEOPLE, tenantId) };
      for (const { name, columns } of await exportedTables(runner.manager)) {
        const sheet: Sheet = {
          columns: Object.fromEntries(columns.map((column) => [column, `"${column}"`])),
          from: `FROM "${name}" WHERE "tenant_id" = $1
                  ${columns.includes("created_at") ? `ORDER BY "created_at"` : ""}`,
        };
        yield { name: `records/${name}.csv`, data: csv(runner, sheet, tenantId) };
      }
      await runner.commitTransaction();
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  }

  private async *month(tenantId: string, month: string): AsyncGenerator<ZipEntry> {
    const files = await this.dataSource.query<
      { id: string; provider: string | null; key: string | null; name: string }[]
    >(
      `SELECT "id", "provider", "key", "name" FROM (${FILES}) "each" WHERE "month" = $2 ORDER BY "at"`,
      [tenantId, month],
    );
    const context = systemContext(tenantId);
    const lost: string[] = [];
    for (const { id, provider, key, name } of files) {
      const stored = provider !== null && key !== null;
      const file = `${name}${stored ? (/\.\w+$/.exec(key)?.[0] ?? "") : ".pdf"}`;
      const bytes = stored
        ? await this.files.bytes(provider, key)
        : await this.reports.ofVersion(context, id).catch(() => null);
      if (bytes === null) lost.push(file);
      else yield { name: file, data: only(bytes) };
    }
    if (lost.length > 0) {
      const words = "These are recorded, and could not be read or made just now:";
      yield { name: "MISSING.txt", data: only([words, "", ...lost, ""].join("\n")) };
    }
  }
}

/** PostgreSQL writes each line, so no amount or date passes through a number here. */
async function* csv(runner: QueryRunner, sheet: Sheet, tenantId: string): AsyncGenerator<string> {
  // Excel reads UTF-8 only when the file begins by saying so.
  yield `\ufeff${Object.keys(sheet.columns).join(",")}\r\n`;
  const values = Object.values(sheet.columns).map(
    (value) => `coalesce('"' || replace((${value})::text, '"', '""') || '"', '')`,
  );
  await runner.query(
    `DECLARE "part" NO SCROLL CURSOR FOR SELECT ${values.join(` || ',' || `)} AS "line" ${sheet.from}`,
    [tenantId],
  );
  for (;;) {
    const rows = (await runner.query(`FETCH ${String(ROWS)} FROM "part"`)) as { line: string }[];
    if (rows.length > 0) yield rows.map((row) => `${row.line}\r\n`).join("");
    if (rows.length < ROWS) break;
  }
  await runner.query(`CLOSE "part"`);
}

async function* only(value: string | Buffer): AsyncGenerator<string | Buffer> {
  yield await Promise.resolve(value);
}

const digest = (ticket: string): string => createHash("sha256").update(ticket).digest("hex");

const readMe = (lab: string): string =>
  [
    `${lab}: a copy of its records, made on ${new Date().toUTCString()}.`,
    "",
    "Cases.csv and Results.csv are for reading. Open them in Excel or any spreadsheet.",
    "A value there that starts like a formula, such as +ve, has an apostrophe in front.",
    "The records folder has everything, one file for each kind of record, for moving to",
    "another system. A column ending in _id names a record in another file by its id.",
    "",
    "Times there are in UTC, five and a half hours behind India. An empty cell is a",
    "value nobody entered.",
    "",
    "Reports and pictures are downloaded separately, a month at a time.",
    "",
    "This is your patients' private information. Keep it somewhere only you can open.",
    "",
  ].join("\r\n");
