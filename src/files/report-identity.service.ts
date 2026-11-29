import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { Branch } from "../branch/entities/branch.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { ReportSignatory } from "./entities/report-signatory.entity.js";
import { FilesService } from "./files.service.js";
import type {
  CreateSignatoryDto,
  UpdateReportIdentityDto,
  UpdateSignatoryDto,
} from "./dto/report-identity.dto.js";

/** What a branch prints on a report, as the API carries it. */
export interface ReportIdentityView {
  branchId: string;
  branchName: string;
  legalName: string | null;
  accreditationNumber: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  reportFooter: string | null;
  letterheadFileId: string | null;
  signatories: ReportSignatory[];
}

/**
 * The identity a branch prints at the head and foot of its reports
 * (docs/PHASES.md Phase 12.1).
 *
 * Deferred out of Phase 10 precisely because the letterhead needs `files`
 * to exist, which is why it arrives with the slice that builds them.
 *
 * ## Why this is not a branch CRUD module
 *
 * Branches are still created by `scripts/create-tenant.ts`. Nothing here
 * creates, renames or retires one — this slice needs a branch to be able to
 * say who it is on a document, and building a general branch administration
 * screen around that would be Phase 10's work done late rather than Phase
 * 12.1's done now.
 *
 * ## Why `legal_name` is separate from `branches.name`
 *
 * A report carries the entity accountable for it; staff call the place
 * something shorter. Printing the second where the first belongs is a
 * compliance problem rather than a cosmetic one, so they are two columns
 * and the report falls back to `name` only when no legal name is set.
 */
