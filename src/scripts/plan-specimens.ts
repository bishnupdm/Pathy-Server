/**
 * Plans the specimens that existing orders were never given.
 *
 *   npm run specimens:plan --workspace labman-server              # dry run
 *   npm run specimens:plan --workspace labman-server -- --apply
 *
 * ## What this repairs
 *
 * `SamplesService.planForOrder` runs inside the transaction that writes an
 * order, and nothing re-runs it afterwards — correctly, because an order
 * that was planned does not want re-planning. But orders placed *before*
 * `tests.requires_specimen` existed went through the planner's old silent
 * skip: a test naming no specimen type was dropped, so an order of twenty
 * lines could be written with no tubes at all. Backfilling the catalogue
 * fixes every order placed from then on and does nothing for those.
 *
 * So this walks the orders that are still live and asks the planner to do
 * what it would have done. It is the **same service method** the API calls —
 * not a second implementation of the grouping, which is the one thing a
 * repair script must not become.
 *
 * ## Dry run is the default
 *
 * Each order is planned inside its own transaction, and without `--apply`
 * that transaction is rolled back. So a dry run exercises the real code,
 * including every refusal, and writes nothing.
 *
 * ## It refuses nothing quietly
 *
 * An order holding a test that still has no specimen type is refused by the
 * planner, named, and skipped — the next order is still attempted. Those
 * are the orders waiting on a decision `specimen-map.csv` deliberately did
 * not make, and the refusal is the list of them.
 *
 * Development and first-run tooling, like its two siblings here: a bulk
 * re-plan across a live laboratory is a decision for a person at a terminal
 * with the audit in front of them, not something to leave runnable in
 * production.
 */
import { NestFactory } from "@nestjs/core";
import { DataSource } from "typeorm";

import { AppModule } from "../app.module.js";
import { SamplesService } from "../samples/samples.service.js";
import { systemContext } from "../tenant/types/tenant-context.js";

/** Thrown to roll a dry run's transaction back. Never an error. */
class DryRun extends Error {}

interface Candidate {
  id: string;
  orderNumber: string;
  tenantId: string;
  branchId: string;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("plan-specimens is a development tool and will not run in production.");
  }

  const apply = process.argv.includes("--apply");

  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });

  try {
    const dataSource = app.get(DataSource);
    const samples = app.get(SamplesService);

    /**
     * Live orders with at least one test line carrying no live specimen.
     *
     * `planForOrder` is a no-op for an order that needs nothing, so this
     * narrowing is only to keep the report readable — the predicate it uses
     * is the planner's own, minus the `requires_specimen` filter, so an
     * order whose only gap is an unconfigured test still appears and is
     * still refused by name rather than silently passed over.
     */
    const candidates = await dataSource.query<Candidate[]>(`
      SELECT DISTINCT o."id", o."order_number" AS "orderNumber",
             o."tenant_id" AS "tenantId", o."branch_id" AS "branchId"
        FROM "orders" o
        JOIN "order_items" oi
          ON oi."order_id" = o."id" AND oi."tenant_id" = o."tenant_id"
       WHERE o."status" NOT IN ('CANCELLED', 'COMPLETED')
         AND oi."status" <> 'CANCELLED'
         AND oi."test_id" IS NOT NULL
         AND NOT EXISTS (
               SELECT 1
                 FROM "sample_items" link
                 JOIN "samples" s
                   ON s."id" = link."sample_id" AND s."tenant_id" = link."tenant_id"
                WHERE link."order_item_id" = oi."id"
                  AND link."tenant_id" = oi."tenant_id"
                  AND s."status" <> 'REJECTED'
             )
       ORDER BY o."order_number"
    `);

    if (candidates.length === 0) {
      console.log("Every live order already has its specimens planned. Nothing to do.");
      return;
    }

    console.log(
      `${String(candidates.length)} order(s) have test lines with no specimen` +
        `${apply ? "" : " — dry run, nothing will be written"}\n`,
    );

    let planned = 0;
    let refused = 0;

    for (const order of candidates) {
      // The branch the order is in, so the planner's own branch checks see
      // the access a request would have had. An empty grant means no
      // branches, never all of them.
      const context = systemContext(order.tenantId, [order.branchId]);

      const before = await count(dataSource, order);

      try {
        await dataSource.transaction(async (manager) => {
          await samples.planForOrder(manager, context, order.id);
          if (!apply) throw new DryRun();
        });
      } catch (error) {
        if (error instanceof DryRun) {
          // The rollback happened; read what the planner had written by
          // counting again is impossible now, so report the intent.
          console.log(`  ${order.orderNumber.padEnd(18)} would be planned`);
          planned += 1;
          continue;
        }

        refused += 1;
        const message = messageOf(error);
        console.log(`  ${order.orderNumber.padEnd(18)} REFUSED  ${message}`);
        continue;
      }

      const after = await count(dataSource, order);
      console.log(
        `  ${order.orderNumber.padEnd(18)} planned ${String(after - before)} specimen(s)`,
      );
      planned += 1;
    }

    console.log(
      `\n${String(planned)} order(s) ${apply ? "planned" : "would be planned"}, ` +
        `${String(refused)} refused.`,
    );

    if (refused > 0) {
      console.log(
        "A refusal names the tests that still have no specimen type. Configure them " +
          "under Master data → Tests, then run this again.",
      );
    }

    if (!apply) console.log("\nDry run. Re-run with --apply to write it.");
  } finally {
    await app.close();
  }
}

/** How many specimens this order holds now. */
async function count(dataSource: DataSource, order: Candidate): Promise<number> {
  const rows = await dataSource.query<{ n: string }[]>(
    `SELECT count(*) AS n FROM "samples" WHERE "order_id" = $1 AND "tenant_id" = $2`,
    [order.id, order.tenantId],
  );
  return Number(rows[0]?.n ?? 0);
}

/** The planner's own words, which name the tests that have to be configured. */
function messageOf(error: unknown): string {
  if (error !== null && typeof error === "object" && "getResponse" in error) {
    const body = (error as { getResponse: () => unknown }).getResponse();
    if (body !== null && typeof body === "object" && "message" in body) {
      return String(body.message);
    }
  }
  return error instanceof Error ? error.message : String(error);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
