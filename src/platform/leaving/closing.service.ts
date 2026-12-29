import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../../common/http/api-error-code.js";
import type { Letter } from "../../common/mail/letter.js";
import type { TenantStatus } from "../../database/entities/status.js";
import { FilesService } from "../../files/files.service.js";
import { ChargesService, day } from "../billing/charges.service.js";
import { PlatformEmailsService } from "../billing/platform-emails.service.js";
import { PlatformSettingsService } from "../billing/settings.service.js";
import { PlatformLogService } from "../platform-log.service.js";
import type { Actor } from "../platform-log.service.js";
import { deleteLaboratoryRows } from "./laboratory-tables.js";

export const NOTICE_DAYS = 30;

export interface Closure {
  askedBy: string;
  reason: string;
  askedAt: Date;
  closesAt: Date;
  /** Null while there is still time to think again. */
  closedAt: Date | null;
  /** The first day it may be erased. Null when nobody has said how long to keep one. */
  erasableFrom: Date | null;
  erasedAt: Date | null;
  /** Its files go after its records. Null with those gone means: ask again. */
  filesErasedAt: Date | null;
}

interface Laboratory {
  name: string;
  code: string;
  status: TenantStatus;
}

/**
 * How a laboratory leaves (docs/SAAS_PLAN.md §7).
 *
 * Three steps, days apart: somebody asks and there are thirty days to change
 * their mind; it closes and nobody can sign in; and a long time after that an
 * operator may erase it. Only the last cannot be undone, and it needs a
 * person, the Lab ID typed out, and a decision already made about how long
 * records are kept.
 */
