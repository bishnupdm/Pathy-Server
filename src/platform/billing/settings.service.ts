import { ConflictException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../../config/configuration.js";
import type { AppEnvironment } from "../../config/configuration.js";
import type { SettingsDto } from "../dto/billing.dto.js";
import { PlatformLogService } from "../platform-log.service.js";
import type { Actor } from "../platform-log.service.js";

export interface PlatformSettings {
  sellerName: string;
  sellerAddress: string;
  sellerEmail: string;
  sellerPhone: string;
  /** Null when the business is not registered, and then no tax is charged. */
  sellerGstin: string | null;
  sacCode: string | null;
  taxRate: string;
  invoicePrefix: string;
  graceDays: number;
  /** How long a closed laboratory is kept. Null is for ever: nobody has said. */
  keepClosedDays: number | null;
  billingStartedAt: Date | null;
}

/** The business selling this, and when it began to charge. One row. */
@Injectable()
export class PlatformSettingsService {
  private readonly webBaseUrl: string;

  constructor(
    private readonly dataSource: DataSource,
    private readonly log: PlatformLogService,
    config: ConfigService,
  ) {
    this.webBaseUrl = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).safety.webBaseUrl;
  }

  /** A page under Settings, for an email. */
  page(name: "plan" | "your-data"): string {
    return `${this.webBaseUrl}/settings/${name}`;
  }

  async read(manager: EntityManager = this.dataSource.manager): Promise<PlatformSettings> {
    const [row] = await manager.query<PlatformSettings[]>(
      `SELECT "seller_name" AS "sellerName", "seller_address" AS "sellerAddress",
              "seller_email" AS "sellerEmail", "seller_phone" AS "sellerPhone",
              "seller_gstin" AS "sellerGstin", "sac_code" AS "sacCode", "tax_rate" AS "taxRate",
              "invoice_prefix" AS "invoicePrefix", "grace_days" AS "graceDays",
              "keep_closed_days" AS "keepClosedDays",
              "billing_started_at" AS "billingStartedAt"
         FROM "platform_settings"`,
    );
    if (!row) throw new Error("platform_settings has lost its row.");
    return row;
  }

  /** For charges made from now on. One already made keeps what it said. */
  save(actor: Actor, dto: SettingsDto): Promise<PlatformSettings> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(
        `UPDATE "platform_settings"
            SET "seller_name" = $1, "seller_address" = $2, "seller_email" = $3,
                "seller_phone" = $4, "seller_gstin" = $5, "sac_code" = $6, "tax_rate" = $7,
                "invoice_prefix" = $8, "grace_days" = $9, "keep_closed_days" = $10,
                "updated_at" = now()`,
        [
          dto.sellerName,
          dto.sellerAddress,
          dto.sellerEmail,
          dto.sellerPhone,
          dto.sellerGstin,
          dto.sacCode,
          dto.taxRate,
          dto.invoicePrefix,
          dto.graceDays,
          dto.keepClosedDays,
        ],
      );
      await this.log.record(manager, actor, "settings.saved");
      return this.read(manager);
    });
  }

  /** From here on a trial that ends, or a plan nobody renews, stops new cases. */
  startBilling(actor: Actor): Promise<PlatformSettings> {
    return this.dataSource.transaction(async (manager) => {
      const [ready] = await manager.query<{ ok: boolean }[]>(
        `SELECT "seller_name" <> '' AND "seller_address" <> '' AND EXISTS (
                  SELECT 1 FROM "plans" WHERE "status" = 'ACTIVE' AND "is_public") AS "ok"
           FROM "platform_settings" FOR UPDATE OF "platform_settings"`,
      );
      if (!ready?.ok) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message: "Save your business name and address, and add a plan people can choose, first.",
        });
      }
      await manager.query(
        `UPDATE "platform_settings" SET "billing_started_at" = now()
          WHERE "billing_started_at" IS NULL`,
      );
      await this.log.record(manager, actor, "billing.started");
      return this.read(manager);
    });
  }
}
