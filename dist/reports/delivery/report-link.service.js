var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var ReportLinkService_1;
import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";
import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../../config/configuration.js";
import { FilesService } from "../../files/files.service.js";
import { ReportDelivery } from "../entities/report-delivery.entity.js";
import { ReportLinkAccess } from "../entities/report-link-access.entity.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import { systemContext } from "../../tenant/types/tenant-context.js";
import { digest } from "./delivery.service.js";
const RATE_WINDOW_MS = 60 * 60 * 1000;
let ReportLinkService = ReportLinkService_1 = class ReportLinkService {
    repositories;
    files;
    dataSource;
    logger = new Logger(ReportLinkService_1.name);
    config;
    constructor(repositories, files, config, dataSource) {
        this.repositories = repositories;
        this.files = files;
        this.dataSource = dataSource;
        this.config = config.getOrThrow(APP_CONFIG_KEY).delivery;
    }
    async open(token, request) {
        const delivery = await this.resolve(token);
        if (delivery === null)
            throw this.refuse();
        const outcome = await this.assess(delivery);
        await this.log(delivery, outcome, request);
        if (outcome !== "SERVED") {
            this.logger.warn(`Report link refused (${outcome}) for delivery ${delivery.id}.`);
            throw this.refuse();
        }
        const context = this.contextFor(delivery);
        const { bytes } = await this.files.read(context, delivery.file_id);
        return {
            bytes,
            filename: `${delivery.report_number}-v${String(delivery.version_number)}.pdf`,
        };
    }
    async accessesFor(context, deliveryId) {
        await this.repositories.for(ReportDelivery, context).assertOwns(deliveryId);
        const rows = await this.repositories.for(ReportLinkAccess, context).find({
            where: { reportDeliveryId: deliveryId },
            order: { accessedAt: "DESC" },
            take: 100,
        });
        return rows.map((row) => ({
            id: row.id,
            outcome: row.outcome,
            ipAddress: row.ipAddress,
            userAgent: row.userAgent,
            accessedAt: row.accessedAt,
        }));
    }
    async resolve(token) {
        if (token.trim() === "")
            return null;
        const [row] = await this.dataSource.query(`
        SELECT d."id", d."tenant_id", d."status", d."token_expires_at",
               v."file_id", v."version_number", r."report_number"
          FROM "report_deliveries" d
          JOIN "report_versions" v
            ON v."id" = d."report_version_id" AND v."tenant_id" = d."tenant_id"
          JOIN "reports" r ON r."id" = d."report_id" AND r."tenant_id" = d."tenant_id"
         WHERE d."token_hash" = $1
      `, [digest(token)]);
        return row ?? null;
    }
    async assess(delivery) {
        if (delivery.status === "CANCELLED")
            return "REVOKED";
        if (delivery.token_expires_at.getTime() <= Date.now())
            return "EXPIRED";
        const [counted] = await this.dataSource.query(`
        SELECT count(*) AS count
          FROM "report_link_accesses"
         WHERE "report_delivery_id" = $1
           AND "tenant_id" = $2
           AND "outcome" = 'SERVED'
           AND "accessed_at" > $3
      `, [delivery.id, delivery.tenant_id, new Date(Date.now() - RATE_WINDOW_MS)]);
        return Number(counted?.count ?? 0) >= this.config.linkMaxAccesses ? "RATE_LIMITED" : "SERVED";
    }
    async log(delivery, outcome, request) {
        await this.repositories.for(ReportLinkAccess, this.contextFor(delivery)).save({
            reportDeliveryId: delivery.id,
            outcome,
            ipAddress: request.ip,
            userAgent: request.userAgent === null ? null : request.userAgent.slice(0, 400),
        });
    }
    contextFor(delivery) {
        return systemContext(delivery.tenant_id);
    }
    refuse() {
        return new NotFoundException({
            code: ApiErrorCode.NOT_FOUND,
            message: "This report link is not available. It may have expired, or the report may have been " +
                "updated. Please contact the laboratory.",
        });
    }
};
ReportLinkService = ReportLinkService_1 = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        FilesService,
        ConfigService,
        DataSource])
], ReportLinkService);
export { ReportLinkService };
//# sourceMappingURL=report-link.service.js.map