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
var HealthService_1;
import { Injectable, Logger } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";
let HealthService = HealthService_1 = class HealthService {
    dataSource;
    logger = new Logger(HealthService_1.name);
    constructor(dataSource) {
        this.dataSource = dataSource;
    }
    async check() {
        const database = await this.checkDatabase();
        return {
            status: database.status === "up" ? "ok" : "degraded",
            uptimeSeconds: Math.round(process.uptime()),
            timestamp: new Date().toISOString(),
            checks: { database, jobs: database.status === "up" ? await this.jobs() : "late" },
        };
    }
    async jobs() {
        const rows = await this.dataSource
            .query(`SELECT min("last_ok_at") < now() - interval '3 hours' AS "late" FROM "platform_jobs"`)
            .catch(() => [{ late: true }]);
        const late = rows[0]?.late ?? null;
        return late === null ? "never" : late ? "late" : "up";
    }
    async checkDatabase() {
        const startedAt = process.hrtime.bigint();
        try {
            if (!this.dataSource.isInitialized)
                return { status: "down" };
            await this.dataSource.query("SELECT 1");
            return {
                status: "up",
                latencyMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
            };
        }
        catch (error) {
            this.logger.error("Database health check failed", error instanceof Error ? error.stack : String(error));
            return { status: "down" };
        }
    }
};
HealthService = HealthService_1 = __decorate([
    Injectable(),
    __param(0, InjectDataSource()),
    __metadata("design:paramtypes", [DataSource])
], HealthService);
export { HealthService };
//# sourceMappingURL=health.service.js.map