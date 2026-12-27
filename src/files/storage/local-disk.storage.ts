import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";

import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { APP_CONFIG_KEY } from "../../config/configuration.js";
import type { AppEnvironment } from "../../config/configuration.js";
import type { StorageProvider } from "./storage-provider.js";

/**
 * Files on the local filesystem (docs/PHASES.md Phase 12.1).
 *
 * The first provider, and the one a development machine and a single-server
 * deployment both use. Object storage arrives as a second implementation of
 * `StorageProvider`; nothing that stores a file will know.
 *
 * ## Why the key is re-checked here
 *
 * `FilesService` builds every key from server-minted ids, so nothing a
 * client sends reaches this class. The containment check below exists
 * anyway, because "no client input reaches it" is a property of code that
 * can be changed by somebody who has not read that sentence — and the
 * failure it would cause is a write outside the store. It costs one
 * `resolve` per call and fails closed.
 */
@Injectable()
export class LocalDiskStorage implements StorageProvider {
  readonly name = "LOCAL_DISK";

  private readonly logger = new Logger(LocalDiskStorage.name);
  private readonly root: string;

  constructor(config: ConfigService) {
    const app = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY);
    // Resolved once at construction so every later path comparison is
    // against an absolute, symlink-free-enough base.
    this.root = resolve(process.cwd(), app.storage.root);
  }

  /**
   * The provider's `mimeType` argument is deliberately not taken: a
   * filesystem has nowhere to record it, and the `files` row already does.
   */
  async put(key: string, bytes: Buffer): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.pathFor(key));
  }

  async remove(key: string): Promise<void> {
    // `force` so removing what is not there is not an error: a caller
    // deleting a letterhead should not have to know whether a previous
    // delete already got there.
    await rm(this.pathFor(key), { force: true });
  }

  async removeAll(folder: string): Promise<void> {
    const path = this.pathFor(folder);
    // One laboratory's folder and nothing above it, whatever a caller built.
    if (!/^tenant\/[0-9a-f-]{36}$/.test(folder)) {
      throw new Error("Only one laboratory's folder can be removed whole.");
    }
    await rm(path, { recursive: true, force: true });
  }

  /**
   * The absolute path for a key, or a refusal.
   *
   * An absolute key, a `..` segment, or anything else that resolves outside
   * the root is refused rather than clamped — a key that does not mean what
   * it says is a bug, and silently rewriting it would hide the bug and
   * store the object somewhere nobody looks.
   */
  private pathFor(key: string): string {
    if (key.trim() === "" || isAbsolute(key)) {
      throw new Error("A storage key must be a relative path.");
    }

    const path = resolve(this.root, key);

    if (path !== this.root && !path.startsWith(this.root + sep)) {
      this.logger.error(`Refused a storage key that escapes the store: ${key}`);
      throw new Error("A storage key must stay inside the file store.");
    }

    return path;
  }

  /** Where this provider is rooted. Used by diagnostics, never by a key. */
  get rootDirectory(): string {
    return join(this.root);
  }
}
