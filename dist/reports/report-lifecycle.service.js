var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { BadRequestException, ConflictException, Injectable, NotFoundException, } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import { FilesService } from "../files/files.service.js";
import { NumberScope, NumberingService } from "../numbering/numbering.service.js";
import { Order } from "../orders/entities/order.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { DeliveryService } from "./delivery/delivery.service.js";
import { ReportVersion } from "./entities/report-version.entity.js";
import { Report } from "./entities/report.entity.js";
import { DocumentChromeService } from "../documents/document-chrome.service.js";
import { ReportDocumentService } from "./report-document.service.js";
import { ReportPdfService } from "./report-pdf.service.js";
import { reportView } from "./report.view.js";
const AWAITING_RELEASE = ["GENERATED", "AMENDED"];
const UNACKNOWLEDGED_CRITICAL = `
  SELECT p."name" AS parameter
    FROM "results" r
    JOIN "order_items" oi
      ON oi."id" = r."order_item_id" AND oi."tenant_id" = r."tenant_id"
    JOIN "test_parameters" p
      ON p."id" = r."test_parameter_id" AND p."tenant_id" = r."tenant_id"
   WHERE r."tenant_id" = $1
     AND oi."order_id" = $2
     AND r."flag" IN ('CRITICAL_LOW', 'CRITICAL_HIGH')
     AND r."status" IN ('VERIFIED', 'RELEASED')
     AND NOT EXISTS (
       SELECT 1 FROM "critical_value_acknowledgements" a
        WHERE a."result_id" = r."id"
          AND a."tenant_id" = r."tenant_id"
          AND a."result_version" = r."version"
     )
`;
let ReportLifecycleService = class ReportLifecycleService {
    repositories;
    documents;
    pdfs;
    chrome;
    files;
    numbering;
    deliveries;
    dataSource;
    constructor(repositories, documents, pdfs, chrome, files, numbering, deliveries, dataSource) {
        this.repositories = repositories;
        this.documents = documents;
        this.pdfs = pdfs;
        this.chrome = chrome;
        this.files = files;
        this.numbering = numbering;
        this.deliveries = deliveries;
        this.dataSource = dataSource;
    }
    async generate(context, orderId) {
        const order = await this.order(context, orderId);
        const existing = await this.findForOrder(context, orderId);
        if (existing !== null && existing.status === "RELEASED") {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: `Report ${existing.reportNumber} has already been released and cannot be regenerated. ` +
                    "Amend it instead, with a reason.",
            });
        }
        const version = existing?.currentVersionId ?? null;
        const nextNumber = existing === null ? 1 : (existing.currentVersion?.versionNumber ?? 1);
        const number = existing?.reportNumber ?? this.numbering.reportNumberFor(order.orderNumber);
        const content = await this.contentFor(context, orderId, {
            number,
            version: nextNumber,
            releasedAt: null,
        });
        return this.dataSource.transaction(async (manager) => {
            const reports = this.repositories.inTransaction(Report, context, manager);
            const versions = this.repositories.inTransaction(ReportVersion, context, manager);
            const report = existing ??
                (await reports.save({
                    branchId: order.branchId,
                    patientId: order.patientId,
                    orderId: order.id,
                    reportNumber: number ??
                        (await this.numbering.next(manager, NumberScope.REPORT, context.tenantId, order.branchId)),
                    status: "GENERATED",
                }));
            const superseded = version === null ? null : await versions.findOne({ where: { id: version } });
            if (superseded === null) {
                const created = await versions.save({
                    reportId: report.id,
                    versionNumber: 1,
                    content,
                    generatedAt: new Date(),
                    createdBy: context.userId,
                    releaseReason: null,
                });
                await reports.update({ id: report.id }, { currentVersionId: created.id });
            }
            else {
                await versions.update({ id: superseded.id }, { content, fileId: null, generatedAt: new Date(), createdBy: context.userId });
                if (superseded.fileId !== null) {
                    await this.files.remove(context, superseded.fileId, manager);
                }
            }
            return this.detail(context, report.id, manager);
        });
    }
    async release(context, reportId) {
        return this.dataSource.transaction(async (manager) => {
            const reports = this.repositories.inTransaction(Report, context, manager);
            const report = await this.load(context, reportId, manager);
            if (report.status === "RELEASED") {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: `Report ${report.reportNumber} has already been released.`,
                });
            }
            if (report.currentVersionId === null) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: "This report has no generated version to release.",
                });
            }
            await this.assertCriticalValuesAcknowledged(manager, context, report.orderId);
            const at = new Date();
            const released = await reports.update({ id: report.id, status: In(AWAITING_RELEASE) }, { status: "RELEASED", releasedAt: at });
            if (released.affected === 0) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: "This report has been changed by someone else since you loaded it. " +
                        "Reload and try again.",
                });
            }
            await this.repositories
                .inTransaction(ReportVersion, context, manager)
                .update({ id: report.currentVersionId }, { releasedAt: at });
            await this.markResultsReleased(manager, context, report.orderId);
            return this.detail(context, report.id, manager);
        });
    }
    async amend(context, reportId, dto) {
        const report = await this.load(context, reportId);
        if (report.status !== "RELEASED") {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "This report has not been released, so there is nothing to amend. " +
                    "Generate it again to pick up corrected results.",
            });
        }
        const nextVersion = (report.currentVersion?.versionNumber ?? 1) + 1;
        const content = await this.contentFor(context, report.orderId, {
            number: report.reportNumber,
            version: nextVersion,
            releasedAt: null,
        });
        return this.dataSource.transaction(async (manager) => {
            const reports = this.repositories.inTransaction(Report, context, manager);
            const versions = this.repositories.inTransaction(ReportVersion, context, manager);
            const created = await versions.save({
                reportId: report.id,
                versionNumber: nextVersion,
                content,
                generatedAt: new Date(),
                createdBy: context.userId,
                releaseReason: dto.reason,
            });
            const amended = await reports.update({ id: report.id, status: "RELEASED" }, { status: "AMENDED", releasedAt: null, currentVersionId: created.id });
            if (amended.affected === 0) {
                throw new ConflictException({
                    code: ApiErrorCode.CONFLICT,
                    message: "This report has been changed by someone else since you loaded it. " +
                        "Reload and try again.",
                });
            }
            await this.deliveries.cancelPending(manager, context, report.id);
            return this.detail(context, report.id, manager);
        });
    }
    async list(context, query) {
        const { page, pageSize, skip, take } = paginationOf(query);
        if (context.authorizedBranchIds.length === 0) {
            return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
        }
        const builder = this.repositories
            .for(Report, context)
            .createQueryBuilder("report")
            .leftJoinAndSelect("report.patient", "patient")
            .leftJoinAndSelect("report.currentVersion", "currentVersion")
            .leftJoinAndSelect("report.order", "order")
            .andWhere("report.branchId IN (:...authorizedBranches)", {
            authorizedBranches: context.authorizedBranchIds,
        })
            .orderBy("report.createdAt", "DESC")
            .addOrderBy("report.reportNumber", "DESC")
            .skip(skip)
            .take(take);
        if (query.branchId) {
            builder.andWhere("report.branchId = :branchId", { branchId: query.branchId });
        }
        if (query.patientId) {
            builder.andWhere("report.patientId = :patientId", { patientId: query.patientId });
        }
        if (query.status === "AWAITING_RELEASE") {
            builder.andWhere("report.status IN (:...awaiting)", { awaiting: AWAITING_RELEASE });
        }
        else if (query.status && query.status !== "ALL") {
            builder.andWhere("report.status = :status", { status: query.status });
        }
        if (query.search) {
            builder.andWhere("(report.reportNumber ILIKE :search" +
                " OR patient.patientCode ILIKE :search" +
                " OR patient.firstName ILIKE :search" +
                " OR patient.lastName ILIKE :search)", { search: `%${query.search}%` });
        }
        const [rows, total] = await builder.getManyAndCount();
        return { rows: rows.map(reportView), meta: paginatedMeta(page, pageSize, total) };
    }
    async detail(context, reportId, manager) {
        const report = await this.load(context, reportId, manager);
        const versions = await (manager
            ? this.repositories.inTransaction(ReportVersion, context, manager)
            : this.repositories.for(ReportVersion, context)).find({ where: { reportId }, order: { versionNumber: "DESC" } });
        return { report: reportView(report), versions };
    }
    async forOrder(context, orderId) {
        await this.order(context, orderId);
        const report = await this.findForOrder(context, orderId);
        return report === null ? null : this.detail(context, report.id);
    }
    async versionPdf(context, reportId, versionId) {
        const report = await this.load(context, reportId);
        const version = await this.repositories.for(ReportVersion, context).findByIdOrFail(versionId);
        if (version.reportId !== report.id) {
            throw new NotFoundException({
                code: ApiErrorCode.NOT_FOUND,
                message: "That version belongs to a different report.",
            });
        }
        return { bytes: await this.pdfs.ofVersion(context, version.id), report, version };
    }
    async contentFor(context, orderId, identity) {
        const document = await this.documents.assemble(context, orderId, {
            watermark: null,
            verifiedOnly: true,
            report: identity.number === null
                ? null
                : { number: identity.number, version: identity.version, releasedAt: identity.releasedAt },
        });
        if (document.sections.length === 0) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: "Nothing on this order has been verified yet, so there is nothing to report. " +
                    "A report carries verified results only.",
            });
        }
        const order = await this.order(context, orderId);
        const chrome = await this.chrome.snapshotFor(context, order.branchId, "REPORT");
        return { document, chrome };
    }
    async order(context, orderId) {
        const order = await this.repositories.for(Order, context).findByIdOrFail(orderId);
        this.repositories.assertBranchAuthorized(context, order.branchId);
        if (order.status === "CANCELLED") {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "This order has been cancelled, so its results are not to be reported.",
            });
        }
        return order;
    }
    async findForOrder(context, orderId) {
        return this.repositories
            .for(Report, context)
            .findOne({ where: { orderId }, relations: { currentVersion: true } });
    }
    async load(context, reportId, manager) {
        const report = await (manager
            ? this.repositories.inTransaction(Report, context, manager)
            : this.repositories.for(Report, context)).findByIdOrFail(reportId, { relations: { patient: true, currentVersion: true } });
        this.repositories.assertBranchAuthorized(context, report.branchId);
        return report;
    }
    async assertCriticalValuesAcknowledged(manager, context, orderId) {
        const rows = await manager.query(UNACKNOWLEDGED_CRITICAL, [
            context.tenantId,
            orderId,
        ]);
        if (rows.length === 0)
            return;
        const names = [...new Set(rows.map((row) => row.parameter))].join(", ");
        throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: `${names} ${rows.length === 1 ? "is a critical value" : "are critical values"} with no ` +
                "clinician recorded as told. Record the call before releasing this report.",
        });
    }
    async markResultsReleased(manager, context, orderId) {
        for (const table of ["results", "micro_results", "narrative_results"]) {
            await manager.query(`
          UPDATE "${table}" AS r
             SET "status" = 'RELEASED', "updated_at" = now()
           WHERE r."tenant_id" = $1
             AND r."status" = 'VERIFIED'
             AND EXISTS (
               SELECT 1 FROM "order_items" oi
                WHERE oi."id" = r."order_item_id"
                  AND oi."tenant_id" = r."tenant_id"
                  AND oi."order_id" = $2
             )
        `, [context.tenantId, orderId]);
        }
    }
};
ReportLifecycleService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        ReportDocumentService,
        ReportPdfService,
        DocumentChromeService,
        FilesService,
        NumberingService,
        DeliveryService,
        DataSource])
], ReportLifecycleService);
export { ReportLifecycleService };
//# sourceMappingURL=report-lifecycle.service.js.map