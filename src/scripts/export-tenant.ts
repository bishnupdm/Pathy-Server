/**
 * Writes a laboratory's records and files to a folder. They are the downloads
 * its owner has in the app, for one that has closed and can no longer sign in.
 *
 *   npm run tenant:export --workspace labman-server -- <Lab ID> <folder>
 *
 * Runs in production, on the server that keeps the files. What it writes is
 * every patient's record: hand it over safely, then delete it.
 */
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";

import { NestFactory } from "@nestjs/core";
import { DataSource } from "typeorm";

async function main(): Promise<void> {
  const [labId, to] = process.argv.slice(2);
  if (!labId || !to) throw new Error("Usage: tenant:export -- <Lab ID> <folder>");
  // npm runs this inside labman-server, and the folder was named from elsewhere.
  const folder = resolve(process.env.INIT_CWD ?? ".", to);

  // Loaded only now, so that this program does not start sending email as well.
  process.env.DELIVERY_WORKER_ENABLED = "false";
  process.env.PLATFORM_WORKER_ENABLED = "false";
  const { AppModule } = await import("../app.module.js");
  const { ExportsService } = await import("../platform/leaving/exports.service.js");
  const { PlatformLogService } = await import("../platform/platform-log.service.js");

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  try {
    const dataSource = app.get(DataSource);
    const [lab] = await dataSource.query<{ id: string; name: string }[]>(
      `SELECT "id", "name" FROM "tenants" WHERE "code" = $1`,
      [labId.toUpperCase()],
    );
    if (!lab) throw new Error(`No laboratory has the Lab ID ${labId}.`);

    const downloads = app.get(ExportsService);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const months = await downloads.months(lab.id);
    for (const month of [null, ...months.map((each) => each.month)]) {
      const { name, parts } = await downloads.make(lab.id, month);
      await pipeline(parts, createWriteStream(join(folder, name), { mode: 0o600 }));
      console.log(join(folder, name));
    }
    await app
      .get(PlatformLogService)
      .record(
        dataSource.manager,
        { operatorId: null, name: "Somebody on the server", ipAddress: null },
        "data.exported",
        { tenantId: lab.id, subject: lab.name, detail: "everything" },
      );
  } finally {
    await app.close();
  }
}

await main();
