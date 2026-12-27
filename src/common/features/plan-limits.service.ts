import { HttpException, HttpStatus, Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";

import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { ApiErrorCode } from "../http/api-error-code.js";

/** A month here is India's, as it is on every report of business. */
export const THIS_MONTH = `date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'`;

/**
 * What a laboratory's plan allows (docs/SAAS_PLAN.md §5).
 *
 * Asked only when a case or a branch is added. **Nothing already there is ever
 * held back**: results are entered, reports are released and patients are
 * billed whatever is owed, because the person waiting for a report is not the
 * person who has not paid.
 */
@Injectable()
export class PlanLimitsService {
  constructor(private readonly dataSource: DataSource) {}

  async assertRoomForCase(context: TenantContext): Promise<void> {
    const [plan] = await this.dataSource.query<
      { stage: string; trial: boolean; most: number | null; used: number }[]
    >(
      `SELECT b."stage", b."plan_id" IS NULL AS "trial", b."max_cases_per_month" AS "most",
              CASE WHEN b."max_cases_per_month" IS NULL THEN 0 ELSE
                (SELECT count(*)::int FROM "orders" o
                  WHERE o."tenant_id" = b."tenant_id" AND o."status" <> 'CANCELLED'
                    AND o."created_at" >= ${THIS_MONTH}) END AS "used"
         FROM "laboratory_billing" b WHERE b."tenant_id" = $1`,
      [context.tenantId],
    );
    if (plan?.stage === "RESTRICTED") {
      throw notInPlan(
        `The ${plan.trial ? "trial" : "plan"} has ended, so new cases cannot be added. ` +
          "Everything already here still works. The account owner can choose one in Plan and payments.",
      );
    }
    if (plan && plan.most !== null && plan.used >= plan.most) {
      throw notInPlan(
        `This plan allows ${plan.most.toLocaleString("en-IN")} cases a month and they are used. ` +
          "The account owner can choose a bigger plan.",
      );
    }
  }

  async assertRoomForBranch(context: TenantContext): Promise<void> {
    const [plan] = await this.dataSource.query<{ most: number | null; used: number }[]>(
      `SELECT b."max_branches" AS "most",
              (SELECT count(*)::int FROM "branches" x
                WHERE x."tenant_id" = b."tenant_id" AND x."status" = 'ACTIVE') AS "used"
         FROM "laboratory_billing" b WHERE b."tenant_id" = $1`,
      [context.tenantId],
    );
    if (plan && plan.most !== null && plan.used >= plan.most) {
      throw notInPlan(
        `This plan allows ${String(plan.most)} ${plan.most === 1 ? "branch" : "branches"}. ` +
          "The account owner can choose a bigger plan.",
      );
    }
  }
}

const notInPlan = (message: string) =>
  new HttpException(
    { code: ApiErrorCode.FEATURE_NOT_ENABLED, message },
    HttpStatus.PAYMENT_REQUIRED,
  );
