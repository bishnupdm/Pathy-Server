import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { SqlState, sqlStateOf } from "../../common/db/sql-state.js";
import { ApiErrorCode } from "../../common/http/api-error-code.js";
import type { PlanDto } from "../dto/billing.dto.js";
import { PlatformLogService } from "../platform-log.service.js";
import type { Actor } from "../platform-log.service.js";

export interface Plan {
  id: string;
  name: string;
  description: string;
  monthlyPrice: string | null;
  yearlyPrice: string | null;
  /** Null is no limit. */
  maxBranches: number | null;
  maxCasesPerMonth: number | null;
  reportsIncluded: boolean;
}

export interface PlanRow extends Plan {
  isPublic: boolean;
  position: number;
  status: "ACTIVE" | "INACTIVE";
  laboratories: number;
}

export const PLAN = `
  p."id", p."name", p."description", p."monthly_price" AS "monthlyPrice",
  p."yearly_price" AS "yearlyPrice", p."max_branches" AS "maxBranches",
  p."max_cases_per_month" AS "maxCasesPerMonth", p."reports_included" AS "reportsIncluded"`;
const ROW = `
  SELECT ${PLAN}, p."is_public" AS "isPublic", p."position", p."status",
         (SELECT count(*)::int FROM "subscriptions" s WHERE s."plan_id" = p."id") AS "laboratories"
    FROM "plans" p`;

/**
 * What is for sale. A laboratory copies its plan when it pays, so changing one
 * changes what the next laboratory is sold and nothing anybody already has.
 */
@Injectable()
export class PlansService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly log: PlatformLogService,
  ) {}

  list(): Promise<PlanRow[]> {
    return this.dataSource.query<PlanRow[]>(
      `${ROW} ORDER BY p."status", p."position", p."monthly_price", p."name"`,
    );
  }

  /** The price page. Nothing on it depends on who is asking. */
  onSale(): Promise<Plan[]> {
    return this.dataSource.query<Plan[]>(
      `SELECT ${PLAN} FROM "plans" p WHERE p."status" = 'ACTIVE' AND p."is_public"
        ORDER BY p."position", p."monthly_price", p."name"`,
    );
  }

  create(actor: Actor, dto: PlanDto): Promise<PlanRow> {
    return this.write(actor, dto, async (manager, values) => {
      const [row] = await manager.query<{ id: string }[]>(
        `INSERT INTO "plans" ("name", "description", "monthly_price", "yearly_price",
                              "max_branches", "max_cases_per_month", "reports_included",
                              "is_public", "position", "status")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING "id"`,
        values,
      );
      return row?.id;
    });
  }

  update(actor: Actor, id: string, dto: PlanDto): Promise<PlanRow> {
    return this.write(actor, dto, async (manager, values) => {
      const [rows] = await manager.query<[{ id: string }[], number]>(
        `UPDATE "plans" SET "name" = $1, "description" = $2, "monthly_price" = $3,
                "yearly_price" = $4, "max_branches" = $5, "max_cases_per_month" = $6,
                "reports_included" = $7, "is_public" = $8, "position" = $9, "status" = $10,
                "updated_at" = now()
          WHERE "id" = $11 RETURNING "id"`,
        [...values, id],
      );
      return rows[0]?.id;
    });
  }

  private async write(
    actor: Actor,
    dto: PlanDto,
    save: (manager: EntityManager, values: unknown[]) => Promise<string | undefined>,
  ): Promise<PlanRow> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const id = await save(manager, [
          dto.name,
          dto.description,
          dto.monthlyPrice,
          dto.yearlyPrice,
          dto.maxBranches,
          dto.maxCasesPerMonth,
          dto.reportsIncluded,
          dto.isPublic,
          dto.position,
          dto.active ? "ACTIVE" : "INACTIVE",
        ]);
        const [row] = await manager.query<PlanRow[]>(`${ROW} WHERE p."id" = $1`, [id ?? null]);
        if (!row) {
          throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "No such plan." });
        }
        await this.log.record(manager, actor, "plan.saved", { subject: row.name });
        return row;
      });
    } catch (error) {
      if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) throw error;
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: `There is already a plan called ${dto.name}.`,
      });
    }
  }
}
