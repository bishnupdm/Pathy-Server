var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { Branch } from "../branch/entities/branch.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { ReportSignatory } from "./entities/report-signatory.entity.js";
import { FilesService } from "./files.service.js";
let ReportIdentityService = class ReportIdentityService {
    repositories;
    files;
    dataSource;
    constructor(repositories, files, dataSource) {
        this.repositories = repositories;
        this.files = files;
        this.dataSource = dataSource;
    }
    async find(context, branchId) {
        const branch = await this.branch(context, branchId);
        const signatories = await this.repositories.for(ReportSignatory, context).find({
            where: { branchId },
            order: { displayOrder: "ASC", name: "ASC" },
        });
        return this.view(branch, signatories);
    }
    async update(context, branchId, dto) {
        const branch = await this.branch(context, branchId);
        const changes = {};
        if (dto.legalName !== undefined)
            changes.legalName = dto.legalName;
        if (dto.accreditationNumber !== undefined) {
            changes.accreditationNumber = dto.accreditationNumber;
        }
        if (dto.address !== undefined)
            changes.address = dto.address;
        if (dto.phone !== undefined)
            changes.phone = dto.phone;
        if (dto.email !== undefined)
            changes.email = dto.email;
        if (dto.reportFooter !== undefined)
            changes.reportFooter = dto.reportFooter;
        if (Object.keys(changes).length > 0) {
            await this.repositories.for(Branch, context).update({ id: branch.id }, changes);
        }
        return this.find(context, branchId);
    }
    async setLetterhead(context, branchId, upload) {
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
        if (previous !== null)
            await this.files.remove(context, previous);
        return this.find(context, branchId);
    }
    async clearLetterhead(context, branchId) {
        const branch = await this.branch(context, branchId);
        if (branch.letterheadFileId !== null) {
            await this.repositories
                .for(Branch, context)
                .update({ id: branch.id }, { letterheadFileId: null });
            await this.files.remove(context, branch.letterheadFileId);
        }
        return this.find(context, branchId);
    }
    async addSignatory(context, branchId, dto) {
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
                status: "ACTIVE",
            });
        }
        catch (error) {
            throw this.asDuplicateUser(error);
        }
    }
    async updateSignatory(context, branchId, signatoryId, dto) {
        const signatory = await this.signatory(context, branchId, signatoryId);
        if (dto.userId !== undefined)
            await this.assertUserBelongsHere(context, dto.userId);
        const changes = {};
        if (dto.name !== undefined)
            changes.name = dto.name;
        if (dto.designation !== undefined)
            changes.designation = dto.designation;
        if (dto.registrationNumber !== undefined) {
            changes.registrationNumber = dto.registrationNumber;
        }
        if (dto.userId !== undefined)
            changes.userId = dto.userId;
        if (dto.displayOrder !== undefined)
            changes.displayOrder = dto.displayOrder;
        if (dto.status !== undefined)
            changes.status = dto.status;
        try {
            await this.repositories.for(ReportSignatory, context).update({ id: signatory.id }, changes);
        }
        catch (error) {
            throw this.asDuplicateUser(error);
        }
        return this.signatory(context, branchId, signatoryId);
    }
    async retireSignatory(context, branchId, signatoryId) {
        const signatory = await this.signatory(context, branchId, signatoryId);
        await this.repositories
            .for(ReportSignatory, context)
            .update({ id: signatory.id }, { status: "INACTIVE" });
        return this.signatory(context, branchId, signatoryId);
    }
    async setSignature(context, branchId, signatoryId, upload) {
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
        if (previous !== null)
            await this.files.remove(context, previous);
        return this.signatory(context, branchId, signatoryId);
    }
    async activeSignatories(context, branchId) {
        return this.repositories.for(ReportSignatory, context).find({
            where: { branchId, status: "ACTIVE" },
            order: { displayOrder: "ASC", name: "ASC" },
        });
    }
    async branch(context, branchId) {
        const branch = await this.repositories.for(Branch, context).findByIdOrFail(branchId);
        this.repositories.assertBranchAuthorized(context, branch.id);
        return branch;
    }
    async signatory(context, branchId, signatoryId) {
        await this.branch(context, branchId);
        const signatory = await this.repositories
            .for(ReportSignatory, context)
            .findByIdOrFail(signatoryId);
        if (signatory.branchId !== branchId) {
            throw new ConflictException({
                code: ApiErrorCode.NOT_FOUND,
                message: "That signatory belongs to a different branch.",
            });
        }
        return signatory;
    }
    async assertUserBelongsHere(context, userId) {
        if (userId === null)
            return;
        const [membership] = await this.dataSource.manager.query(`SELECT "id" FROM "tenant_memberships"
        WHERE "tenant_id" = $1 AND "user_id" = $2 AND "status" = 'ACTIVE' LIMIT 1`, [context.tenantId, userId]);
        if (!membership) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: "That user is not a member of this laboratory.",
            });
        }
    }
    asDuplicateUser(error) {
        if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION)
            return error;
        return new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: "That user is already a signatory for this branch. " +
                "A branch names one signatory per user, so a report can say who signed it.",
        });
    }
    view(branch, signatories) {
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
};
ReportIdentityService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        FilesService,
        DataSource])
], ReportIdentityService);
export { ReportIdentityService };
//# sourceMappingURL=report-identity.service.js.map