import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";

import { CatalogueService } from "../../master-data/catalogue.service.js";
import type {
  CreateCatalogueItemDto,
  UpdateCatalogueItemDto,
} from "../../master-data/dto/catalogue.dto.js";
import type { CreateReferenceRangeDto } from "../../master-data/dto/reference-range.dto.js";
import type {
  CreateParameterOptionDto,
  CreateTestDto,
  CreateTestParameterDto,
  TestQueryDto,
  UpdateTestDto,
  UpdateTestParameterDto,
} from "../../master-data/dto/test.dto.js";
import type { ImportTestsDto } from "../../master-data/dto/test-import.dto.js";
import { Container } from "../../master-data/entities/container.entity.js";
import { Department } from "../../master-data/entities/department.entity.js";
import { SampleType } from "../../master-data/entities/sample-type.entity.js";
import { Test } from "../../master-data/entities/test.entity.js";
import { ReferenceRangesService } from "../../master-data/reference-ranges.service.js";
import { TestImportService } from "../../master-data/test-import.service.js";
import { TestParametersService } from "../../master-data/test-parameters.service.js";
import { TestsService } from "../../master-data/tests.service.js";
import type { RecordStatus } from "../../database/entities/status.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import { systemContext } from "../../tenant/types/tenant-context.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { PlatformLogService } from "../platform-log.service.js";
import type { Actor, PlatformAction } from "../platform-log.service.js";
import { openMasterTenant } from "./master-tenant.js";

/** The short lists a test chooses from, by the name in the address. */
const LISTS = {
  departments: Department,
  "sample-types": SampleType,
  containers: Container,
} as const;
export type ListName = keyof typeof LISTS;
export const LIST_NAMES = Object.keys(LISTS) as ListName[];

/**
 * The master list, edited from the admin site.
 *
 * **Every rule is the laboratories' own.** This opens the master list and hands it
 * to the services their screens use, so what is refused there is refused here and
 * a new laboratory can never be given something it could not have made itself.
 * What this adds is the operators' log.
 */
