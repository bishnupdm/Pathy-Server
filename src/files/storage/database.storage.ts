import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";

import type { StorageProvider } from "./storage-provider.js";

const KEY = /^tenant\/([0-9a-f-]{36})\/./;
const FOLDER = /^tenant\/([0-9a-f-]{36})$/;

/**
 * Files in PostgreSQL, in `file_contents` (docs/DATABASE.md §29.1).
 *
 * What is uploaded here is a few logos, letterheads and signatures: small, and
 * wanted on every host. A serverless one has no disk that lasts, and this way
 * the database backup has them too. Report PDFs are not kept at all.
 *
 * A key names its laboratory, and one that does not is refused, as
 * `LocalDiskStorage` refuses one that leaves its folder.
 */
@Injectable()
export class DatabaseStorage implements StorageProvider {
  readonly name = "DATABASE";

  constructor(private readonly dataSource: DataSource) {}

  async put(key: string, bytes: Buffer): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO "file_contents" ("storage_key", "tenant_id", "bytes") VALUES ($1, $2, $3)
       ON CONFLICT ("storage_key") DO UPDATE SET "bytes" = EXCLUDED."bytes"`,
      [key, laboratoryIn(KEY, key), bytes],
    );
  }

  async get(key: string): Promise<Buffer> {
    const [row] = await this.dataSource.query<{ bytes: Buffer }[]>(
      `SELECT "bytes" FROM "file_contents" WHERE "storage_key" = $1`,
      [key],
    );
    if (row === undefined) throw new Error("The database holds nothing at that key.");
    return row.bytes;
  }

  async remove(key: string): Promise<void> {
    await this.dataSource.query(`DELETE FROM "file_contents" WHERE "storage_key" = $1`, [key]);
  }

  async removeAll(folder: string): Promise<void> {
    await this.dataSource.query(`DELETE FROM "file_contents" WHERE "tenant_id" = $1`, [
      laboratoryIn(FOLDER, folder),
    ]);
  }
}

function laboratoryIn(shape: RegExp, key: string): string {
  const laboratory = shape.exec(key)?.[1];
  if (laboratory === undefined) throw new Error("A storage key must name its laboratory.");
  return laboratory;
}
