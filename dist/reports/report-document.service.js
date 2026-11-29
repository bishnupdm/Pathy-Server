var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Injectable } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import { Branch } from "../branch/entities/branch.entity.js";
import { FilesService } from "../files/files.service.js";
import { ReportIdentityService } from "../files/report-identity.service.js";
import { Order } from "../orders/entities/order.entity.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import { MicroResult } from "../results/entities/micro-result.entity.js";
import { NarrativeResult } from "../results/entities/narrative-result.entity.js";
import { Result } from "../results/entities/result.entity.js";
import { ReportSignatory } from "../files/entities/report-signatory.entity.js";
import { SampleItem } from "../samples/entities/sample-item.entity.js";
import { Sample } from "../samples/entities/sample.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { Visit } from "../visits/entities/visit.entity.js";
const STATED = ["SUBMITTED", "UNDER_VERIFICATION", "VERIFIED", "RELEASED"];
const VERIFIED = ["VERIFIED", "RELEASED"];
let ReportDocumentService = class ReportDocumentService {
    repositories;
    identity;
    files;
    dataSource;
    constructor(repositories, identity, files, dataSource) {
        this.repositories = repositories;
        this.identity = identity;
        this.files = files;
        this.dataSource = dataSource;
    }
    async forOrder(context, orderId, options) {
        const order = await this.repositories
            .for(Order, context)
            .findByIdOrFail(orderId, { relations: { patient: true } });
        this.repositories.assertBranchAuthorized(context, order.branchId);
        const [branch, visit, items] = await Promise.all([
            this.repositories.for(Branch, context).findByIdOrFail(order.branchId),
            this.repositories
                .for(Visit, context)
                .findOne({ where: { id: order.visitId }, relations: { doctor: true } }),
            this.repositories.for(OrderItem, context).find({
                where: { orderId },
                relations: { test: true },
            }),
        ]);
        const live = items
            .filter((item) => item.testId !== null && item.status !== "CANCELLED")
            .sort((left, right) => (left.test?.name ?? "").localeCompare(right.test?.name ?? ""));
        const [sections, signatories, letterhead] = await Promise.all([
            this.sectionsFor(context, live, order.branchId, options.verifiedOnly === true),
            this.signatoriesFor(context, order.branchId),
            branch.letterheadFileId === null
                ? Promise.resolve(null)
                : this.files.dataUri(context, branch.letterheadFileId),
        ]);
        return {
            branch: {
                name: branch.legalName ?? branch.name,
                address: branch.address,
                phone: branch.phone,
                email: branch.email,
                accreditationNumber: branch.accreditationNumber,
                letterhead,
                footer: branch.reportFooter,
            },
            patient: {
                name: [order.patient.firstName, order.patient.lastName].filter(Boolean).join(" "),
                code: order.patient.patientCode,
                gender: order.patient.gender,
                age: ageAt(order.patient.dateOfBirth, order.createdAt),
                ageIsEstimated: order.patient.dobIsEstimated,
            },
            order: {
                number: order.orderNumber,
                placedAt: order.createdAt,
                priority: order.priority,
                referringDoctor: visit?.doctor?.name ?? null,
            },
            report: options.report ?? null,
            sections,
            signatories,
            generatedAt: new Date(),
            watermark: options.watermark,
        };
    }
    async sectionsFor(context, items, branchId, verifiedOnly) {
        if (items.length === 0)
            return [];
        const ids = items.map((item) => item.id);
        const statuses = verifiedOnly ? VERIFIED : STATED;
        const [quantitative, micro, narrative, specimens, attributions] = await Promise.all([
            this.repositories.for(Result, context).find({
                where: { orderItemId: In(ids), status: In(statuses) },
                relations: { testParameter: true, referenceRange: true },
            }),
            this.repositories.for(MicroResult, context).find({
                where: { orderItemId: In(ids), status: In(statuses) },
                relations: { isolates: { organism: true, susceptibilities: { antibiotic: true } } },
            }),
            this.repositories
                .for(NarrativeResult, context)
                .find({ where: { orderItemId: In(ids), status: In(statuses) } }),
            this.specimensFor(context, ids),
            this.attributionsFor(context, ids, branchId),
        ]);
        const sections = [];
        for (const item of items) {
            const test = item.test;
            if (!test)
                continue;
            const attribution = attributions.get(item.id);
            const base = {
                testName: test.name,
                testCode: test.code,
                method: test.method,
                departmentName: null,
                specimen: specimens.get(item.id) ?? null,
                verifiedBy: attribution?.who ?? null,
                verifiedAt: attribution?.at ?? null,
            };
            if (test.resultType === "MICROBIOLOGY") {
                const culture = micro.find((row) => row.orderItemId === item.id);
                if (!culture)
                    continue;
                sections.push({
                    ...base,
                    kind: "MICROBIOLOGY",
                    verified: VERIFIED.includes(culture.status),
                    culture: {
                        result: culture.cultureResult,
                        colonyCount: culture.colonyCount,
                        note: culture.note,
                        isolates: [...(culture.isolates ?? [])]
                            .sort((left, right) => left.displayOrder - right.displayOrder)
                            .map((isolate) => ({
                            organism: isolate.organism?.name ?? "",
                            colonyCount: isolate.colonyCount,
                            note: isolate.note,
                            susceptibilities: [...(isolate.susceptibilities ?? [])]
                                .sort((left, right) => (left.antibiotic?.displayOrder ?? 0) -
                                (right.antibiotic?.displayOrder ?? 0) ||
                                (left.antibiotic?.name ?? "").localeCompare(right.antibiotic?.name ?? ""))
                                .map((cell) => ({
                                antibiotic: cell.antibiotic?.name ?? "",
                                interpretation: cell.interpretation,
                                mic: cell.mic,
                            })),
                        })),
                    },
                });
                continue;
            }
            if (test.resultType === "NARRATIVE") {
                const report = narrative.find((row) => row.orderItemId === item.id);
                if (!report)
                    continue;
                sections.push({
                    ...base,
                    kind: "NARRATIVE",
                    verified: VERIFIED.includes(report.status),
                    narrative: {
                        grossDescription: report.grossDescription,
                        microscopy: report.microscopy,
                        impression: report.impression,
                        note: report.note,
                    },
                });
                continue;
            }
            const rows = quantitative
                .filter((row) => row.orderItemId === item.id)
                .sort((left, right) => (left.testParameter?.displayOrder ?? 0) - (right.testParameter?.displayOrder ?? 0) ||
                (left.testParameter?.name ?? "").localeCompare(right.testParameter?.name ?? ""));
            if (rows.length === 0)
                continue;
            sections.push({
                ...base,
                kind: "QUANTITATIVE",
                verified: rows.every((row) => VERIFIED.includes(row.status)),
                rows: rows.map((row) => ({
                    parameter: row.testParameter?.name ?? "",
                    value: row.valueNumeric ?? row.valueText ?? "",
                    unit: row.unit,
                    referenceRange: formatRange(row.referenceRange),
                    flag: row.flag,
                })),
            });
        }
        return sections;
    }
    async attributionsFor(context, orderItemIds, branchId) {
        const rows = await this.dataSource.manager.query(`
          SELECT DISTINCT ON (r."order_item_id")
                 r."order_item_id" AS order_item_id,
                 r."verified_by"   AS verified_by,
                 r."verified_at"   AS verified_at,
                 u."name"          AS user_name
            FROM "order_item_results" r
            JOIN "users" u ON u."id" = r."verified_by"
           WHERE r."tenant_id" = $1
             AND r."order_item_id" = ANY(CAST($2 AS uuid[]))
             AND r."verified_at" IS NOT NULL
           ORDER BY r."order_item_id", r."verified_at" DESC
        `, [context.tenantId, [...orderItemIds]]);
        if (rows.length === 0)
            return new Map();
        const signatories = await this.repositories.for(ReportSignatory, context).find({
            where: { branchId, userId: In(rows.map((row) => row.verified_by)) },
        });
        const byUser = new Map(signatories
            .filter((row) => row.userId !== null)
            .map((row) => [row.userId, row]));
        return new Map(rows.map((row) => {
            const signatory = byUser.get(row.verified_by);
            return [
                row.order_item_id,
                {
                    who: {
                        name: signatory?.name ?? row.user_name,
                        designation: signatory?.designation ?? null,
                        registrationNumber: signatory?.registrationNumber ?? null,
                    },
                    at: row.verified_at,
                },
            ];
        }));
    }
    async specimensFor(context, orderItemIds) {
        const links = await this.repositories
            .for(SampleItem, context)
            .find({ where: { orderItemId: In([...orderItemIds]) } });
        if (links.length === 0)
            return new Map();
        const samples = await this.repositories
            .for(Sample, context)
            .find({ where: { id: In(links.map((link) => link.sampleId)) } });
        const byId = new Map(samples.map((sample) => [sample.id, sample]));
        const specimens = new Map();
        for (const link of links) {
            const sample = byId.get(link.sampleId);
            if (!sample)
                continue;
            const current = specimens.get(link.orderItemId);
            if (current !== undefined && sample.status === "REJECTED")
                continue;
            specimens.set(link.orderItemId, {
                barcode: sample.barcode,
                collectedAt: sample.collectedAt,
                receivedAt: sample.receivedAt,
            });
        }
        return specimens;
    }
    async signaturesFor(context, fileId) {
        return fileId === null ? null : this.files.dataUri(context, fileId);
    }
    async signatoriesFor(context, branchId) {
        const signatories = await this.identity.activeSignatories(context, branchId);
        return Promise.all(signatories.map(async (signatory) => ({
            name: signatory.name,
            designation: signatory.designation,
            registrationNumber: signatory.registrationNumber,
            signature: await this.signaturesFor(context, signatory.signatureFileId),
        })));
    }
};
ReportDocumentService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        ReportIdentityService,
        FilesService,
        DataSource])
], ReportDocumentService);
export { ReportDocumentService };
export function ageAt(dateOfBirth, on) {
    if (dateOfBirth === null)
        return "—";
    const born = new Date(`${dateOfBirth}T00:00:00.000Z`);
    if (Number.isNaN(born.getTime()))
        return "—";
    const months = (on.getUTCFullYear() - born.getUTCFullYear()) * 12 +
        (on.getUTCMonth() - born.getUTCMonth()) -
        (on.getUTCDate() < born.getUTCDate() ? 1 : 0);
    if (months < 0)
        return "—";
    if (months < 12)
        return `${String(months)} m`;
    return `${String(Math.floor(months / 12))} y`;
}
export function formatRange(range) {
    if (!range)
        return null;
    const low = trimDecimal(range.lowValue);
    const high = trimDecimal(range.highValue);
    if (low && high)
        return `${low} – ${high}`;
    if (high)
        return `< ${high}`;
    if (low)
        return `> ${low}`;
    return null;
}
function trimDecimal(value) {
    if (value === null || value === "")
        return "";
    if (!value.includes("."))
        return value;
    return value.replace(/\.?0+$/, "");
}
//# sourceMappingURL=report-document.service.js.map