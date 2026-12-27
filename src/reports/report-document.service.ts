import { Injectable } from "@nestjs/common";
import { DataSource, In } from "typeorm";

import { Branch } from "../branch/entities/branch.entity.js";
import { Department } from "../master-data/entities/department.entity.js";
import { FilesService } from "../files/files.service.js";
import { ReportIdentityService } from "../files/report-identity.service.js";
import { Order } from "../orders/entities/order.entity.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import { MicroResult } from "../results/entities/micro-result.entity.js";
import { NarrativeResult } from "../results/entities/narrative-result.entity.js";
import { ReferenceRangesService } from "../master-data/reference-ranges.service.js";
import { Result } from "../results/entities/result.entity.js";
import { TestParameter } from "../master-data/entities/test-parameter.entity.js";
import { ReportSignatory } from "../files/entities/report-signatory.entity.js";
import { SampleItem } from "../samples/entities/sample-item.entity.js";
import { Sample } from "../samples/entities/sample.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { Visit } from "../visits/entities/visit.entity.js";
import type {
  QuantitativeRow,
  ReportAttribution,
  ReportDocument,
  ReportIdentityBlock,
  ReportSection,
  ReportSpecimen,
  ReportTimeline,
} from "./report-document.js";
import type { StoredReportDocument } from "./report-content.js";

/** Statuses a document prints. A draft is working state nobody has stated. */
const STATED = ["SUBMITTED", "UNDER_VERIFICATION", "VERIFIED", "RELEASED"];
const VERIFIED = ["VERIFIED", "RELEASED"];

/** What a caller wants assembled. */
export interface DocumentOptions {
  /** The banner across every page, or null for none. */
  watermark: string | null;
  /**
   * Print only what has been verified (docs/PHASES.md Phase 12.2 —
   * "generation from verified results only").
   *
   * False for a preview, which shows submitted findings too: that is how a
   * verifier sees what they are about to sign.
   */
  verifiedOnly?: boolean;
  /** The report this rendering is, once there is one. */
  report?: ReportIdentityBlock | null;
}

/**
 * Assemble the document a report renders from
 * (docs/PHASES.md Phase 12.1).
 *
 * ## What it prints
 *
 * Every **stated** finding on the order — submitted and beyond. A draft is
 * working state nobody has put their name to, and a document that printed
 * one would say the laboratory had reported something it has not.
 *
 * Phase 12.2 narrows this to verified results only, because that is what
 * may be *released*. A 12.1 preview showing a submitted result is the
 * point: it is how a verifier sees what they are about to sign.
 *
 * ## Everything is resolved before rendering
 *
 * Names, ages, ranges and images are all settled here, so the renderer gets
 * a flat model and cannot ask the database a question mid-page. That is
 * what makes a rendering reproducible from the model rather than from the
 * moment it ran.
 */
