import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";

import { HEAVY, RequestCost } from "../auth/decorators/request-cost.decorator.js";
import { RequiresFeature } from "../common/features/require-feature.decorator.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { FilesService } from "../files/files.service.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { BrandingService } from "./branding.service.js";
import { DocumentChromeService } from "./document-chrome.service.js";
import { DocumentTemplatesService } from "./document-templates.service.js";
import { DocumentPreviewService } from "./document-preview.service.js";
import { UpdateBrandingDto } from "./dto/branding.dto.js";
import {
  ImageBandQueryDto,
  LogoSlotQueryDto,
  TemplateScopeQueryDto,
  UpdateDocumentTemplateDto,
} from "./dto/document-template.dto.js";
import { DOCUMENT_TYPES } from "./document-types.js";
import type { DocumentType } from "./document-types.js";

/**
 * The largest image this system will take as a logo, header or footer.
 *
 * The same two megabytes `ReportIdentityController` caps a letterhead at,
 * and for the same reason: the bytes are read into memory and embedded into
 * every rendered document, so an unbounded upload is a slow denial of
 * service against the renderer rather than against this endpoint.
 */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** What Nest's file interceptor hands over, typed without pulling in multer. */
interface UploadedImage {
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/**
 * Document templates and shared branding
 * (docs/API.md §22, docs/UI_IMPLEMENTATION_PLAN.md §AD).
 *
 * ## Why `tenant:read` / `tenant:manage`
 *
 * They were in the catalogue from the first migration, described as "View
 * laboratory settings" and "Change laboratory settings", and used by
 * nothing. This is laboratory settings. Minting `document_template:*`
 * codes instead would mean a seed migration plus a migration backfilling
 * grants onto every existing tenant's roles — and until that ran, the
 * screen would be invisible to the administrators it was built for.
 *
 * A **branch override** additionally needs the caller to be authorised in
 * that branch, which `TenantRepositoryFactory.assertBranchAuthorized`
 * enforces in the service. Branch is a second authorisation axis, not a
 * finer tenant (docs/MULTI_TENANCY.md §11).
 *
 * ## Only rendering is gated on the `reports` feature
 *
 * Editing a template renders nothing, exactly as `GET /report-register`
 * renders nothing. Gating the editor would hide a laboratory's own branding
 * from it because the deployment has no Chromium. `preview.pdf` is the one
 * route here that needs a browser, and it is the one route that declares
 * the feature.
 */
@Controller({ version: "1" })
export class DocumentsController {
  constructor(
    private readonly branding: BrandingService,
    private readonly templates: DocumentTemplatesService,
    private readonly chrome: DocumentChromeService,
    private readonly previews: DocumentPreviewService,
    private readonly files: FilesService,
  ) {}

  // ------------------------------------------------------------- branding

  @RequirePermissions("tenant:read")
  @Get("branding")
  findBranding(@CurrentTenant() tenant: TenantContext) {
    return this.branding.find(tenant);
  }

  @RequirePermissions("tenant:manage")
  @Put("branding")
  updateBranding(@CurrentTenant() tenant: TenantContext, @Body() dto: UpdateBrandingDto) {
    return this.branding.update(tenant, dto);
  }

