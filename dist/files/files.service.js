var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
import { createHash, randomUUID } from "node:crypto";
import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { StoredFile } from "./entities/file.entity.js";
import { A4_ASPECT, A4_ASPECT_TOLERANCE } from "../documents/document-types.js";
import { probeImage } from "./image-probe.js";
import { STORAGE_PROVIDER, STORAGE_PROVIDERS } from "./storage/storage-provider.js";
export const IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MIN_IMAGE_EDGE = 64;
export const MAX_IMAGE_EDGE = 6000;
const EXTENSIONS = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "application/pdf": "pdf",
};
let FilesService = class FilesService {
    repositories;
    storage;
    providers;
    constructor(repositories, storage, providers) {
        this.repositories = repositories;
        this.storage = storage;
        this.providers = providers;
    }
    async store(context, file, manager) {
        if (file.bytes.length === 0) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: "That file is empty.",
            });
        }
        const files = manager
            ? this.repositories.inTransaction(StoredFile, context, manager)
            : this.repositories.for(StoredFile, context);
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
                size: String(file.bytes.length),
                checksum: createHash("sha256").update(file.bytes).digest("hex"),
            });
        }
        catch (error) {
            await this.storage.remove(storageKey).catch(() => undefined);
            throw error;
        }
    }
    async read(context, fileId) {
        const file = await this.repositories.for(StoredFile, context).findByIdOrFail(fileId);
        try {
            return { file, bytes: await this.holding(file.storageProvider).get(file.storageKey) };
        }
        catch {
            throw new NotFoundException({
                code: ApiErrorCode.NOT_FOUND,
                message: "That file is recorded but its contents are missing from the file store.",
            });
        }
    }
    async dataUri(context, fileId) {
        const { file, bytes } = await this.read(context, fileId);
        return `data:${file.mimeType};base64,${bytes.toString("base64")}`;
    }
    async remove(context, fileId, manager) {
        const files = manager
            ? this.repositories.inTransaction(StoredFile, context, manager)
            : this.repositories.for(StoredFile, context);
        const file = await files.findByIdOrFail(fileId);
        await files.delete({ id: file.id });
        await this.holding(file.storageProvider).remove(file.storageKey);
    }
    assertImage(mimeType) {
        if (IMAGE_MIME_TYPES.includes(mimeType))
            return;
        throw new BadRequestException({
            code: ApiErrorCode.VALIDATION_FAILED,
            message: `That file is a ${mimeType || "unknown type"}. Upload a PNG, JPEG or WebP image.`,
        });
    }
    assertImageBytes(mimeType, bytes) {
        this.assertImage(mimeType);
        const probed = probeImage(bytes);
        if (probed === null) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: "That file is not a readable PNG, JPEG or WebP image. " +
                    "It may be corrupt, or renamed from another format.",
            });
        }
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
                message: `That image is ${String(probed.width)} × ${String(probed.height)} pixels, ` +
                    `which prints blurred. Upload one at least ${String(MIN_IMAGE_EDGE)} pixels on ` +
                    "its shorter side.",
            });
        }
        if (largest > MAX_IMAGE_EDGE) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: `That image is ${String(probed.width)} × ${String(probed.height)} pixels. ` +
                    `Resize it to at most ${String(MAX_IMAGE_EDGE)} pixels on its longer side — ` +
                    "anything larger only makes every document slower to open.",
            });
        }
        return { width: probed.width, height: probed.height };
    }
    assertPageShape(mimeType, bytes) {
        const probed = this.assertImageBytes(mimeType, bytes);
        const aspect = probed.width / probed.height;
        if (Math.abs(aspect - A4_ASPECT) > A4_ASPECT_TOLERANCE) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: `That image is ${String(probed.width)} × ${String(probed.height)} pixels, which is ` +
                    "not an A4 page. A full-page letterhead is printed edge to edge, so it has to be " +
                    "A4 portrait — 210 × 297, or any size in that proportion.",
            });
        }
        return probed;
    }
    async bytes(provider, storageKey) {
        return this.holding(provider)
            .get(storageKey)
            .catch(() => null);
    }
    async removeLaboratory(tenantId) {
        for (const provider of this.providers)
            await provider.removeAll(`tenant/${tenantId}`);
    }
    holding(name) {
        const provider = this.providers.find((each) => each.name === name);
        if (provider === undefined)
            throw new Error(`This build has no file store called ${name}.`);
        return provider;
    }
    keyFor(context, file, fileId) {
        const kind = file.entityType.toLowerCase();
        const extension = EXTENSIONS[file.mimeType] ?? "bin";
        return `tenant/${context.tenantId}/${kind}/${file.entityId}/${fileId}.${extension}`;
    }
};
FilesService = __decorate([
    Injectable(),
    __param(1, Inject(STORAGE_PROVIDER)),
    __param(2, Inject(STORAGE_PROVIDERS)),
    __metadata("design:paramtypes", [TenantRepositoryFactory, Object, Array])
], FilesService);
export { FilesService };
//# sourceMappingURL=files.service.js.map