@Injectable()
export class ReportDocumentService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly identity: ReportIdentityService,
    private readonly files: FilesService,
    private readonly ranges: ReferenceRangesService,
    private readonly dataSource: DataSource,
  ) {}

  /** The document as it stands now, ready to draw. */
  async forOrder(
    context: TenantContext,
    orderId: string,
    options: DocumentOptions,
  ): Promise<ReportDocument> {
    return this.inline(context, await this.assemble(context, orderId, options));
  }

  /**
   * The pictures themselves in place of their file ids.
   *
   * A signature whose picture cannot be read stops the document. A report that
   * went out without the signature it was released with would look unsigned.
   */
  async inline(context: TenantContext, stored: StoredReportDocument): Promise<ReportDocument> {
    const {
      branch: { letterheadFileId, ...branch },
      ...document
    } = stored;

    const [letterhead, signatories] = await Promise.all([
      this.picture(context, letterheadFileId),
      Promise.all(
        stored.signatories.map(async ({ signatureFileId, ...signatory }) => ({
          ...signatory,
          signature: await this.picture(context, signatureFileId),
        })),
      ),
    ]);

    return { ...document, branch: { ...branch, letterhead }, signatories };
  }

  /** The same, with each picture named by its file: what a version keeps. */
  async assemble(
    context: TenantContext,
    orderId: string,
    options: DocumentOptions,
  ): Promise<StoredReportDocument> {
    const order = await this.repositories
      .for(Order, context)
      .findByIdOrFail(orderId, { relations: { patient: true } });

    this.repositories.assertBranchAuthorized(context, order.branchId);

    const [branch, visit, items] = await Promise.all([
      this.repositories.for(Branch, context).findByIdOrFail(order.branchId),
      this.repositories
        .for(Visit, context)
        .findOne({ where: { id: order.visitId }, relations: { doctor: true } }),
      this.repositories.for(OrderItem, context).find({
        where: { orderId },
        relations: { test: true },
      }),
    ]);

    // Package charge rows carry no test and nothing reports on them, and a
    // withdrawn line is not part of what the laboratory is saying.
    const live = items
      .filter((item) => item.testId !== null && item.status !== "CANCELLED")
      .sort((left, right) => (left.test?.name ?? "").localeCompare(right.test?.name ?? ""));

    const [sections, awaiting, signatories] = await Promise.all([
      this.sectionsFor(context, live, order, options.verifiedOnly === true),
      this.awaitingFor(context, live),
      this.identity.activeSignatories(context, order.branchId),
    ]);

    // One instant for the whole document: the stamp at the head and the
    // date at the foot are the same rendering and must not differ by the
    // milliseconds between two `new Date()` calls.
    const generatedAt = new Date();

    return {
      branch: {
        // The entity accountable for the report, falling back to what staff
        // call the place only when nobody has set the legal name.
        name: branch.legalName ?? branch.name,
        address: branch.address,
        phone: branch.phone,
        email: branch.email,
        accreditationNumber: branch.accreditationNumber,
        letterheadFileId: branch.letterheadFileId,
        footer: branch.reportFooter,
      },
      patient: {
        name: [order.patient.firstName, order.patient.lastName].filter(Boolean).join(" "),
        code: order.patient.patientCode,
        gender: order.patient.gender,
        age: ageAt(order.patient.dateOfBirth, order.createdAt),
        ageIsEstimated: order.patient.dobIsEstimated,
      },
      order: {
        number: order.orderNumber,
        placedAt: order.createdAt,
        priority: order.priority,
        referringDoctor: visit?.doctor?.name ?? null,
      },
      report: options.report ?? null,
      sections,
      awaiting,
      timeline: timelineOf(order, sections, options.report ?? null, generatedAt),
      signatories: signatories.map((signatory) => ({
        name: signatory.name,
        designation: signatory.designation,
        registrationNumber: signatory.registrationNumber,
        signatureFileId: signatory.signatureFileId,
      })),
      generatedAt,
      watermark: options.watermark,
    };
  }

  // ------------------------------------------------------------- internals

  /**
   * The tests with nothing signed off, or with something still to sign.
   *
   * Asked of `order_item_results`, so it is right for all three disciplines.
   * A blank draft is not work (docs/DATABASE.md §25.3): a panel whose
   * calculated value could not be worked out is still complete.
   */
  private async awaitingFor(
    context: TenantContext,
    items: readonly OrderItem[],
  ): Promise<string[]> {
    if (items.length === 0) return [];

    const rows = await this.dataSource.query<{ order_item_id: string; complete: boolean }[]>(
      `SELECT "order_item_id",
              bool_or("status" = ANY($3)) AND NOT bool_or("has_value" AND "status" <> ALL($3))
                AS "complete"
         FROM "order_item_results"
        WHERE "tenant_id" = $1 AND "order_item_id" = ANY($2)
        GROUP BY "order_item_id"`,
      [context.tenantId, items.map((item) => item.id), VERIFIED],
    );
    const complete = new Set(rows.filter((row) => row.complete).map((row) => row.order_item_id));

    return items
      .filter((item) => !complete.has(item.id))
      .map((item) => item.test?.name)
      .filter((name) => name !== undefined);
  }

  /**
   * One section per ordered test, in whichever discipline reported it.
   *
   * A line with nothing stated against it is left out rather than printed
   * empty: a report listing a test with no result reads as a finding of
   * "nothing", where the truth is that the work is not finished.
   */
  private async sectionsFor(
    context: TenantContext,
    items: readonly OrderItem[],
    order: Order,
    verifiedOnly: boolean,
  ): Promise<ReportSection[]> {
    if (items.length === 0) return [];

    const branchId = order.branchId;
    const ids = items.map((item) => item.id);
    // A generated report prints verified findings only — the phase's first
    // rule. A preview widens that to everything stated, because it is how a
    // verifier sees what they are about to sign.
    const statuses = verifiedOnly ? VERIFIED : STATED;

    const [quantitative, micro, narrative, specimens, attributions, departments] =
      await Promise.all([
        this.repositories.for(Result, context).find({
          where: { orderItemId: In(ids), status: In(statuses) },
          relations: { testParameter: true, referenceRange: true },
        }),
        this.repositories.for(MicroResult, context).find({
          where: { orderItemId: In(ids), status: In(statuses) },
          relations: { isolates: { organism: true, susceptibilities: { antibiotic: true } } },
        }),
        this.repositories
          .for(NarrativeResult, context)
          .find({ where: { orderItemId: In(ids), status: In(statuses) } }),
        this.specimensFor(context, ids),
        this.attributionsFor(context, ids, branchId),
        this.departmentsFor(context, items),
      ]);

    /**
     * The lines nothing has been stated against.
     *
     * A preview prints them as the form the result will fill in; a
     * generated report leaves them out entirely, which is why this is
     * empty when `verifiedOnly` is set rather than filtered later.
     */
    const stated = new Set([
      ...quantitative.map((row) => row.orderItemId),
      ...micro.map((row) => row.orderItemId),
      ...narrative.map((row) => row.orderItemId),
    ]);

    const pendingRows = verifiedOnly
      ? new Map<string, QuantitativeRow[]>()
      : await this.pendingRowsFor(
          context,
          items.filter((item) => !stated.has(item.id)),
          order,
          specimens,
        );

    const sections: ReportSection[] = [];

    for (const item of items) {
      const test = item.test;
      if (!test) continue;

      const attribution = attributions.get(item.id);

      const base = {
        testName: test.name,
        testCode: test.code,
        method: test.method,
        departmentName:
          test.departmentId === null ? null : (departments.get(test.departmentId) ?? null),
        specimen: specimens.get(item.id) ?? null,
        verifiedBy: attribution?.who ?? null,
        verifiedAt: attribution?.at ?? null,
        pending: false,
      };

      if (!stated.has(item.id)) {
        // Nothing stated. A generated report is silent about the line
        // (Phase 12.2); a preview prints what the result will look like.
        if (verifiedOnly) continue;

        sections.push(
          test.resultType === "MICROBIOLOGY"
            ? {
                ...base,
                kind: "MICROBIOLOGY",
                pending: true,
                verified: false,
                culture: { result: null, colonyCount: null, note: null, isolates: [] },
              }
            : test.resultType === "NARRATIVE"
              ? {
                  ...base,
                  kind: "NARRATIVE",
                  pending: true,
                  verified: false,
                  narrative: {
                    grossDescription: null,
                    microscopy: null,
                    impression: null,
                    note: null,
                  },
                }
              : {
                  ...base,
                  kind: "QUANTITATIVE",
                  pending: true,
                  verified: false,
                  rows: pendingRows.get(item.id) ?? [],
                },
        );
        continue;
      }

      if (test.resultType === "MICROBIOLOGY") {
        const culture = micro.find((row) => row.orderItemId === item.id);
        if (!culture) continue;

        sections.push({
          ...base,
          kind: "MICROBIOLOGY",
          verified: VERIFIED.includes(culture.status),
          culture: {
            result: culture.cultureResult,
            colonyCount: culture.colonyCount,
            note: culture.note,
            isolates: [...(culture.isolates ?? [])]
              .sort((left, right) => left.displayOrder - right.displayOrder)
              .map((isolate) => ({
                organism: isolate.organism?.name ?? "",
                colonyCount: isolate.colonyCount,
                note: isolate.note,
                susceptibilities: [...(isolate.susceptibilities ?? [])]
                  .sort(
                    (left, right) =>
                      (left.antibiotic?.displayOrder ?? 0) -
                        (right.antibiotic?.displayOrder ?? 0) ||
                      (left.antibiotic?.name ?? "").localeCompare(right.antibiotic?.name ?? ""),
                  )
                  .map((cell) => ({
                    antibiotic: cell.antibiotic?.name ?? "",
                    interpretation: cell.interpretation,
                    mic: cell.mic,
                  })),
              })),
          },
        });
        continue;
      }

      if (test.resultType === "NARRATIVE") {
        const report = narrative.find((row) => row.orderItemId === item.id);
        if (!report) continue;

        sections.push({
          ...base,
          kind: "NARRATIVE",
          verified: VERIFIED.includes(report.status),
          narrative: {
            grossDescription: report.grossDescription,
            microscopy: report.microscopy,
            impression: report.impression,
            note: report.note,
          },
        });
        continue;
      }

      const rows = quantitative
        .filter((row) => row.orderItemId === item.id)
        .sort(
          (left, right) =>
            (left.testParameter?.displayOrder ?? 0) - (right.testParameter?.displayOrder ?? 0) ||
            (left.testParameter?.name ?? "").localeCompare(right.testParameter?.name ?? ""),
        );

      if (rows.length === 0) continue;

      sections.push({
        ...base,
        kind: "QUANTITATIVE",
        verified: rows.every((row) => VERIFIED.includes(row.status)),
        rows: rows.map((row): QuantitativeRow => ({
          parameter: row.testParameter?.name ?? "",
          // The value as stored, never parsed to a number on the way
          // (docs/DATABASE.md §2).
          value: row.valueNumeric ?? row.valueText ?? "",
          unit: row.unit,
          referenceRange: formatRange(row.referenceRange),
          flag: row.flag,
        })),
      });
    }

    return sections;
  }

  /**
   * The empty form a pending quantitative line prints.
   *
   * One row per parameter the test defines, carrying the unit and the
   * reference range that **will** interpret the value, with no value. It is
   * what makes a report readable before the bench has finished: a clinician
   * sees the panel that is coming, not a document that is silent about it.
   *
   * ## The range here is provisional, and resolved the same way
   *
   * Through `ReferenceRangesService.resolveForParameters` — never a second
   * resolver (`docs/PHASES.md` Phase 11.2). The age it resolves against is
   * the specimen's **collection** date where there is one, falling back to
   * the order's registration rather than to now: a preview re-rendered
   * tomorrow must say what it said today, and `new Date()` here would make
   * a paediatric band move under a document that had not changed.
   *
   * Once the result is entered, the range stored on that result is what
   * prints — this never becomes a stored interpretation.
   */
  private async pendingRowsFor(
    context: TenantContext,
    items: readonly OrderItem[],
    order: Order,
    specimens: ReadonlyMap<string, ReportSpecimen>,
  ): Promise<Map<string, QuantitativeRow[]>> {
    const quantitative = items.filter(
      (item) =>
        item.test !== null && item.test !== undefined && item.test.resultType === "QUANTITATIVE",
    );

    if (quantitative.length === 0) return new Map();

    const testIds = [
      ...new Set(quantitative.map((item) => item.testId).filter((id): id is string => id !== null)),
    ];

    const parameters = await this.repositories
      .for(TestParameter, context)
      .find({ where: { testId: In(testIds) } });

    if (parameters.length === 0) return new Map();

    const byTest = new Map<string, TestParameter[]>();
    for (const parameter of [...parameters].sort(
      (left, right) =>
        left.displayOrder - right.displayOrder || left.name.localeCompare(right.name),
    )) {
      const kept = byTest.get(parameter.testId) ?? [];
      kept.push(parameter);
      byTest.set(parameter.testId, kept);
    }

    const subject = {
      gender: order.patient.gender,
      dateOfBirth: order.patient.dateOfBirth,
    };

    // Resolved once per distinct date rather than once per line: two tubes
    // drawn on different days give a neonate different bands, and one call
    // for the whole order would quietly pick one of them.
    const resolved = new Map<string, string | null>();

    const buckets = new Map<number, { at: Date; parameterIds: string[] }>();
    for (const item of quantitative) {
      const at = specimens.get(item.id)?.collectedAt ?? order.createdAt;
      const bucket = buckets.get(at.getTime()) ?? { at, parameterIds: [] };
      bucket.parameterIds.push(...(byTest.get(item.testId ?? "") ?? []).map((row) => row.id));
      buckets.set(at.getTime(), bucket);
    }

    for (const bucket of buckets.values()) {
      const ranges = await this.ranges.resolveForParameters(
        context,
        bucket.parameterIds,
        subject,
        bucket.at,
      );

      for (const [parameterId, range] of ranges) {
        resolved.set(`${String(bucket.at.getTime())}:${parameterId}`, formatRange(range));
      }
    }

    const rows = new Map<string, QuantitativeRow[]>();

    for (const item of quantitative) {
      const at = specimens.get(item.id)?.collectedAt ?? order.createdAt;

      rows.set(
        item.id,
        (byTest.get(item.testId ?? "") ?? []).map((parameter): QuantitativeRow => ({
          parameter: parameter.name,
          value: "",
          unit: parameter.unit,
          referenceRange: resolved.get(`${String(at.getTime())}:${parameter.id}`) ?? null,
          flag: null,
        })),
      );
    }

    return rows;
  }

  /**
   * The department each test belongs to, by id.
   *
   * A separate read rather than a relation on `Test`: the entity carries
   * `department_id` and no `@ManyToOne`, and adding one to print a heading
   * would make every catalogue read join a table it does not use.
   */
  private async departmentsFor(
    context: TenantContext,
    items: readonly OrderItem[],
  ): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        items
          .map((item) => item.test?.departmentId)
          .filter((id): id is string => id !== null && id !== undefined),
      ),
    ];

    if (ids.length === 0) return new Map();

    const departments = await this.repositories
      .for(Department, context)
      .find({ where: { id: In(ids) } });

    return new Map(departments.map((department) => [department.id, department.name]));
  }

  /**
   * Who signed each line off, and when
   * (docs/PHASES.md Phase 12.2 — "the verifier's attribution").
   *
   * Asked of `order_item_results`, the view across all three disciplines,
   * so a culture and a lipid profile attribute the same way. The **latest**
   * verification on a line wins: a panel is signed when its last parameter
   * is, and that is the signature the document carries.
   *
   * The name is resolved through `report_signatories` for the branch, which
   * is what that table's optional `user_id` is for — so what prints is the
   * professional name, designation and registration the laboratory
   * configured. Where no signatory links to the verifier, the user's own
   * name stands in: an imperfectly attributed verified result is better
   * than an unattributed one.
   */
  private async attributionsFor(
    context: TenantContext,
    orderItemIds: readonly string[],
    branchId: string,
  ): Promise<Map<string, { who: ReportAttribution; at: Date }>> {
    // Raw because the question spans a view and the global `users` table,
    // which no entity maps — the same shape the other cross-table reads in
    // this system take, with the tenant named explicitly.
    const rows = await this.dataSource.manager.query<
      { order_item_id: string; verified_by: string; verified_at: Date; user_name: string }[]
    >(
      `
          SELECT DISTINCT ON (r."order_item_id")
                 r."order_item_id" AS order_item_id,
                 r."verified_by"   AS verified_by,
                 r."verified_at"   AS verified_at,
                 u."name"          AS user_name
            FROM "order_item_results" r
            JOIN "users" u ON u."id" = r."verified_by"
           WHERE r."tenant_id" = $1
             AND r."order_item_id" = ANY(CAST($2 AS uuid[]))
             AND r."verified_at" IS NOT NULL
           ORDER BY r."order_item_id", r."verified_at" DESC
        `,
      [context.tenantId, [...orderItemIds]],
    );

    if (rows.length === 0) return new Map();

    const signatories = await this.repositories.for(ReportSignatory, context).find({
      where: { branchId, userId: In(rows.map((row) => row.verified_by)) },
    });
    const byUser = new Map(
      signatories
        .filter((row) => row.userId !== null)
        .map((row) => [row.userId as string, row] as const),
    );

    return new Map(
      rows.map((row) => {
        const signatory = byUser.get(row.verified_by);

        return [
          row.order_item_id,
          {
            who: {
              name: signatory?.name ?? row.user_name,
              designation: signatory?.designation ?? null,
              registrationNumber: signatory?.registrationNumber ?? null,
            },
            at: row.verified_at,
          },
        ];
      }),
    );
  }

  /**
   * The specimen each line was run on.
   *
   * Reached through `sample_items`, the explicit specimen-to-test link, and
   * never by joining `tests.sample_type_id` — which cannot say which tube a
   * finding came from once a rejected sample has a replacement.
   */
  private async specimensFor(
    context: TenantContext,
    orderItemIds: readonly string[],
  ): Promise<Map<string, ReportSpecimen>> {
    const links = await this.repositories
      .for(SampleItem, context)
      .find({ where: { orderItemId: In([...orderItemIds]) } });

    if (links.length === 0) return new Map();

    const samples = await this.repositories
      .for(Sample, context)
      .find({ where: { id: In(links.map((link) => link.sampleId)) } });

    const byId = new Map(samples.map((sample) => [sample.id, sample]));
    const specimens = new Map<string, ReportSpecimen>();

    for (const link of links) {
      const sample = byId.get(link.sampleId);
      if (!sample) continue;

      // The live one. A rejected specimen keeps its links so a recollection
      // stays answerable, but the report names the tube the finding came
      // from — and a replacement supersedes it.
      const current = specimens.get(link.orderItemId);
      if (current !== undefined && sample.status === "REJECTED") continue;

      specimens.set(link.orderItemId, {
        barcode: sample.barcode,
        collectedAt: sample.collectedAt,
        receivedAt: sample.receivedAt,
      });
    }

    return specimens;
  }

  private async picture(context: TenantContext, fileId: string | null): Promise<string | null> {
    return fileId === null ? null : this.files.dataUri(context, fileId);
  }
}