  @RequirePermissions("tenant:manage")
  @Post("branding/logo")
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_IMAGE_BYTES } }))
  setLogo(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: LogoSlotQueryDto,
    @UploadedFile() file: UploadedImage | undefined,
  ) {
    return this.branding.setLogo(tenant, query.slot ?? "PRIMARY", assertUpload(file));
  }

  @RequirePermissions("tenant:manage")
  @Delete("branding/logo")
  @HttpCode(HttpStatus.OK)
  clearLogo(@CurrentTenant() tenant: TenantContext, @Query() query: LogoSlotQueryDto) {
    return this.branding.clearLogo(tenant, query.slot ?? "PRIMARY");
  }

  /**
   * The logo itself.
   *
   * Bypasses the `{ data }` envelope deliberately — it answers with bytes,
   * and wrapping an image in JSON would mean base64 and a client that has
   * to unwrap it before it can put it in an `<img>`. The same arrangement
   * as the letterhead route, and for the same reason there is deliberately
   * no `/files/:id`: each file is served by the route that owns it, so its
   * permission is static and auditable.
   */
  @RequirePermissions("tenant:read")
  @Get("branding/logo")
  async logo(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: LogoSlotQueryDto,
    @Res() response: Response,
  ) {
    const branding = await this.branding.find(tenant);
    const fileId =
      (query.slot ?? "PRIMARY") === "PRIMARY" ? branding.logoFileId : branding.secondaryLogoFileId;

    if (fileId === null) {
      throw new BadRequestException({
        code: ApiErrorCode.NOT_FOUND,
        message: "This laboratory has no logo in that slot.",
      });
    }

    await sendFile(this.files, tenant, fileId, response);
  }

  // ------------------------------------------------------------ templates

  @RequirePermissions("tenant:read")
  @Get("document-templates")
  list(@CurrentTenant() tenant: TenantContext, @Query() scope: TemplateScopeQueryDto) {
    return this.templates.list(tenant, scope.branchId ?? null);
  }

  @RequirePermissions("tenant:read")
  @Get("document-templates/:documentType")
  find(
    @CurrentTenant() tenant: TenantContext,
    @Param("documentType") documentType: string,
    @Query() scope: TemplateScopeQueryDto,
  ) {
    return this.templates.find(tenant, assertType(documentType), scope.branchId ?? null);
  }

  @RequirePermissions("tenant:manage")
  @Put("document-templates/:documentType")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("documentType") documentType: string,
    @Query() scope: TemplateScopeQueryDto,
    @Body() dto: UpdateDocumentTemplateDto,
  ) {
    return this.templates.update(
      tenant,
      assertType(documentType),
      scope.branchId ?? null,
      dto,
      tenant.userId,
    );
  }

  /** Begin overriding the laboratory default at one branch. */
  @RequirePermissions("tenant:manage")
  @Post("document-templates/:documentType/override")
  @HttpCode(HttpStatus.OK)
  createOverride(
    @CurrentTenant() tenant: TenantContext,
    @Param("documentType") documentType: string,
    @Query() scope: TemplateScopeQueryDto,
  ) {
    if (scope.branchId === undefined) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: "Name the branch this override is for.",
      });
    }

    return this.templates.createOverride(
      tenant,
      assertType(documentType),
      scope.branchId,
      tenant.userId,
    );
  }

  @RequirePermissions("tenant:manage")
  @Post("document-templates/:documentType/reset")
  @HttpCode(HttpStatus.OK)
  reset(
    @CurrentTenant() tenant: TenantContext,
    @Param("documentType") documentType: string,
    @Query() scope: TemplateScopeQueryDto,
  ) {
    return this.templates.reset(
      tenant,
      assertType(documentType),
      scope.branchId ?? null,
      tenant.userId,
    );
  }

  @RequirePermissions("tenant:manage")
  @Post("document-templates/:documentType/image")
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_IMAGE_BYTES } }))
  setImage(
    @CurrentTenant() tenant: TenantContext,
    @Param("documentType") documentType: string,
    @Query() query: ImageBandQueryDto,
    @UploadedFile() file: UploadedImage | undefined,
  ) {
    return this.templates.setImage(
      tenant,
      assertType(documentType),
      query.branchId ?? null,
      query.band,
      assertUpload(file),
      tenant.userId,
    );
  }

  @RequirePermissions("tenant:manage")
  @Delete("document-templates/:documentType/image")
  @HttpCode(HttpStatus.OK)
  clearImage(
    @CurrentTenant() tenant: TenantContext,
    @Param("documentType") documentType: string,
    @Query() query: ImageBandQueryDto,
  ) {
    return this.templates.clearImage(
      tenant,
      assertType(documentType),
      query.branchId ?? null,
      query.band,
      tenant.userId,
    );
  }

  @RequirePermissions("tenant:read")
  @Get("document-templates/:documentType/image")
  async image(
    @CurrentTenant() tenant: TenantContext,
    @Param("documentType") documentType: string,
    @Query() query: ImageBandQueryDto,
    @Res() response: Response,
  ) {
    const template = await this.templates.find(
      tenant,
      assertType(documentType),
      query.branchId ?? null,
    );
    const fileId =
      query.band === "PAGE"
        ? template.pageImageFileId
        : query.band === "HEADER"
          ? template.headerFileId
          : template.footerFileId;

    if (fileId === null) {
      throw new BadRequestException({
        code: ApiErrorCode.NOT_FOUND,
        message: "This template has no image in that band.",
      });
    }

    await sendFile(this.files, tenant, fileId, response);
  }

  // -------------------------------------------------------------- preview

  /**
   * The resolved chrome and a representative document.
   *
   * One payload because they are one preview: the browser draws the sample
   * with the **same components** that draw a real report or bill, so what
   * an administrator sees while configuring is produced by the code that
   * will produce the real thing.
   *
   * The sample is built on the server for the same reason: a second set of
   * made-up patients in the browser would be a second thing to keep in step
   * with the document models.
   */
  @RequirePermissions("tenant:read")
  @Get("document-templates/:documentType/preview")
  async preview(
    @CurrentTenant() tenant: TenantContext,
    @Param("documentType") documentType: string,
    @Query() scope: TemplateScopeQueryDto,
  ) {
    const type = assertType(documentType);
    const branchId = this.branchFor(tenant, scope.branchId);

    return {
      chrome: await this.chrome.forBranch(tenant, branchId, type),
      document: this.previews.sampleFor(type),
      // Stated once per load so the editor can apply its own edits
      // without asking again — see `DocumentTemplatesService.resolutionFor`.
      resolution: {
        ...(await this.templates.resolutionFor(tenant, branchId)),
        artwork: await this.chrome.spareArtwork(tenant, branchId, type),
      },
    };
  }

  /**
   * The same sample, rendered the way the printer will render it.
   *
   * The one route here that needs a browser, and therefore the one that
   * declares the feature.
   */
  @RequirePermissions("tenant:read")
  @RequiresFeature("reports")
  @RequestCost(HEAVY)
  @Get("document-templates/:documentType/preview.pdf")
  async previewPdf(
    @CurrentTenant() tenant: TenantContext,
    @Param("documentType") documentType: string,
    @Query() scope: TemplateScopeQueryDto,
    @Res() response: Response,
  ) {
    const type = assertType(documentType);
    const branchId = this.branchFor(tenant, scope.branchId);
    const pdf = await this.previews.renderSample(tenant, branchId, type);

    response
      .status(HttpStatus.OK)
      .setHeader("Content-Type", "application/pdf")
      .setHeader("Content-Length", pdf.length)
      .setHeader("Content-Disposition", `inline; filename="template-preview.pdf"`)
      .setHeader("Cache-Control", "no-store")
      .send(pdf);
  }

  /**
   * Which branch a preview of the tenant default is drawn against.
   *
   * The default has no branch of its own, and a header that prints an
   * address has to get one from somewhere. The caller's own branch is the
   * honest choice: it is the laboratory they are standing in.
   */
  private branchFor(tenant: TenantContext, named: string | undefined): string {
    const branchId = named ?? tenant.authorizedBranchIds[0];

    if (branchId === undefined) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: "You have no branch access in this laboratory, so there is nothing to preview.",
      });
    }

    return branchId;
  }
}

function assertType(value: string): DocumentType {
  if ((DOCUMENT_TYPES as readonly string[]).includes(value)) return value as DocumentType;

  throw new BadRequestException({
    code: ApiErrorCode.VALIDATION_FAILED,
    message: `There is no document type "${value}". Use REPORT, INVOICE or RECEIPT.`,
  });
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

/** `no-store`: a cached logo on a shared machine is one laboratory's mark
 * served to the next person who signs in. */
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
