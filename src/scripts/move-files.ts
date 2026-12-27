/**
 * Copies the logos, letterheads and signatures on this computer's disk into
 * the database, where every server can read them.
 *
 *   npm run files:move --workspace labman-server              # says what it would do
 *   npm run files:move --workspace labman-server -- --apply
 *
 * Run it where the files are. Each copy is checked against the checksum taken
 * when it was uploaded before its row is pointed at it, and nothing on the disk
 * is deleted. PDFs of older reports stay where they are.
 */
import { createHash } from "node:crypto";

import { NestFactory } from "@nestjs/core";
import { DataSource } from "typeorm";

interface Row {
  id: string;
  kind: string;
  key: string;
  checksum: string;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");

  // Loaded only now, so that this program does not start sending email as well.
  process.env.DELIVERY_WORKER_ENABLED = "false";
  process.env.PLATFORM_WORKER_ENABLED = "false";
  const { AppModule } = await import("../app.module.js");
  const { DatabaseStorage } = await import("../files/storage/database.storage.js");
  const { LocalDiskStorage } = await import("../files/storage/local-disk.storage.js");

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  try {
    const dataSource = app.get(DataSource);
    const disk = app.get(LocalDiskStorage, { strict: false });
    const database = app.get(DatabaseStorage, { strict: false });

    const rows = await dataSource.query<Row[]>(
      `SELECT "id", "entity_type" AS "kind", "storage_key" AS "key", "checksum"
         FROM "files"
        WHERE "storage_provider" = $1 AND "entity_type" <> 'REPORT' ORDER BY "created_at"`,
      [disk.name],
    );

    let left = 0;
    for (const row of rows) {
      const bytes = await disk.get(row.key).catch(() => null);
      const whole =
        bytes !== null && createHash("sha256").update(bytes).digest("hex") === row.checksum;
      if (!whole) left += 1;
      else if (apply) {
        await database.put(row.key, bytes);
        await dataSource.query(`UPDATE "files" SET "storage_provider" = $1 WHERE "id" = $2`, [
          database.name,
          row.id,
        ]);
      }
      const outcome = whole ? (apply ? "moved" : "to move") : bytes ? "CHANGED ON DISK" : "MISSING";
      console.log(`${outcome.padEnd(16)}${row.kind.padEnd(22)}${row.id}`);
    }
    console.log(
      `${String(rows.length - left)} of ${String(rows.length)} ${apply ? "moved" : "can be moved"}.` +
        (apply ? "" : " Nothing was changed: add --apply to move them."),
    );
    if (left > 0) process.exitCode = 1;
  } finally {
    await app.close();
  }
}

await main();
