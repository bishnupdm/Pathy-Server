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
var DeliveryWorkerService_1;
import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";
import { APP_CONFIG_KEY } from "../../config/configuration.js";
import { ErrorListService } from "../../common/alerts/error-list.service.js";
import { FeaturesService } from "../../common/features/features.service.js";
import { FilesService } from "../../files/files.service.js";
import { systemContext } from "../../tenant/types/tenant-context.js";
import { DELIVERY_CHANNELS_TOKEN } from "./delivery-channel.js";
import { digest, mintToken } from "./delivery.service.js";
const BATCH_SIZE = 10;
const CLAIM = `
  WITH due AS (
    SELECT q."id"
      FROM "report_deliveries" q
      JOIN "tenants" t ON t."id" = q."tenant_id"
                      AND t."status" = 'ACTIVE' AND t."reports_included"
     WHERE q."status" = 'PENDING'
       AND q."next_attempt_at" <= now()
     ORDER BY q."next_attempt_at"
     LIMIT $1
       FOR UPDATE OF q SKIP LOCKED
  ), claimed AS (
    UPDATE "report_deliveries" d
       SET "status" = 'SENDING',
           "attempts" = d."attempts" + 1,
           "updated_at" = now()
      FROM due
     WHERE d."id" = due."id"
    RETURNING d."id", d."tenant_id", d."branch_id", d."report_id", d."report_version_id",
              d."channel", d."destination", d."attempts"
  )
  SELECT "id", "tenant_id", "branch_id", "report_id", "report_version_id",
         "channel", "destination", "attempts"
    FROM claimed
`;
let DeliveryWorkerService = DeliveryWorkerService_1 = class DeliveryWorkerService {
    senders;
    files;
    dataSource;
    features;
    errors;
    logger = new Logger(DeliveryWorkerService_1.name);
    config;
    timer = null;
    running = false;
    constructor(senders, files, config, dataSource, features, errors) {
        this.senders = senders;
        this.files = files;
        this.dataSource = dataSource;
        this.features = features;
        this.errors = errors;
        this.config = config.getOrThrow(APP_CONFIG_KEY).delivery;
    }
    onModuleInit() {
        if (!this.features.isEnabled("reports")) {
            this.logger.log("Delivery worker not started: the reports feature is disabled.");
            return;
        }
        if (!this.config.workerEnabled) {
            this.logger.log("Delivery worker disabled by configuration.");
            return;
        }
        this.timer = setInterval(() => void this.drain(), this.config.pollIntervalMs);
        this.timer.unref();
        this.logger.log(`Delivery worker polling every ${String(this.config.pollIntervalMs)}ms, ` +
            `up to ${String(this.config.maxAttempts)} attempts.`);
    }
    onModuleDestroy() {
        if (this.timer !== null)
            clearInterval(this.timer);
        this.timer = null;
    }
    async drain() {
        if (this.running)
            return 0;
        this.running = true;
        try {
            const claimed = await this.dataSource.query(CLAIM, [BATCH_SIZE]);
            for (const delivery of claimed) {
                await this.attempt(delivery);
            }
            return claimed.length;
        }
        catch (error) {
            this.logger.error(`Delivery pass failed: ${error instanceof Error ? error.message : String(error)}`);
            this.errors.record({ where: "Sending reports", error });
            return 0;
        }
        finally {
            this.running = false;
        }
    }
    async attempt(delivery) {
        const context = systemContext(delivery.tenant_id, [delivery.branch_id]);
        try {
            const assembled = await this.assemble(context, delivery);
            const sender = this.sender(delivery.channel);
            if (!sender.available())
                throw new Error(sender.unavailableReason());
            if (delivery.destination === null) {
                throw new Error("This delivery has no destination to send to.");
            }
            const token = delivery.channel === "WHATSAPP" ? mintToken() : null;
            if (token !== null) {
                if (this.config.publicBaseUrl === "") {
                    throw new Error("A report link cannot be built because PUBLIC_BASE_URL is not configured.");
                }
                await this.dataSource.query(`UPDATE "report_deliveries"
              SET "token_hash" = $2, "token_expires_at" = $3, "updated_at" = now()
            WHERE "id" = $1 AND "tenant_id" = $4`, [
                    delivery.id,
                    digest(token),
                    new Date(Date.now() + this.config.linkTtlHours * 3_600_000),
                    delivery.tenant_id,
                ]);
            }
            const { bytes } = await this.files.read(context, assembled.fileId);
            await sender.send({
                destination: delivery.destination,
                patientName: assembled.patientName,
                reportNumber: assembled.reportNumber,
                laboratoryName: assembled.laboratoryName,
                pdf: bytes,
                filename: `${assembled.reportNumber}-v${String(assembled.versionNumber)}.pdf`,
                link: token === null ? null : `${this.config.publicBaseUrl}/api/v1/r/${token}`,
            });
            await this.dataSource.query(`UPDATE "report_deliveries"
            SET "status" = 'SENT', "sent_at" = now(), "failure_reason" = NULL,
                "updated_at" = now()
          WHERE "id" = $1 AND "tenant_id" = $2`, [delivery.id, delivery.tenant_id]);
            this.logger.log(`Delivered report ${assembled.reportNumber} by ${delivery.channel}.`);
        }
        catch (error) {
            await this.recordFailure(delivery, error);
        }
    }
    async recordFailure(delivery, error) {
        const reason = (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
        const exhausted = delivery.attempts >= this.config.maxAttempts;
        const backoff = this.config.retryBackoffMs * 2 ** (delivery.attempts - 1);
        await this.dataSource.query(`UPDATE "report_deliveries"
          SET "status" = $3,
              "failure_reason" = $4,
              "next_attempt_at" = $5,
              "updated_at" = now()
        WHERE "id" = $1 AND "tenant_id" = $2`, [
            delivery.id,
            delivery.tenant_id,
            exhausted ? "FAILED" : "PENDING",
            reason,
            new Date(Date.now() + (exhausted ? 0 : backoff)),
        ]);
        this.logger[exhausted ? "error" : "warn"](`Delivery ${delivery.id} attempt ${String(delivery.attempts)} failed: ${reason}` +
            (exhausted ? " — giving up, left for a human to retry." : ""));
    }
    async assemble(context, delivery) {
        const [row] = await this.dataSource.query(`
        SELECT p."first_name", p."last_name", r."report_number",
               b."legal_name", b."name" AS branch_name,
               v."file_id", v."version_number"
          FROM "reports" r
          JOIN "patients" p ON p."id" = r."patient_id" AND p."tenant_id" = r."tenant_id"
          JOIN "branches" b ON b."id" = r."branch_id" AND b."tenant_id" = r."tenant_id"
          JOIN "report_versions" v
            ON v."id" = $3 AND v."tenant_id" = r."tenant_id" AND v."report_id" = r."id"
         WHERE r."tenant_id" = $1 AND r."id" = $2
      `, [context.tenantId, delivery.report_id, delivery.report_version_id]);
        if (!row) {
            throw new Error("The report version this delivery names could not be found.");
        }
        return {
            patientName: [row.first_name, row.last_name].filter(Boolean).join(" "),
            reportNumber: row.report_number,
            laboratoryName: row.legal_name ?? row.branch_name,
            fileId: row.file_id,
            versionNumber: row.version_number,
        };
    }
    sender(channel) {
        const sender = this.senders.find((candidate) => candidate.channel === channel);
        if (sender === undefined) {
            throw new Error(`No delivery channel is registered for ${channel}.`);
        }
        return sender;
    }
};
DeliveryWorkerService = DeliveryWorkerService_1 = __decorate([
    Injectable(),
    __param(0, Inject(DELIVERY_CHANNELS_TOKEN)),
    __metadata("design:paramtypes", [Array, FilesService,
        ConfigService,
        DataSource,
        FeaturesService,
        ErrorListService])
], DeliveryWorkerService);
export { DeliveryWorkerService };
//# sourceMappingURL=delivery-worker.service.js.map