@Injectable()
export class ReportIdentityService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly files: FilesService,
    private readonly dataSource: DataSource,
  ) {}

  async find(context: TenantContext, branchId: string): Promise<ReportIdentityView> {
    const branch = await this.branch(context, branchId);

    const signatories = await this.repositories.for(ReportSignatory, context).find({
      where: { branchId },
      order: { displayOrder: "ASC", name: "ASC" },
    });

    return this.view(branch, signatories);
  }

  async update(
    context: TenantContext,
    branchId: string,
    dto: UpdateReportIdentityDto,
  ): Promise<ReportIdentityView> {
    const branch = await this.branch(context, branchId);

    // Only what the request named. A field left out keeps what it had, so a
    // screen that edits the footer cannot blank the accreditation number it
    // never showed — while an explicit `null` still clears one.
    //
    // `!== undefined` rather than `in`: the DTO is a class, and a class
    // field with no initialiser is still *defined* on the instance under
    // `useDefineForClassFields`. Every optional property is therefore
    // present, and `in` would report that the request named all of them.
    const changes: Partial<Branch> = {};
    if (dto.legalName !== undefined) changes.legalName = dto.legalName;
    if (dto.accreditationNumber !== undefined) {
      changes.accreditationNumber = dto.accreditationNumber;
    }
    if (dto.address !== undefined) changes.address = dto.address;
    if (dto.phone !== undefined) changes.phone = dto.phone;
    if (dto.email !== undefined) changes.email = dto.email;
    if (dto.reportFooter !== undefined) changes.reportFooter = dto.reportFooter;

    if (Object.keys(changes).length > 0) {
      await this.repositories.for(Branch, context).update({ id: branch.id }, changes);
    }

    return this.find(context, branchId);
  }

  /**
   * Replace the letterhead.
   *
   * The new file is stored, the branch is repointed, and only then is the
   * old one removed — in that order, so a failure anywhere leaves the branch
   * pointing at an image that exists. The old row is removed rather than
   * kept, because a superseded letterhead is not history: nothing released
   * refers to it. A released *report* embeds the image in its own PDF
   * (Phase 12.2), which is what makes it safe to delete this one.
   */
  async setLetterhead(
    context: TenantContext,
    branchId: string,
    upload: { mimeType: string; bytes: Buffer },
  ): Promise<ReportIdentityView> {
    const branch = await this.branch(context, branchId);
    this.files.assertImage(upload.mimeType);

    const stored = await this.files.store(context, {
      entityType: "BRANCH_LETTERHEAD",
      entityId: branch.id,
      mimeType: upload.mimeType,
      bytes: upload.bytes,
    });

    const previous = branch.letterheadFileId;

    await this.repositories
      .for(Branch, context)
      .update({ id: branch.id }, { letterheadFileId: stored.id });

    if (previous !== null) await this.files.remove(context, previous);

    return this.find(context, branchId);
  }

  async clearLetterhead(context: TenantContext, branchId: string): Promise<ReportIdentityView> {
    const branch = await this.branch(context, branchId);

    if (branch.letterheadFileId !== null) {
      await this.repositories
        .for(Branch, context)
        .update({ id: branch.id }, { letterheadFileId: null });
      await this.files.remove(context, branch.letterheadFileId);
    }

    return this.find(context, branchId);
  }

  // ------------------------------------------------------------ signatories

  async addSignatory(
    context: TenantContext,
    branchId: string,
    dto: CreateSignatoryDto,
  ): Promise<ReportSignatory> {
    const branch = await this.branch(context, branchId);
    await this.assertUserBelongsHere(context, dto.userId ?? null);

    try {
      return await this.repositories.for(ReportSignatory, context).save({
        branchId: branch.id,
        userId: dto.userId ?? null,
        name: dto.name,
        designation: dto.designation ?? null,
        registrationNumber: dto.registrationNumber ?? null,
        displayOrder: dto.displayOrder ?? 0,
        status: "ACTIVE" as const,
      });
    } catch (error) {
      throw this.asDuplicateUser(error);
    }
  }

  async updateSignatory(
    context: TenantContext,
    branchId: string,
    signatoryId: string,
    dto: UpdateSignatoryDto,
  ): Promise<ReportSignatory> {
    const signatory = await this.signatory(context, branchId, signatoryId);
    if (dto.userId !== undefined) await this.assertUserBelongsHere(context, dto.userId);

    // `!== undefined` throughout — see the note in `update`.
    const changes: Partial<ReportSignatory> = {};
    if (dto.name !== undefined) changes.name = dto.name;
    if (dto.designation !== undefined) changes.designation = dto.designation;
    if (dto.registrationNumber !== undefined) {
      changes.registrationNumber = dto.registrationNumber;
    }
    if (dto.userId !== undefined) changes.userId = dto.userId;
    if (dto.displayOrder !== undefined) changes.displayOrder = dto.displayOrder;
    if (dto.status !== undefined) changes.status = dto.status;

    try {
      await this.repositories.for(ReportSignatory, context).update({ id: signatory.id }, changes);
    } catch (error) {
      throw this.asDuplicateUser(error);
    }

    return this.signatory(context, branchId, signatoryId);
  }

  /**
   * Retire a signatory.
   *
   * Never a delete. A released report names the person who signed it, and
   * Phase 12.2 resolves that attribution through this table — a row that
   * vanished would leave a released document unable to say who stood behind
   * it (AGENTS.md: retire rather than delete anything a report may
   * reference).
   */
  async retireSignatory(
    context: TenantContext,
    branchId: string,
    signatoryId: string,
  ): Promise<ReportSignatory> {
    const signatory = await this.signatory(context, branchId, signatoryId);

    await this.repositories
      .for(ReportSignatory, context)
      .update({ id: signatory.id }, { status: "INACTIVE" as const });

    return this.signatory(context, branchId, signatoryId);
  }

  async setSignature(
    context: TenantContext,
    branchId: string,
    signatoryId: string,
    upload: { mimeType: string; bytes: Buffer },
  ): Promise<ReportSignatory> {
    const signatory = await this.signatory(context, branchId, signatoryId);
    this.files.assertImage(upload.mimeType);

    const stored = await this.files.store(context, {
      entityType: "SIGNATORY_SIGNATURE",
      entityId: signatory.id,
      mimeType: upload.mimeType,
      bytes: upload.bytes,
    });

    const previous = signatory.signatureFileId;

    await this.repositories
      .for(ReportSignatory, context)
      .update({ id: signatory.id }, { signatureFileId: stored.id });

    if (previous !== null) await this.files.remove(context, previous);

    return this.signatory(context, branchId, signatoryId);
  }

  /** The signatory rows a report prints, in the order they print. */
  async activeSignatories(context: TenantContext, branchId: string): Promise<ReportSignatory[]> {
    return this.repositories.for(ReportSignatory, context).find({
      where: { branchId, status: "ACTIVE" },
      order: { displayOrder: "ASC", name: "ASC" },
    });
  }

  // ------------------------------------------------------------- internals

  /**
   * The branch, if this membership may act in it.
   *
   * Branch is a second authorisation axis, not a finer tenant
   * (docs/MULTI_TENANCY.md §11): another laboratory's branch is a 404 from
   * the scoped repository, and one of this laboratory's branches the caller
   * has no grant for is refused by `assertBranchAuthorized`.
   */
  private async branch(context: TenantContext, branchId: string): Promise<Branch> {
    const branch = await this.repositories.for(Branch, context).findByIdOrFail(branchId);
    this.repositories.assertBranchAuthorized(context, branch.id);
    return branch;
  }

  private async signatory(
    context: TenantContext,
    branchId: string,
    signatoryId: string,
  ): Promise<ReportSignatory> {
    await this.branch(context, branchId);

    const signatory = await this.repositories
      .for(ReportSignatory, context)
      .findByIdOrFail(signatoryId);

    if (signatory.branchId !== branchId) {
      // Another branch's signatory reached through this branch's route is
      // "not found" for the same reason another tenant's record is: the
      // path names a thing that does not exist at it.
      throw new ConflictException({
        code: ApiErrorCode.NOT_FOUND,
        message: "That signatory belongs to a different branch.",
      });
    }

    return signatory;
  }

  /**
   * A signatory may only be linked to a user of this laboratory.
   *
   * `users` is a global identity table, so there is no composite foreign key
   * to lean on here — the membership is what ties a user to a tenant, and
   * checking it is this service's job (docs/MULTI_TENANCY.md §13).
   */
  private async assertUserBelongsHere(
    context: TenantContext,
    userId: string | null,
  ): Promise<void> {
    if (userId === null) return;

    const [membership] = await this.dataSource.manager.query<{ id: string }[]>(
      `SELECT "id" FROM "tenant_memberships"
        WHERE "tenant_id" = $1 AND "user_id" = $2 AND "status" = 'ACTIVE' LIMIT 1`,
      [context.tenantId, userId],
    );

    if (!membership) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: "That user is not a member of this laboratory.",
      });
    }
  }

  /** The partial unique index, turned into a sentence. */
  private asDuplicateUser(error: unknown): unknown {
    if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) return error;

    return new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message:
        "That user is already a signatory for this branch. " +
        "A branch names one signatory per user, so a report can say who signed it.",
    });
  }

  private view(branch: Branch, signatories: ReportSignatory[]): ReportIdentityView {
    return {
      branchId: branch.id,
      branchName: branch.name,
      legalName: branch.legalName,
      accreditationNumber: branch.accreditationNumber,
      address: branch.address,
      phone: branch.phone,
      email: branch.email,
      reportFooter: branch.reportFooter,
      letterheadFileId: branch.letterheadFileId,
      signatories,
    };
  }
}
