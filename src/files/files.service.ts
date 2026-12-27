import { createHash, randomUUID } from "node:crypto";

import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { StoredFile } from "./entities/file.entity.js";
import type { FileEntityType } from "./entities/file.entity.js";
import { A4_ASPECT, A4_ASPECT_TOLERANCE } from "../documents/document-types.js";
import { probeImage } from "./image-probe.js";
import { STORAGE_PROVIDER, STORAGE_PROVIDERS } from "./storage/storage-provider.js";
import type { StorageProvider } from "./storage/storage-provider.js";

/**
 * Image types a letterhead or a signature may be.
 *
 * A closed set rather than "anything beginning with `image/`": the bytes
 * end up embedded in a report as a data URI, and SVG in that position is a
 * script-execution surface. PNG for a signature with transparency, JPEG for
 * a photographed letterhead.
 */
export const IMAGE_MIME_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/webp"];

/**
 * The size an embedded image has to be between.
 *
 * 64px on the short edge is roughly the smallest a signature can be and
 * still read when scaled into a 20mm band; 6000 on the long edge is a
 * generous 300dpi scan of a full-width A4 letterhead. Both are about what
 * the **document** needs, not about what the upload costs — the two-megabyte
 * cap in the controller is the second.
 */
export const MIN_IMAGE_EDGE = 64;
export const MAX_IMAGE_EDGE = 6000;

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

/** What a caller hands over to have stored. */
export interface StorableFile {
  entityType: FileEntityType;
  entityId: string;
  mimeType: string;
  bytes: Buffer;
}

/**
 * The `files` table and the bytes behind it
 * (docs/DATABASE.md §29, docs/PHASES.md Phase 12.1).
 *
 * ## One way in and one way out
 *
 * Everything that stores a file calls `store`, and everything that reads
 * one calls `read`. Neither knows which provider is configured, which is
 * what makes "local disk first; object storage later without touching a
 * caller" true rather than aspirational.
 *
 * ## Ownership is checked here, not in the path
 *
 * `read` resolves the row through `TenantScopedRepository` before it asks
 * the provider for anything, so another laboratory's file id is a 404 like
 * any other record — never a 403, which would confirm it exists. The tenant
 * segment in the storage key is for a human reading a bucket listing
 * (docs/MULTI_TENANCY.md §23).
 *
 * ## The row is written after the bytes
 *
 * A row pointing at an object that was never written is a broken reference
 * every later read trips over. An object with no row is an orphan nobody
 * trips over, which housekeeping can sweep. So the bytes go first, and a
 * failure to insert the row takes the object back out again.
 */
