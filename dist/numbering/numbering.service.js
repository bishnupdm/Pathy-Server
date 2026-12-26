var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Injectable } from "@nestjs/common";
export const NumberScope = {
    PATIENT: "PATIENT",
    VISIT: "VISIT",
    ORDER: "ORDER",
    INVOICE: "INVOICE",
    PAYMENT: "PAYMENT",
    SAMPLE: "SAMPLE",
    REPORT: "REPORT",
    REFERRAL: "REFERRAL",
    DISPATCH: "DISPATCH",
};
const PREFIX = {
    PATIENT: "P",
    VISIT: "V",
    ORDER: "",
    INVOICE: "INV",
    PAYMENT: "RCP",
    SAMPLE: "S",
    REPORT: "REP",
    REFERRAL: "REF",
    DISPATCH: "DSP",
};
const WIDTH = 6;
const ORDER_WIDTH = 5;
const NO_PARTITION = "-";
const NO_PERIOD = "-";
const PATIENT_BASE = 10000n;
let NumberingService = class NumberingService {
    reportNumberFor(orderNumber) {
        return /^\d+$/.test(orderNumber) ? `R${orderNumber}` : null;
    }
    async next(manager, scope, tenantId, scopeKey = NO_PARTITION, now = new Date()) {
        const isPatient = scope === NumberScope.PATIENT;
        const period = isPatient ? NO_PERIOD : String(now.getUTCFullYear());
        const rows = await manager.query(`INSERT INTO "number_counters" ("tenant_id", "scope", "scope_key", "period", "last_value")
       VALUES ($1, $2, $3, $4, 1)
       ON CONFLICT ("tenant_id", "scope", "scope_key", "period")
         DO UPDATE SET "last_value" = "number_counters"."last_value" + 1,
                       "updated_at" = now()
       RETURNING "last_value"`, [tenantId, scope, scopeKey, period]);
        const value = rows[0]?.last_value ?? "1";
        if (isPatient)
            return `${PREFIX[scope]}${String(PATIENT_BASE + BigInt(value))}`;
        if (scope === NumberScope.ORDER) {
            return `${period.slice(-2)}${value.padStart(ORDER_WIDTH, "0")}`;
        }
        return `${PREFIX[scope]}-${period}-${value.padStart(WIDTH, "0")}`;
    }
};
NumberingService = __decorate([
    Injectable()
], NumberingService);
export { NumberingService };
//# sourceMappingURL=numbering.service.js.map