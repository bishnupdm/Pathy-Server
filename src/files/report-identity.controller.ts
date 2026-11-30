import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";

import { RequiresFeature } from "../common/features/require-feature.decorator.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { FilesService } from "./files.service.js";
import { ReportIdentityService } from "./report-identity.service.js";
import {
  CreateSignatoryDto,
  UpdateReportIdentityDto,
  UpdateSignatoryDto,
} from "./dto/report-identity.dto.js";

/**
 * The largest image this system will take as a letterhead or a signature.
 *
 * Two megabytes is a generous scan of a letterhead and an enormous
 * signature. The cap is here because the bytes are read into memory and
 * then embedded into every rendered report — an unbounded upload would be
 * a slow denial of service against the renderer rather than against this
 * endpoint.
 */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** What Nest's file interceptor hands over, typed without pulling in multer. */
interface UploadedImage {
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/**
 * A branch's report identity (docs/PHASES.md Phase 12.1, docs/API.md §19).
 *
 * ## Why the files are served from here rather than from `/files/:id`
 *
 * A generic download route would have to decide, per file, which permission
 * applies — and `@RequirePermissions` is static per route for a reason: a
 * permission that is computed is a permission nobody can audit by reading
 * the controller. So each file is served by the thing that owns it, at a
 * route whose grant is obvious. A report PDF gets its own route under
 * `report:read` in Phase 12.2.
 *
 * `files` stays a storage record rather than an API surface, which is also
 * what §29 describes it as.
 *
 * ## Uploads are multipart
 *
 * An image inside a JSON body is a third larger as base64 and gives a
 * caller no way to stream one. The response is still the ordinary
 * `{ data }` envelope.
 */
@Controller({ path: "branches", version: "1" })
export class ReportIdentityController {
  constructor(
    private readonly identity: ReportIdentityService,
    private readonly files: FilesService,
  ) {}

  @RequirePermissions("branch:read")
  @Get(":id/report-identity")
  find(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.identity.find(tenant, id);
  }

  @RequirePermissions("branch:manage")
  @RequiresFeature("reports")
  @Put(":id/report-identity")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateReportIdentityDto,
  ) {
    return this.identity.update(tenant, id, dto);
  }

  @RequirePermissions("branch:manage")
  @RequiresFeature("reports")
  @Post(":id/report-identity/letterhead")
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_IMAGE_BYTES } }))
  setLetterhead(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedImage | undefined,
  ) {
    return this.identity.setLetterhead(tenant, id, assertUpload(file));
  }

  @RequirePermissions("branch:manage")
  @RequiresFeature("reports")
  @Delete(":id/report-identity/letterhead")
  @HttpCode(HttpStatus.OK)
  clearLetterhead(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.identity.clearLetterhead(tenant, id);
  }

  /**
   * The letterhead image itself.
   *
   * Bypasses the `{ data }` envelope deliberately — it answers with bytes,
   * and wrapping an image in JSON would mean base64 and a client that has
   * to unwrap it before it can put it in an `<img>`.
   */
  @RequirePermissions("branch:read")
  @Get(":id/report-identity/letterhead")
  async letterhead(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Res() response: Response,
  ) {
    const identity = await this.identity.find(tenant, id);

    if (identity.letterheadFileId === null) {
      throw new BadRequestException({
        code: ApiErrorCode.NOT_FOUND,
        message: "This branch has no letterhead.",
      });
    }

    await sendFile(this.files, tenant, identity.letterheadFileId, response);
  }

  // ------------------------------------------------------------ signatories

  @RequirePermissions("branch:read")
  @Get(":id/signatories")
  listSignatories(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.identity.find(tenant, id).then((identity) => identity.signatories);
  }

  @RequirePermissions("branch:manage")
  @RequiresFeature("reports")
  @Post(":id/signatories")
  addSignatory(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateSignatoryDto,
  ) {
    return this.identity.addSignatory(tenant, id, dto);
  }

  @RequirePermissions("branch:manage")
  @RequiresFeature("reports")
  @Put(":id/signatories/:signatoryId")
  updateSignatory(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("signatoryId", ParseUUIDPipe) signatoryId: string,
    @Body() dto: UpdateSignatoryDto,
  ) {
    return this.identity.updateSignatory(tenant, id, signatoryId, dto);
  }

  /** Retires rather than deletes — a released report names its signatory. */
  @RequirePermissions("branch:manage")
  @RequiresFeature("reports")
  @Delete(":id/signatories/:signatoryId")
  @HttpCode(HttpStatus.OK)
  retireSignatory(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("signatoryId", ParseUUIDPipe) signatoryId: string,
  ) {
    return this.identity.retireSignatory(tenant, id, signatoryId);
  }

  @RequirePermissions("branch:manage")
  @RequiresFeature("reports")
  @Post(":id/signatories/:signatoryId/signature")
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_IMAGE_BYTES } }))
  setSignature(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("signatoryId", ParseUUIDPipe) signatoryId: string,
    @UploadedFile() file: UploadedImage | undefined,
  ) {
    return this.identity.setSignature(tenant, id, signatoryId, assertUpload(file));
  }

  @RequirePermissions("branch:read")
  @Get(":id/signatories/:signatoryId/signature")
  async signature(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("signatoryId", ParseUUIDPipe) signatoryId: string,
    @Res() response: Response,
  ) {
    const signatories = await this.identity.find(tenant, id);
    const signatory = signatories.signatories.find((row) => row.id === signatoryId);

    if (!signatory?.signatureFileId) {
      throw new BadRequestException({
        code: ApiErrorCode.NOT_FOUND,
        message: "That signatory has no signature image.",
      });
    }

    await sendFile(this.files, tenant, signatory.signatureFileId, response);
  }
}

/**
 * An upload that actually arrived.
 *
 * Multer answers with `undefined` rather than an error when the field is
 * missing or the size limit was hit, so the controller has to say which.
 */
function assertUpload(file: UploadedImage | undefined): { mimeType: string; bytes: Buffer } {
  if (!file) {
    throw new BadRequestException({
      code: ApiErrorCode.VALIDATION_FAILED,
      message: `Attach an image as the "file" field, at most ${String(
        MAX_IMAGE_BYTES / 1024 / 1024,
      )} MB.`,
    });
  }

  return { mimeType: file.mimetype, bytes: file.buffer };
}

/**
 * Write a stored file to the response.
 *
 * `no-store`: these are small, they change when somebody replaces them, and
 * a cached letterhead on a shared machine is one laboratory's branding
 * served to the next person who signs in.
 */
async function sendFile(
  files: FilesService,
  tenant: TenantContext,
  fileId: string,
  response: Response,
): Promise<void> {
  const { file, bytes } = await files.read(tenant, fileId);

  response
    .status(HttpStatus.OK)
    .setHeader("Content-Type", file.mimeType)
    .setHeader("Content-Length", file.size)
    .setHeader("Cache-Control", "no-store")
    .send(bytes);
}