@Injectable()
export class ClosingService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly charges: ChargesService,
    private readonly settings: PlatformSettingsService,
    private readonly emails: PlatformEmailsService,
    private readonly files: FilesService,
    private readonly log: PlatformLogService,
  ) {}

  async read(
    tenantId: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<Closure | null> {
    const [row] = await manager.query<Closure[]>(
      `SELECT c."asked_by" AS "askedBy", c."reason", c."asked_at" AS "askedAt",
              c."closes_at" AS "closesAt", c."closed_at" AS "closedAt",
              c."closed_at" + make_interval(days => s."keep_closed_days") AS "erasableFrom",
              c."erased_at" AS "erasedAt", c."files_erased_at" AS "filesErasedAt"
         FROM "laboratory_closures" c CROSS JOIN "platform_settings" s
        WHERE c."tenant_id" = $1`,
      [tenantId],
    );
    return row ?? null;
  }

  /** One nobody can use needs no notice, and closes at once. */
  async ask(actor: Actor, tenantId: string, labId: string, reason: string): Promise<Closure> {
    await this.dataSource.transaction(async (manager) => {
      const lab = await this.locked(manager, tenantId, labId);
      if (lab.status === "INACTIVE" || (await this.read(tenantId, manager))) {
        throw conflict("This laboratory is already closing or closed.");
      }
      const days = lab.status === "ACTIVE" ? NOTICE_DAYS : 0;
      const [made] = await manager.query<{ closes: Date }[]>(
        `INSERT INTO "laboratory_closures" ("tenant_id", "asked_by", "reason", "closes_at")
         VALUES ($1, $2, $3, now() + make_interval(days => $4)) RETURNING "closes_at" AS "closes"`,
        [tenantId, actor.name, reason, days],
      );
      await this.log.record(manager, actor, "laboratory.closing", {
        tenantId,
        subject: lab.name,
        ...(reason === "" ? {} : { detail: reason }),
      });
      if (days > 0 && made) {
        await this.tellOwner(manager, tenantId, `closing:${made.closes.toISOString()}`, {
          subject: `${lab.name} closes on ${day(made.closes)}`,
          lines: [
            `${actor.name} asked for ${lab.name} to be closed.`,
            `It works as usual until ${day(made.closes)}. After that nobody can sign in.`,
            "You can download your records before then, or change your mind.",
          ],
          action: { label: "Open your data", url: this.settings.page("your-data") },
        });
      }
    });
    await this.closeDue();
    const closure = await this.read(tenantId);
    if (!closure) throw new Error("The laboratory was not closed.");
    return closure;
  }

  async changeMind(actor: Actor, tenantId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const lab = await this.locked(manager, tenantId, null);
      const [rows] = await manager.query<[unknown[], number]>(
        `DELETE FROM "laboratory_closures"
          WHERE "tenant_id" = $1 AND "closed_at" IS NULL RETURNING "tenant_id"`,
        [tenantId],
      );
      if (rows.length === 0) throw conflict("This laboratory is not closing.");
      await this.log.record(manager, actor, "laboratory.staying", { tenantId, subject: lab.name });
    });
  }

  /** Closes every one whose day has come. */
  async closeDue(): Promise<void> {
    const due = await this.dataSource.query<{ tenant_id: string }[]>(
      `SELECT "tenant_id" FROM "laboratory_closures"
        WHERE "closed_at" IS NULL AND "closes_at" <= now()`,
    );
    for (const { tenant_id: tenantId } of due) {
      const links = await this.dataSource.transaction(async (manager) => {
        const lab = await this.locked(manager, tenantId, null);
        const [rows] = await manager.query<[{ asked_by: string }[], number]>(
          `UPDATE "laboratory_closures" SET "closed_at" = now()
            WHERE "tenant_id" = $1 AND "closed_at" IS NULL AND "closes_at" <= now()
            RETURNING "asked_by"`,
          [tenantId],
        );
        if (!rows[0]) return [];
        await manager.query(
          `UPDATE "tenants" SET "status" = 'INACTIVE', "updated_at" = now() WHERE "id" = $1`,
          [tenantId],
        );
        await this.log.record(
          manager,
          { operatorId: null, name: rows[0].asked_by, ipAddress: null },
          "laboratory.closed",
          { tenantId, subject: lab.name },
        );
        const until = (await this.read(tenantId, manager))?.erasableFrom ?? null;
        await this.tellOwner(manager, tenantId, "closed", {
          subject: `${lab.name} is closed`,
          lines: [
            `${lab.name} is closed, and nobody can sign in to it.`,
            until === null
              ? "Its records are kept. Ask us if you want them erased."
              : `Its records are kept until ${day(until)}, and then they may be erased.`,
          ],
        });
        return this.charges.stopFor(manager, tenantId);
      });
      await this.charges.cancelLinks(links);
    }
  }

  // --------------------------------------------------------------- operators

  /**
   * Every patient, result, bill and file of one laboratory, for ever. What is
   * left says that it was here, what it paid and what it agreed to.
   *
   * Asked again after the files could not be removed, it removes the files.
   */
  async erase(actor: Actor, tenantId: string, labId: string): Promise<Closure> {
    await this.dataSource.transaction(async (manager) => {
      const lab = await this.locked(manager, tenantId, labId);
      const closure = await this.read(tenantId, manager);
      if (lab.status !== "INACTIVE" || !closure?.closedAt) {
        throw conflict("Close the laboratory first.");
      }
      if (closure.erasedAt !== null) return;
      if (closure.erasableFrom === null) {
        throw conflict("First say in Settings how long a closed laboratory's records are kept.");
      }
      if (closure.erasableFrom > new Date()) {
        throw conflict(`Its records are kept until ${day(closure.erasableFrom)}.`);
      }

      const people = await manager.query<{ user_id: string }[]>(
        `SELECT "user_id" FROM "tenant_memberships" WHERE "tenant_id" = $1`,
        [tenantId],
      );
      // Lets the activity log's own guard pass this laboratory's entries.
      await manager.query(`SELECT set_config('labman.erasing_tenant', $1, true)`, [tenantId]);
      await deleteLaboratoryRows(manager, tenantId);
      // Somebody who also works, or ever worked, at another laboratory stays.
      await manager.query(
        `DELETE FROM "users" u WHERE u."id" = ANY($1::uuid[]) AND NOT EXISTS (
           SELECT 1 FROM "tenant_memberships" m WHERE m."user_id" = u."id")`,
        [people.map((person) => person.user_id)],
      );
      await manager.query(
        `UPDATE "laboratory_closures" SET "erased_at" = now(), "reason" = '' WHERE "tenant_id" = $1`,
        [tenantId],
      );
      await this.log.record(manager, actor, "laboratory.erased", { tenantId, subject: lab.name });
    });

    // After the rows, so that a failure leaves files nothing points at rather
    // than records pointing at nothing.
    await this.files.removeLaboratory(tenantId);
    await this.dataSource.query(
      `UPDATE "laboratory_closures" SET "files_erased_at" = now() WHERE "tenant_id" = $1`,
      [tenantId],
    );
    const closure = await this.read(tenantId);
    if (!closure) throw new Error("The closure is missing.");
    return closure;
  }

  // ----------------------------------------------------------------- helpers

  /** `labId` when a person had to type it, so that it is this one they mean. */
  private async locked(
    manager: EntityManager,
    tenantId: string,
    labId: string | null,
  ): Promise<Laboratory> {
    const [lab] = await manager.query<Laboratory[]>(
      `SELECT "name", "code", "status" FROM "tenants"
        WHERE "id" = $1 AND "status" <> 'MASTER' FOR UPDATE`,
      [tenantId],
    );
    if (!lab) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "No such laboratory." });
    }
    if (labId !== null && labId.trim().toUpperCase() !== lab.code) {
      throw conflict("That is not this laboratory's Lab ID.");
    }
    return lab;
  }

  private async tellOwner(
    manager: EntityManager,
    tenantId: string,
    about: string,
    { subject, ...letter }: { subject: string } & Pick<Letter, "lines" | "action">,
  ): Promise<void> {
    const owner = await this.charges.owner(manager, tenantId);
    if (!owner) return;
    await this.emails.queue(manager, {
      about: `${about}:${tenantId}`,
      tenantId,
      to: owner.email,
      subject,
      letter: { name: owner.name, ...letter },
    });
  }
}

const conflict = (message: string) =>
  new ConflictException({ code: ApiErrorCode.CONFLICT, message });