/**
 * The four stamps the head of a report carries.
 *
 * Read off the sections rather than re-queried: `specimensFor` has already
 * resolved the live specimen for every line, and asking the samples table a
 * second question here could answer differently from the specimen line
 * printed under each test.
 *
 * Earliest collection and latest arrival, so the pair bounds the whole
 * journey — the question somebody asks of these stamps is where a slow
 * result spent its time, and two figures from the same tube would not
 * answer it for an order drawn into three.
 */
function timelineOf(
  order: Order,
  sections: readonly ReportSection[],
  report: ReportIdentityBlock | null,
  generatedAt: Date,
): ReportTimeline {
  const collected: Date[] = [];
  const received: Date[] = [];

  for (const section of sections) {
    if (section.specimen?.collectedAt != null) collected.push(section.specimen.collectedAt);
    if (section.specimen?.receivedAt != null) received.push(section.specimen.receivedAt);
  }

  return {
    registeredAt: order.createdAt,
    collectedAt: earliest(collected),
    receivedAt: latest(received),
    // When this document was produced. Not `report.releasedAt`: a version is
    // settled when it is made and release does not touch it (Phase 12.2), so
    // the release time does not exist yet and every issued report would print
    // an em dash here.
    reportedAt: report === null ? null : generatedAt,
  };
}