@Injectable()
export class FilesService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    @Inject(STORAGE_PROVIDERS) private readonly providers: readonly StorageProvider[],
  ) {}

  /**
   * Store bytes and record them.
   *
   * The key is `tenant/{tenantId}/{kind}/{entityId}/{fileId}.{ext}` — every
   * segment from an id the server minted, none from a request.
   */
  async store(
    context: TenantContext,
    file: StorableFile,
    manager?: EntityManager,
  ): Promise<StoredFile> {
    if (file.bytes.length === 0) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: "That file is empty.",
      });
    }

    const files = manager
      ? this.repositories.inTransaction(StoredFile, context, manager)
      : this.repositories.for(StoredFile, context);

    // The id is minted before the bytes are written, because the storage
    // key is derived from it. `insert` rather than `save`: given a primary
    // key, `save` looks the row up **unscoped by tenant** and would update
    // whatever holds it (see `TenantScopedRepository.insert`).
    const id = randomUUID();
    const storageKey = this.keyFor(context, file, id);

    await this.storage.put(storageKey, file.bytes, file.mimeType);

    try {
      return await files.insert({
        id,
        entityType: file.entityType,
        entityId: file.entityId,
        storageProvider: this.storage.name,
        storageKey,
        mimeType: file.mimeType,
        // `bigint` crosses as a string, like every other 64-bit number here.
        size: String(file.bytes.length),
        checksum: createHash("sha256").update(file.bytes).digest("hex"),
      });
    } catch (error) {
      // The object is already stored and nothing points at it. Take it back
      // out rather than leave a blob no record explains.
      await this.storage.remove(storageKey).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Read a file this laboratory owns.
   *
   * Another tenant's id is a 404, never a 403 — the rule every read in this
   * system follows (docs/MULTI_TENANCY.md §21).
   */
  async read(context: TenantContext, fileId: string): Promise<{ file: StoredFile; bytes: Buffer }> {
    const file = await this.repositories.for(StoredFile, context).findByIdOrFail(fileId);

    try {
      return { file, bytes: await this.holding(file.storageProvider).get(file.storageKey) };
    } catch {
      // The row says the object exists and it does not. That is a broken
      // store rather than a missing record, and saying so is more use than
      // a bare 404 to whoever has to fix it.
      throw new NotFoundException({
        code: ApiErrorCode.NOT_FOUND,
        message: "That file is recorded but its contents are missing from the file store.",
      });
    }
  }

  /**
   * The bytes as a `data:` URI, for embedding in a rendered document.
   *
   * A report is rendered by a browser that has no session, so it cannot
   * fetch a letterhead through an authenticated endpoint. Inlining is also
   * what makes the rendering **self-contained**: a PDF produced today does
   * not depend on a URL still resolving in 2031.
   */
  async dataUri(context: TenantContext, fileId: string): Promise<string> {
    const { file, bytes } = await this.read(context, fileId);
    return `data:${file.mimeType};base64,${bytes.toString("base64")}`;
  }

  /**
   * Forget a file, bytes and row together.
   *
   * `manager` matters more than it looks. A caller that has just repointed
   * something at a *new* file and wants the old one gone must pass its
   * transaction: outside it, this read sees the committed snapshot in which
   * the old file is still referenced, and `ON DELETE RESTRICT` refuses the
   * delete.
   */
  async remove(context: TenantContext, fileId: string, manager?: EntityManager): Promise<void> {
    const files = manager
      ? this.repositories.inTransaction(StoredFile, context, manager)
      : this.repositories.for(StoredFile, context);
    const file = await files.findByIdOrFail(fileId);

    // The row goes first here, the opposite of `store`, and for the same
    // reason: whichever of the two is left behind should be the one nothing
    // trips over. A row deleted while the object remains leaves an orphan;
    // an object deleted while the row remains leaves a broken reference.
    await files.delete({ id: file.id });
    await this.holding(file.storageProvider).remove(file.storageKey);
  }

  /**
   * Refuse anything that is not an image this system will embed.
   *
   * SVG is deliberately not on the list: it is a document that can carry
   * script, and it would be inlined into a rendered report.
   */
  assertImage(mimeType: string): void {
    if (IMAGE_MIME_TYPES.includes(mimeType)) return;

    throw new BadRequestException({
      code: ApiErrorCode.VALIDATION_FAILED,
      message: `That file is a ${mimeType || "unknown type"}. Upload a PNG, JPEG or WebP image.`,
    });
  }

  /**
   * Refuse anything whose **bytes** are not an image this system embeds.
   *
   * `assertImage` reads the label the browser attached; this reads the
   * file. A caller can call anything `image/png`, and these bytes end up
   * inlined into every document the laboratory issues — so the type is
   * taken from the signature and the declared one has to agree with it.
   *
   * The bounds are the other half. A header band is a fixed number of
   * millimetres: artwork far below `MIN_IMAGE_EDGE` prints visibly soft,
   * and artwork above `MAX_IMAGE_EDGE` makes every PDF tens of megabytes.
   * Neither is apparent on a laptop screen, which is why the server says
   * so rather than letting it be discovered on paper.
   *
   * Returns the probed dimensions, for a caller that wants to report them.
   */
  assertImageBytes(mimeType: string, bytes: Buffer): { width: number; height: number } {
    this.assertImage(mimeType);

    const probed = probeImage(bytes);

    if (probed === null) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          "That file is not a readable PNG, JPEG or WebP image. " +
          "It may be corrupt, or renamed from another format.",
      });
    }

    // A mismatch is the case this check exists for: the label said one
    // thing and the bytes say another.
    if (probed.format !== mimeType) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: `That file was sent as ${mimeType} but its contents are ${probed.format}.`,
      });
    }

    const smallest = Math.min(probed.width, probed.height);
    const largest = Math.max(probed.width, probed.height);

    if (smallest < MIN_IMAGE_EDGE) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          `That image is ${String(probed.width)} × ${String(probed.height)} pixels, ` +
          `which prints blurred. Upload one at least ${String(MIN_IMAGE_EDGE)} pixels on ` +
          "its shorter side.",
      });
    }

    if (largest > MAX_IMAGE_EDGE) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          `That image is ${String(probed.width)} × ${String(probed.height)} pixels. ` +
          `Resize it to at most ${String(MAX_IMAGE_EDGE)} pixels on its longer side — ` +
          "anything larger only makes every document slower to open.",
      });
    }

    return { width: probed.width, height: probed.height };
  }

  /**
   * Refuse artwork that is not shaped like the page it will cover.
   *
   * A whole-page letterhead is painted over the sheet edge to edge, so one
   * that is not A4-shaped is stretched — and a laboratory discovers that
   * on paper, after it has already issued something. The tolerance is
   * loose enough that an export at 1240 × 1754 or 2480 × 3508 passes, and
   * tight enough that a slide, a logo or a landscape scan does not.
   *
   * It is a separate call from `assertImageBytes` because it is a separate
   * question: the band uploads take any readable image, and only the page
   * has a shape it must match.
   */
  assertPageShape(mimeType: string, bytes: Buffer): { width: number; height: number } {
    const probed = this.assertImageBytes(mimeType, bytes);
    const aspect = probed.width / probed.height;

    if (Math.abs(aspect - A4_ASPECT) > A4_ASPECT_TOLERANCE) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          `That image is ${String(probed.width)} × ${String(probed.height)} pixels, which is ` +
          "not an A4 page. A full-page letterhead is printed edge to edge, so it has to be " +
          "A4 portrait — 210 × 297, or any size in that proportion.",
      });
    }

    return probed;
  }

  /**
   * The bytes of a row already read from `files` by whoever owns it: an
   * export, which reads a whole laboratory. Null when the store has lost them.
   */
  async bytes(provider: string, storageKey: string): Promise<Buffer | null> {
    return this.holding(provider)
      .get(storageKey)
      .catch(() => null);
  }

  /** Every file of a laboratory whose rows have been erased. */
  async removeLaboratory(tenantId: string): Promise<void> {
    // From all of them: its older files may be where a setting no longer points.
    for (const provider of this.providers) await provider.removeAll(`tenant/${tenantId}`);
  }

  private holding(name: string): StorageProvider {
    const provider = this.providers.find((each) => each.name === name);
    if (provider === undefined) throw new Error(`This build has no file store called ${name}.`);
    return provider;
  }

  private keyFor(context: TenantContext, file: StorableFile, fileId: string): string {
    const kind = file.entityType.toLowerCase();
    const extension = EXTENSIONS[file.mimeType] ?? "bin";

    return `tenant/${context.tenantId}/${kind}/${file.entityId}/${fileId}.${extension}`;
  }
}
