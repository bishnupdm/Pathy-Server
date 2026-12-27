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
import { createHash, randomBytes } from "node:crypto";
import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource, In } from "typeorm";
import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../../common/http/pagination.dto.js";
import { APP_CONFIG_KEY } from "../../config/configuration.js";
import { DELIVERY_CHANNELS } from "../../database/entities/status.js";
import { PatientDeliveryConsent } from "../../patients/entities/patient-delivery-consent.entity.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { Patient } from "../../patients/entities/patient.entity.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import { ReportDelivery } from "../entities/report-delivery.entity.js";
import { Report } from "../entities/report.entity.js";
import { DELIVERY_CHANNELS_TOKEN } from "./delivery-channel.js";
import { deliveryView } from "./delivery.view.js";
import { whatsappNumber } from "./whatsapp-number.js";
const RETRIABLE = ["FAILED"];
let DeliveryService = class DeliveryService {
    repositories;
    senders;
    dataSource;
    config;
    constructor(repositories, senders, config, dataSource) {
        this.repositories = repositories;
        this.senders = senders;
        this.dataSource = dataSource;
        this.config = config.getOrThrow(APP_CONFIG_KEY).delivery;
    }
    async channelsFor(context, reportId) {
        const report = await this.report(context, reportId);
        const patient = await this.repositories.for(Patient, context).findByIdOrFail(report.patientId);
        const consents = await this.repositories
            .for(PatientDeliveryConsent, context)
            .find({ where: { patientId: patient.id } });
        return DELIVERY_CHANNELS.map((channel) => {
            const sender = this.sender(channel);
            const destination = this.destinationFor(channel, patient);
            const consent = consents.find((row) => row.channel === channel);
            const unavailable = !sender.available()
                ? sender.unavailableReason()
                : destination === null && channel !== "COUNTER"
                    ? `This patient has no ${channel === "EMAIL" ? "email address" : "phone number"} on record.`
                    : channel !== "COUNTER" && consent?.granted !== true
                        ? `This patient has not consented to ${channel === "EMAIL" ? "email" : "WhatsApp"}.`
                        : "";
            const offer = {
                channel,
                available: unavailable === "",
                reason: unavailable === "" ? null : unavailable,
                destination,
            };
            if (channel !== "WHATSAPP")
                return offer;
            const reason = this.byHandReason(patient, consent?.granted === true);
            return {
                ...offer,
                byHand: {
                    available: reason === null,
                    reason,
                    onPatient: reason !== null && this.config.publicBaseUrl !== "",
                },
            };
        });
    }
    async whatsappMessage(context, reportId) {
        const { report, versionId } = await this.released(context, reportId);
        const offers = await this.channelsFor(context, reportId);
        const offer = offers.find((row) => row.channel === "WHATSAPP");
        const phone = whatsappNumber(offer?.destination ?? null);
        if (offer?.byHand?.available !== true || phone === null) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: offer?.byHand?.reason ?? "This report cannot be sent by WhatsApp.",
            });
        }
        const [patient, branch] = await Promise.all([
            this.repositories.for(Patient, context).findByIdOrFail(report.patientId),
            this.repositories.for(Branch, context).findByIdOrFail(report.branchId),
        ]);
        const token = mintToken();
        const now = new Date();
        const created = await this.repositories.for(ReportDelivery, context).save({
            branchId: report.branchId,
            reportId: report.id,
            reportVersionId: versionId,
            channel: "WHATSAPP",
            destination: offer.destination,
            status: "SENT",
            attempts: 1,
            nextAttemptAt: now,
            sentAt: now,
            tokenHash: digest(token),
            tokenExpiresAt: new Date(now.getTime() + this.config.linkTtlHours * 3_600_000),
            requestedBy: context.userId,
        });
        const name = [patient.firstName, patient.lastName].filter(Boolean).join(" ");
        return {
            delivery: deliveryView(created),
            phone,
            text: [
                `Dear ${name},`,
                `Your report ${report.reportNumber} from ${branch.legalName ?? branch.name} is ready.`,
                "",
                `${this.config.publicBaseUrl}/api/v1/r/${token}`,
                "",
                `This link works for ${period(this.config.linkTtlHours)}. Please do not share it.`,
            ].join("\n"),
        };
    }
    async create(context, reportId, dto) {
        const { report, versionId } = await this.released(context, reportId);
        const offers = await this.channelsFor(context, reportId);
        const offer = offers.find((row) => row.channel === dto.channel);
        if (offer === undefined || !offer.available) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: offer?.reason ?? "That is not a delivery channel this system knows.",
            });
        }
        const counter = dto.channel === "COUNTER";
        const created = await this.repositories.for(ReportDelivery, context).save({
            branchId: report.branchId,
            reportId: report.id,
            reportVersionId: versionId,
            channel: dto.channel,
            destination: offer.destination,
            status: counter ? "SENT" : "PENDING",
            attempts: counter ? 1 : 0,
            nextAttemptAt: new Date(),
            sentAt: counter ? new Date() : null,
            tokenHash: null,
            tokenExpiresAt: null,
            requestedBy: context.userId,
        });
        return deliveryView(created);
    }
    async retry(context, deliveryId) {
        const deliveries = this.repositories.for(ReportDelivery, context);
        const delivery = await this.load(context, deliveryId);
        if (!RETRIABLE.includes(delivery.status)) {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: delivery.status === "SENT"
                    ? "That delivery has already gone out."
                    : `A delivery that is ${delivery.status.toLowerCase()} cannot be retried.`,
            });
        }
        await deliveries.update({ id: delivery.id, status: "FAILED" }, {
            status: "PENDING",
            nextAttemptAt: new Date(),
            tokenHash: null,
            tokenExpiresAt: null,
        });
        return deliveryView(await this.load(context, deliveryId));
    }
    async forReport(context, reportId) {
        await this.report(context, reportId);
        const rows = await this.repositories
            .for(ReportDelivery, context)
            .find({ where: { reportId }, order: { createdAt: "DESC" } });
        return rows.map(deliveryView);
    }
    async list(context, query) {
        const { page, pageSize, skip, take } = paginationOf(query);
        if (context.authorizedBranchIds.length === 0) {
            return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
        }
        const builder = this.repositories
            .for(ReportDelivery, context)
            .createQueryBuilder("delivery")
            .leftJoinAndSelect("delivery.report", "report")
            .andWhere("delivery.branchId IN (:...authorizedBranches)", {
            authorizedBranches: context.authorizedBranchIds,
        })
            .orderBy("delivery.createdAt", "DESC")
            .addOrderBy("delivery.id", "DESC")
            .skip(skip)
            .take(take);
        if (query.branchId) {
            builder.andWhere("delivery.branchId = :branchId", { branchId: query.branchId });
        }
        if (query.status && query.status !== "ALL") {
            builder.andWhere("delivery.status = :status", { status: query.status });
        }
        if (query.channel) {
            builder.andWhere("delivery.channel = :channel", { channel: query.channel });
        }
        if (query.search) {
            builder.andWhere("(report.reportNumber ILIKE :search OR delivery.destination ILIKE :search)", { search: `%${query.search}%` });
        }
        const [rows, total] = await builder.getManyAndCount();
        return { rows: rows.map(deliveryView), meta: paginatedMeta(page, pageSize, total) };
    }
    async cancelPending(manager, context, reportId) {
        await this.repositories.inTransaction(ReportDelivery, context, manager).update({ reportId, status: In(["PENDING", "FAILED"]) }, {
            status: "CANCELLED",
            failureReason: "The report was amended before this delivery went out.",
        });
    }
    destinationFor(channel, patient) {
        if (channel === "EMAIL")
            return patient.email;
        if (channel === "WHATSAPP")
            return patient.phone;
        return null;
    }
    byHandReason(patient, consented) {
        if (this.config.publicBaseUrl === "") {
            return "Report links are not set up for this deployment. Set PUBLIC_BASE_URL.";
        }
        if (patient.phone === null)
            return "This patient has no phone number on record.";
        if (whatsappNumber(patient.phone) === null) {
            return "This patient's phone number is not complete.";
        }
        return consented ? null : "This patient has not consented to WhatsApp.";
    }
    async released(context, reportId) {
        const report = await this.report(context, reportId);
        if (report.status !== "RELEASED" || report.currentVersionId === null) {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: `Report ${report.reportNumber} has not been released, so it cannot be sent to the ` +
                    "patient. Release it first.",
            });
        }
        return { report, versionId: report.currentVersionId };
    }
    sender(channel) {
        const sender = this.senders.find((candidate) => candidate.channel === channel);
        if (sender === undefined) {
            throw new Error(`No delivery channel is registered for ${channel}.`);
        }
        return sender;
    }
    async report(context, reportId) {
        const report = await this.repositories.for(Report, context).findByIdOrFail(reportId);
        this.repositories.assertBranchAuthorized(context, report.branchId);
        return report;
    }
    async load(context, deliveryId) {
        const delivery = await this.repositories
            .for(ReportDelivery, context)
            .findByIdOrFail(deliveryId, { relations: { report: true } });
        this.repositories.assertBranchAuthorized(context, delivery.branchId);
        return delivery;
    }
};
DeliveryService = __decorate([
    Injectable(),
    __param(1, Inject(DELIVERY_CHANNELS_TOKEN)),
    __metadata("design:paramtypes", [TenantRepositoryFactory, Array, ConfigService,
        DataSource])
], DeliveryService);
export { DeliveryService };
export function mintToken() {
    return randomBytes(32).toString("base64url");
}
function period(hours) {
    const [count, unit] = hours >= 48 ? [Math.floor(hours / 24), "day"] : [hours, "hour"];
    return `${String(count)} ${unit}${count === 1 ? "" : "s"}`;
}
export function digest(token) {
    return createHash("sha256").update(token).digest("hex");
}
//# sourceMappingURL=delivery.service.js.map