function earliest(dates: readonly Date[]): Date | null {
  return dates.length === 0
    ? null
    : dates.reduce((kept, date) => (date < kept ? date : kept), dates[0] as Date);
}

function latest(dates: readonly Date[]): Date | null {
  return dates.length === 0
    ? null
    : dates.reduce((kept, date) => (date > kept ? date : kept), dates[0] as Date);
}

/**
 * The patient's age on the day the order was placed.
 *
 * Whole years above one, months below — which is how a paediatric report
 * reads, and how a reference range was chosen in the first place
 * (`ReferenceRangesService`). An unknown birth date prints an em dash
 * rather than a guess.
 */
export function ageAt(dateOfBirth: string | null, on: Date): string {
  if (dateOfBirth === null) return "—";

  const born = new Date(`${dateOfBirth}T00:00:00.000Z`);
  if (Number.isNaN(born.getTime())) return "—";

  const months =
    (on.getUTCFullYear() - born.getUTCFullYear()) * 12 +
    (on.getUTCMonth() - born.getUTCMonth()) -
    (on.getUTCDate() < born.getUTCDate() ? 1 : 0);

  if (months < 0) return "—";
  if (months < 12) return `${String(months)} m`;

  return `${String(Math.floor(months / 12))} y`;
}

/**
 * The reference range as a report prints it.
 *
 * A one-sided range is ordinary — a parameter may have an upper limit and
 * no meaningful lower one — so a missing bound becomes `< x` or `> x`
 * rather than a blank half. The same shape the entry screen shows, because
 * a verifier comparing the two should not have to translate.
 */
export function formatRange(
  range: { lowValue: string | null; highValue: string | null } | null,
): string | null {
  if (!range) return null;

  const low = trimDecimal(range.lowValue);
  const high = trimDecimal(range.highValue);

  if (low && high) return `${low} – ${high}`;
  if (high) return `< ${high}`;
  if (low) return `> ${low}`;
  return null;
}

/**
 * `7.2000` as `7.2`, without touching a significant digit.
 *
 * String work, not arithmetic: `numeric(14,4)` pads every value to four
 * decimal places, and parsing one to drop the padding would round it
 * through a double (docs/DATABASE.md §2).
 */
function trimDecimal(value: string | null): string {
  if (value === null || value === "") return "";
  if (!value.includes(".")) return value;

  return value.replace(/\.?0+$/, "");
}