@Injectable()
export class MasterDataService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly log: PlatformLogService,
    private readonly repositories: TenantRepositoryFactory,
    private readonly catalogue: CatalogueService,
    private readonly tests: TestsService,
    private readonly parameters: TestParametersService,
    private readonly ranges: ReferenceRangesService,
    private readonly imports: TestImportService,
  ) {}

  // ------------------------------------------------------------------- tests

  async listTests(query: TestQueryDto) {
    return this.tests.list(await this.master(), query);
  }

  async readTest(id: string) {
    return this.tests.detail(await this.master(), id);
  }

  async addTest(actor: Actor, dto: CreateTestDto): Promise<Test> {
    const made = await this.tests.create(await this.master(), dto);
    await this.note(actor, "master.added", made.name, "Test");
    return made;
  }

  async changeTest(actor: Actor, id: string, dto: UpdateTestDto): Promise<Test> {
    const master = await this.master();
    const before = await this.catalogue.findOne(Test, master, id);
    await this.tests.update(master, id, dto);
    // Read again: what was sent is not always how it is stored ("250", "250.00").
    const after = await this.catalogue.findOne(Test, master, id);
    const changes = changesIn(before, after, Object.keys(dto));
    if (changes !== "") await this.note(actor, "master.changed", after.name, changes);
    return after;
  }

  async setTestStatus(actor: Actor, id: string, status: RecordStatus): Promise<Test> {
    const test = await this.catalogue.setStatus(Test, await this.master(), id, status);
    await this.note(actor, movedTo(status), test.name, "Test");
    return test;
  }

  async importTests(actor: Actor, dto: ImportTestsDto) {
    const report = await this.imports.importTests(await this.master(), dto);
    if (report.applied) {
      await this.note(actor, "master.imported", "Tests", `${String(report.counts.tests)} tests`);
    }
    return report;
  }

  // -------------------------------------------------------------- parameters

  async addParameter(actor: Actor, testId: string, dto: CreateTestParameterDto) {
    const made = await this.parameters.create(await this.master(), testId, dto);
    await this.noteTest(actor, testId, `${made.name} added`);
    return made;
  }

  async changeParameter(
    actor: Actor,
    testId: string,
    parameterId: string,
    dto: UpdateTestParameterDto,
  ) {
    const master = await this.master();
    const before = await this.tests.assertParameterOwned(master, parameterId);
    const after = await this.parameters.update(master, testId, parameterId, dto);
    const changes = changesIn(before, after, Object.keys(dto));
    if (changes !== "") await this.noteTest(actor, testId, `${before.name}: ${changes}`);
    return after;
  }

  async removeParameter(actor: Actor, testId: string, parameterId: string): Promise<void> {
    const removed = await this.parameters.remove(await this.master(), parameterId);
    await this.noteTest(actor, testId, `${removed.name} removed`);
  }

  async addOption(
    actor: Actor,
    testId: string,
    parameterId: string,
    dto: CreateParameterOptionDto,
  ) {
    const made = await this.parameters.addOption(await this.master(), parameterId, dto);
    await this.noteParameter(actor, testId, parameterId, `choice ${made.value} added`);
    return made;
  }

  async removeOption(
    actor: Actor,
    testId: string,
    parameterId: string,
    optionId: string,
  ): Promise<void> {
    const removed = await this.parameters.removeOption(await this.master(), optionId);
    await this.noteParameter(actor, testId, parameterId, `choice ${removed.value} removed`);
  }

  async setRange(actor: Actor, testId: string, parameterId: string, dto: CreateReferenceRangeDto) {
    const range = await this.parameters.setRange(await this.master(), parameterId, dto);
    await this.noteParameter(
      actor,
      testId,
      parameterId,
      `normal range set to ${range.lowValue ?? "any"} to ${range.highValue ?? "any"}`,
    );
    return range;
  }

  async removeRange(
    actor: Actor,
    testId: string,
    parameterId: string,
    rangeId: string,
  ): Promise<void> {
    await this.ranges.retire(await this.master(), rangeId);
    await this.noteParameter(actor, testId, parameterId, "a normal range removed");
  }

  // ------------------------------------------------------------- short lists

  /** All three whole: a form shows them together, and each is a few dozen rows. */
  async lists(): Promise<Record<ListName, ListItem[]>> {
    const master = await this.master();
    const rows = await Promise.all(
      LIST_NAMES.map(async (name) => [
        name,
        await this.repositories.for(LISTS[name], master).find({
          select: { id: true, name: true, code: true, status: true },
          order: { name: "ASC" },
        }),
      ]),
    );
    return Object.fromEntries(rows) as Record<ListName, ListItem[]>;
  }

  async addItem(actor: Actor, list: ListName, dto: CreateCatalogueItemDto) {
    const made = await this.catalogue.create(LISTS[list], await this.master(), { ...dto });
    await this.note(actor, "master.added", made.name, WORDS[list]);
    return made;
  }

  async changeItem(actor: Actor, list: ListName, id: string, dto: UpdateCatalogueItemDto) {
    const master = await this.master();
    const before = await this.catalogue.findOne(LISTS[list], master, id);
    const after = await this.catalogue.update(LISTS[list], master, id, { ...dto });
    const changes = changesIn(before, after, Object.keys(dto));
    if (changes !== "") await this.note(actor, "master.changed", after.name, changes);
    return after;
  }

  async setItemStatus(actor: Actor, list: ListName, id: string, status: RecordStatus) {
    const item = await this.catalogue.setStatus(LISTS[list], await this.master(), id, status);
    await this.note(actor, movedTo(status), item.name, WORDS[list]);
    return item;
  }

  // ----------------------------------------------------------------- helpers

  /** No user and no permissions: the operator guard has already decided. */
  private async master(): Promise<TenantContext> {
    return systemContext(await openMasterTenant(this.dataSource.manager));
  }

  /**
   * After the change and not in its transaction, which belongs to the service that
   * made it. The laboratories' own log is written the same way (`AuditInterceptor`).
   */
  private note(
    actor: Actor,
    action: PlatformAction,
    subject: string,
    detail: string,
  ): Promise<void> {
    return this.log.record(this.dataSource.manager, actor, action, {
      subject,
      detail: detail.slice(0, 500),
    });
  }

  private async noteTest(actor: Actor, testId: string, detail: string): Promise<void> {
    const test = await this.catalogue.findOne(Test, await this.master(), testId);
    await this.note(actor, "master.changed", test.name, detail);
  }

  private async noteParameter(
    actor: Actor,
    testId: string,
    parameterId: string,
    detail: string,
  ): Promise<void> {
    const { name } = await this.tests.assertParameterOwned(await this.master(), parameterId);
    await this.noteTest(actor, testId, `${name}: ${detail}`);
  }
}

export interface ListItem {
  id: string;
  name: string;
  code: string;
  status: RecordStatus;
}

const WORDS: Record<ListName, string> = {
  departments: "Department",
  "sample-types": "Specimen type",
  containers: "Container",
};

const movedTo = (status: RecordStatus): PlatformAction =>
  status === "ACTIVE" ? "master.reinstated" : "master.retired";

/** Fields whose own name is not what a person calls them. */
const FIELDS: Readonly<Record<string, string>> = {
  departmentId: "department",
  sampleTypeId: "specimen type",
  containerId: "container",
  requiresSpecimen: "whether a specimen is needed",
  turnaroundTime: "report time",
  resultType: "result type",
  dataType: "what is typed in",
  displayOrder: "position",
  isCalculated: "whether it is calculated",
};

type Value = string | number | boolean | null | undefined;

/**
 * "price 250.00 to 300.00, department". An id means nothing to whoever reads it, and
 * a description is long, so those are only named.
 */
function changesIn(before: object, after: object, sent: readonly string[]): string {
  const was = before as Record<string, Value>;
  const is = after as Record<string, Value>;
  return sent
    .filter((field) => (was[field] ?? null) !== (is[field] ?? null))
    .map((field) => {
      const words = FIELDS[field] ?? field;
      const short = (value: Value) =>
        value === null || value === undefined || value === "" ? "none" : String(value);
      const [from, to] = [short(was[field]), short(is[field])];
      return field.endsWith("Id") || from.length > 60 || to.length > 60
        ? words
        : `${words} ${from} to ${to}`;
    })
    .join(", ");
}
