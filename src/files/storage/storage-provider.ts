/**
 * Where bytes live (docs/PHASES.md Phase 12.1).
 *
 * One interface, because the phase asks for local disk now and object
 * storage later "without touching a caller". Everything that stores or
 * reads a file goes through `FilesService`, and `FilesService` goes through
 * this — so adding S3 is a new class and a configuration value, and nothing
 * that uploads a letterhead or renders a report changes.
 *
 * ## What a key is
 *
 * An opaque string the provider understands, built by `FilesService` from
 * ids the **server** minted. No part of it comes from a request. A provider
 * must still treat it as untrusted — `LocalDiskStorage` resolves it and
 * refuses anything that escapes its root — because a bug upstream should
 * fail closed rather than write outside the store.
 *
 * The tenant appears in the key so that a human reading a bucket listing
 * can tell whose object it is. It is **not** a security boundary: every
 * read checks ownership against the row in `files` first
 * (docs/MULTI_TENANCY.md §23).
 */
export interface StorageProvider {
  /** The name recorded in `files.storage_provider`. */
  readonly name: string;

  /** Write the bytes at `key`, replacing anything already there. */
  put(key: string, bytes: Buffer, mimeType: string): Promise<void>;

  /** Read the bytes back, or throw if the key holds nothing. */
  get(key: string): Promise<Buffer>;

  /** Remove the object. Removing what is not there is not an error. */
  remove(key: string): Promise<void>;

  /** Remove every object under a folder: `tenant/<id>`, without a slash after. */
  removeAll(folder: string): Promise<void>;
}

/**
 * The injection token.
 *
 * A string token rather than the interface, because an interface does not
 * survive to runtime for Nest to resolve.
 */
export const STORAGE_PROVIDER = Symbol("STORAGE_PROVIDER");

/**
 * Every provider this build has. A new file goes to `STORAGE_PROVIDER`; one
 * already stored is read from wherever its row says it was put.
 */
export const STORAGE_PROVIDERS = Symbol("STORAGE_PROVIDERS");
