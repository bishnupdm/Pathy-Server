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
import { NarrativeTemplate } from "../master-data/entities/narrative-template.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { NarrativeResultVersion } from "./entities/narrative-result-version.entity.js";
import { NarrativeResult } from "./entities/narrative-result.entity.js";
import { AMENDABLE, ResultLifecycleService } from "./result-lifecycle.service.js";
import { narrativeSheetView } from "./narrative.view.js";
import { assertUnmoved, narrativeRevision } from "./stale-sheet.js";
let NarrativeService = class NarrativeService {
    repositories;
    lifecycle;
    dataSource;
    constructor(repositories, lifecycle, dataSource) {
        this.repositories = repositories;
        this.lifecycle = lifecycle;
        this.dataSource = dataSource;
    }
    async sheet(context, orderItemId) {
        const entry = await this.lifecycle.loadSheet(context, orderItemId, "NARRATIVE");
        const [result, templates] = await Promise.all([
            this.load(context, orderItemId),
            this.templatesFor(context, entry),
        ]);
        const blocked = this.lifecycle.blockedReason(entry);
        const versions = result === null
            ? []
            : await this.repositories
                .for(NarrativeResultVersion, context)
                .find({ where: { narrativeResultId: result.id }, order: { versionNumber: "DESC" } });
        return narrativeSheetView({
            entry,
            result,
            templates,
            versions,
            enterable: blocked === null,
            blockedReason: blocked,
            requiresVerification: this.lifecycle.verificationRequired,
        });
    }
    async save(context, orderItemId, dto) {
        await this.dataSource.transaction(async (manager) => {
            await this.lifecycle.lockSheet(manager, orderItemId);
            const entry = await this.lifecycle.loadSheet(context, orderItemId, "NARRATIVE", manager);
            this.lifecycle.assertEnterable(entry);
            const result = await this.upsert(manager, context, entry);
            this.assertDraft(result);
            assertUnmoved(dto.expectedRevision, narrativeRevision(result), narrativeRevision(dto));
            await this.repositories
                .inTransaction(NarrativeResult, context, manager)
                .update({ id: result.id }, this.sections(dto));
        });
        return this.sheet(context, orderItemId);
    }
    async applyTemplate(context, orderItemId, dto) {
        await this.dataSource.transaction(async (manager) => {
            await this.lifecycle.lockSheet(manager, orderItemId);
            const entry = await this.lifecycle.loadSheet(context, orderItemId, "NARRATIVE", manager);
            this.lifecycle.assertEnterable(entry);
            const template = await this.repositories
                .inTransaction(NarrativeTemplate, context, manager)
                .findByIdOrFail(dto.narrativeTemplateId);
            if (template.status !== "ACTIVE") {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: `${template.name} has been retired and can no longer be applied.`,
                });
            }
            const result = await this.upsert(manager, context, entry);
            this.assertDraft(result);
            await this.repositories.inTransaction(NarrativeResult, context, manager).update({ id: result.id }, {
                grossDescription: template.grossDescription ?? result.grossDescription,
                microscopy: template.microscopy ?? result.microscopy,
                impression: template.impression ?? result.impression,
                note: template.note ?? result.note,
            });
        });
        return this.sheet(context, orderItemId);
    }
    async submit(context, orderItemId, dto) {
        await this.dataSource.transaction(async (manager) => {
            await this.lifecycle.lockSheet(manager, orderItemId);
            const entry = await this.lifecycle.loadSheet(context, orderItemId, "NARRATIVE", manager);
            this.lifecycle.assertEnterable(entry);
            const results = this.repositories.inTransaction(NarrativeResult, context, manager);
            const result = await this.upsert(manager, context, entry);
            this.assertDraft(result);
            assertUnmoved(dto.expectedRevision, narrativeRevision(result), narrativeRevision(dto));
            const sections = this.sections(dto);
            const impression = sections.impression ?? null;
            if (impression === null || impression.trim() === "") {
                throw new BadRequestException({
                    code: ApiErrorCode.VALIDATION_FAILED,
                    message: "Write the impression before submitting this report. " +
                        "It is the diagnosis, and a report without one says nothing a clinician can act on.",
                });
            }
            await results.update({ id: result.id }, { ...sections, status: "SUBMITTED", enteredBy: context.userId });
            await this.lifecycle.recordStatement(manager, context, entry, [result.id]);
        });
        return this.sheet(context, orderItemId);
    }
    async amend(context, orderItemId, dto) {
        await this.dataSource.transaction(async (manager) => {
            await this.lifecycle.lockSheet(manager, orderItemId);
            const entry = await this.lifecycle.loadSheet(context, orderItemId, "NARRATIVE", manager);
            this.lifecycle.assertAmendable(entry);
            const result = await this.load(context, orderItemId, manager);
            if (result === null || !AMENDABLE.includes(result.status)) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: "This report has not been verified, so there is nothing to amend. " +
                        "Save it as a draft and submit it in the usual way.",
                });
            }
            assertUnmoved(dto.expectedRevision, narrativeRevision(result), narrativeRevision(dto));
            const sections = this.sections(dto);
            const impression = sections.impression ?? null;
            if (impression === null || impression.trim() === "") {
                throw new BadRequestException({
                    code: ApiErrorCode.VALIDATION_FAILED,
                    message: "An amendment states a corrected report; it cannot withdraw the impression.",
                });
            }
            await this.repositories.inTransaction(NarrativeResult, context, manager).update({ id: result.id }, {
                ...sections,
                status: "SUBMITTED",
                enteredBy: context.userId,
                verifiedBy: null,
                verifiedAt: null,
            });
            await this.lifecycle.recordStatement(manager, context, entry, [result.id], dto.reason);
        });
        return this.sheet(context, orderItemId);
    }
    async review(context, orderItemId) {
        await this.lifecycle.review(context, orderItemId);
        return this.sheet(context, orderItemId);
    }
    async verify(context, orderItemId) {
        await this.lifecycle.verify(context, orderItemId);
        return this.sheet(context, orderItemId);
    }
    async reject(context, orderItemId, reason) {
        await this.lifecycle.reject(context, orderItemId, reason);
        return this.sheet(context, orderItemId);
    }
    async load(context, orderItemId, manager) {
        return (manager
            ? this.repositories.inTransaction(NarrativeResult, context, manager)
            : this.repositories.for(NarrativeResult, context)).findOne({ where: { orderItemId } });
    }
    async upsert(manager, context, entry) {
        const results = this.repositories.inTransaction(NarrativeResult, context, manager);
        const existing = await results.findOne({ where: { orderItemId: entry.orderItem.id } });
        if (existing)
            return existing;
        return results.save({
            branchId: entry.order.branchId,
            orderItemId: entry.orderItem.id,
            sampleId: entry.sample?.id ?? null,
            status: "DRAFT",
        });
    }
    assertDraft(result) {
        if (result.status === "DRAFT")
            return;
        throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: "This report has already been submitted and can no longer be edited. " +
                "A verifier can send it back, or it can be amended once it has been verified.",
        });
    }
    sections(dto) {
        return {
            grossDescription: dto.grossDescription ?? null,
            microscopy: dto.microscopy ?? null,
            impression: dto.impression ?? null,
            note: dto.note ?? null,
        };
    }
    async templatesFor(context, entry) {
        const sampleTypeId = entry.orderItem.test?.sampleTypeId ?? null;
        const templates = await this.repositories
            .for(NarrativeTemplate, context)
            .find({ where: { status: "ACTIVE" }, order: { name: "ASC" } });
        return templates.filter((template) => template.sampleTypeId === null || template.sampleTypeId === sampleTypeId);
    }
};
NarrativeService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        ResultLifecycleService,
        DataSource])
], NarrativeService);
export { NarrativeService };
//# sourceMappingURL=narrative.service.js.map