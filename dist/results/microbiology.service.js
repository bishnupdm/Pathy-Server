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
import { DataSource, In } from "typeorm";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { Antibiotic } from "../master-data/entities/antibiotic.entity.js";
import { Organism } from "../master-data/entities/organism.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { MicroIsolate } from "./entities/micro-isolate.entity.js";
import { MicroResultVersion } from "./entities/micro-result-version.entity.js";
import { MicroResult } from "./entities/micro-result.entity.js";
import { MicroSusceptibility } from "./entities/micro-susceptibility.entity.js";
import { AMENDABLE, ResultLifecycleService } from "./result-lifecycle.service.js";
import { microSheetView } from "./micro.view.js";
import { assertUnmoved, cultureRevision } from "./stale-sheet.js";
let MicrobiologyService = class MicrobiologyService {
    repositories;
    lifecycle;
    dataSource;
    constructor(repositories, lifecycle, dataSource) {
        this.repositories = repositories;
        this.lifecycle = lifecycle;
        this.dataSource = dataSource;
    }
    async sheet(context, orderItemId) {
        const entry = await this.lifecycle.loadSheet(context, orderItemId, "MICROBIOLOGY");
        const [result, organisms, antibiotics] = await Promise.all([
            this.load(context, orderItemId),
            this.repositories
                .for(Organism, context)
                .find({ where: { status: "ACTIVE" }, order: { name: "ASC" } }),
            this.repositories
                .for(Antibiotic, context)
                .find({ where: { status: "ACTIVE" }, order: { displayOrder: "ASC", name: "ASC" } }),
        ]);
        const blocked = this.lifecycle.blockedReason(entry);
        const versions = result === null
            ? []
            : await this.repositories
                .for(MicroResultVersion, context)
                .find({ where: { microResultId: result.id }, order: { versionNumber: "DESC" } });
        return microSheetView({
            entry,
            result,
            organisms,
            antibiotics,
            versions,
            enterable: blocked === null,
            blockedReason: blocked,
            requiresVerification: this.lifecycle.verificationRequired,
        });
    }
    async save(context, orderItemId, dto) {
        await this.dataSource.transaction(async (manager) => {
            await this.lifecycle.lockSheet(manager, orderItemId);
            const entry = await this.lifecycle.loadSheet(context, orderItemId, "MICROBIOLOGY", manager);
            this.lifecycle.assertEnterable(entry);
            const result = await this.upsert(manager, context, entry);
            this.assertDraft(result);
            assertUnmoved(dto.expectedRevision, cultureRevision(await this.load(context, orderItemId, manager)), cultureRevision(dto));
            await this.writeSheet(manager, context, result, dto, {
                status: "DRAFT",
                enteredBy: result.enteredBy,
            });
        });
        return this.sheet(context, orderItemId);
    }
    async submit(context, orderItemId, dto) {
        await this.dataSource.transaction(async (manager) => {
            await this.lifecycle.lockSheet(manager, orderItemId);
            const entry = await this.lifecycle.loadSheet(context, orderItemId, "MICROBIOLOGY", manager);
            this.lifecycle.assertEnterable(entry);
            const result = await this.upsert(manager, context, entry);
            this.assertDraft(result);
            assertUnmoved(dto.expectedRevision, cultureRevision(await this.load(context, orderItemId, manager)), cultureRevision(dto));
            await this.writeSheet(manager, context, result, dto, {
                status: "SUBMITTED",
                enteredBy: context.userId,
            });
            await this.lifecycle.recordStatement(manager, context, entry, [result.id]);
        });
        return this.sheet(context, orderItemId);
    }
    async amend(context, orderItemId, dto) {
        await this.dataSource.transaction(async (manager) => {
            await this.lifecycle.lockSheet(manager, orderItemId);
            const entry = await this.lifecycle.loadSheet(context, orderItemId, "MICROBIOLOGY", manager);
            this.lifecycle.assertAmendable(entry);
            const result = await this.load(context, orderItemId, manager);
            if (result === null || !AMENDABLE.includes(result.status)) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: "This culture has not been verified, so there is nothing to amend. " +
                        "Save it as a draft and submit it in the usual way.",
                });
            }
            assertUnmoved(dto.expectedRevision, cultureRevision(result), cultureRevision(dto));
            await this.writeSheet(manager, context, result, dto, {
                status: "SUBMITTED",
                enteredBy: context.userId,
                clearVerification: true,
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
        const results = manager
            ? this.repositories.inTransaction(MicroResult, context, manager)
            : this.repositories.for(MicroResult, context);
        return results.findOne({
            where: { orderItemId },
            relations: { isolates: { organism: true, susceptibilities: { antibiotic: true } } },
        });
    }
    async upsert(manager, context, entry) {
        const results = this.repositories.inTransaction(MicroResult, context, manager);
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
            message: "This culture has already been submitted and can no longer be edited. " +
                "A verifier can send it back, or it can be amended once it has been verified.",
        });
    }
    async writeSheet(manager, context, result, dto, fields) {
        const results = this.repositories.inTransaction(MicroResult, context, manager);
        const isolates = dto.isolates ?? [];
        await this.assertReferencesExist(manager, context, isolates);
        const organismIds = isolates.map((isolate) => isolate.organismId);
        if (new Set(organismIds).size !== organismIds.length) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: "The same organism is listed twice. A culture reports one row per isolate.",
            });
        }
        const cultureResult = dto.cultureResult ?? null;
        if (fields.status !== "DRAFT" && cultureResult === null) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: "Say whether anything grew before submitting this culture. " +
                    "A report that does not answer that says nothing a clinician can act on.",
            });
        }
        if (cultureResult === "NO_GROWTH" && isolates.length > 0) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: "A culture reported as no growth cannot also name isolates. " +
                    "Record it as growth, or remove them.",
            });
        }
        if (cultureResult === "GROWTH" && isolates.length === 0) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: "A culture reported as growth has to name what grew. " +
                    "Add the isolate, or record it as mixed growth if nothing could be isolated.",
            });
        }
        await results.update({ id: result.id }, {
            cultureResult,
            colonyCount: dto.colonyCount ?? null,
            note: dto.note ?? null,
            status: fields.status,
            enteredBy: fields.enteredBy,
            ...(fields.clearVerification ? { verifiedBy: null, verifiedAt: null } : {}),
        });
        await this.repositories
            .inTransaction(MicroIsolate, context, manager)
            .delete({ microResultId: result.id });
        for (const [index, isolate] of isolates.entries()) {
            const row = await this.repositories.inTransaction(MicroIsolate, context, manager).save({
                microResultId: result.id,
                organismId: isolate.organismId,
                colonyCount: isolate.colonyCount ?? null,
                note: isolate.note ?? null,
                displayOrder: isolate.displayOrder ?? index,
            });
            for (const cell of isolate.susceptibilities ?? []) {
                await this.repositories.inTransaction(MicroSusceptibility, context, manager).save({
                    microIsolateId: row.id,
                    antibioticId: cell.antibioticId,
                    interpretation: cell.interpretation,
                    mic: cell.mic ?? null,
                });
            }
        }
    }
    async assertReferencesExist(manager, context, isolates) {
        const organismIds = [...new Set(isolates.map((isolate) => isolate.organismId))];
        const antibioticIds = [
            ...new Set(isolates.flatMap((isolate) => (isolate.susceptibilities ?? []).map((cell) => cell.antibioticId))),
        ];
        if (organismIds.length > 0) {
            const found = await this.repositories
                .inTransaction(Organism, context, manager)
                .count({ where: { id: In(organismIds) } });
            if (found !== organismIds.length) {
                throw new BadRequestException({
                    code: ApiErrorCode.VALIDATION_FAILED,
                    message: "An organism on this culture is not in this laboratory's organism master.",
                });
            }
        }
        if (antibioticIds.length > 0) {
            const found = await this.repositories
                .inTransaction(Antibiotic, context, manager)
                .count({ where: { id: In(antibioticIds) } });
            if (found !== antibioticIds.length) {
                throw new BadRequestException({
                    code: ApiErrorCode.VALIDATION_FAILED,
                    message: "An antibiotic on this culture is not in this laboratory's antibiotic master.",
                });
            }
        }
    }
};
MicrobiologyService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        ResultLifecycleService,
        DataSource])
], MicrobiologyService);
export { MicrobiologyService };
//# sourceMappingURL=microbiology.service.js.map