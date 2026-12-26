import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { SelectQueryBuilder } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import type { ExpenseCategory } from "../database/entities/status.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import type { CreateExpenseDto, ExpenseQueryDto, UpdateExpenseDto } from "./dto/expense.dto.js";
import { Expense } from "./entities/expense.entity.js";

export type ExpenseView = Omit<Expense, "tenant" | "branch" | "createdByUser"> & {
  branch: { id: string; name: string } | null;
  recordedBy: string | null;
};

export interface ExpenseSummary {
  count: number;
  total: string;
  categories: { category: ExpenseCategory; count: number; total: string }[];
}

/** What the laboratory spends (docs/API.md §23.1). */
@Injectable()
export class ExpensesService {
  constructor(private readonly repositories: TenantRepositoryFactory) {}

  async list(context: TenantContext, query: ExpenseQueryDto): Promise<Paginated<ExpenseView>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    if (context.authorizedBranchIds.length === 0) {
      return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
    }

    const builder = this.query(context, query);
    if (query.sort === "LARGEST") builder.orderBy("expense.amount", "DESC");
    const direction = query.sort === "OLDEST" ? "ASC" : "DESC";

    const [rows, total] = await builder
      .addOrderBy("expense.expenseDate", direction)
      .addOrderBy("expense.createdAt", direction)
      .addOrderBy("expense.id", direction)
      .offset(skip)
      .limit(take)
      .getManyAndCount();

    return { rows: rows.map(viewOf), meta: paginatedMeta(page, pageSize, total) };
  }

  /** The list's own filters, added up. A voided expense was not spent. */
  async summary(context: TenantContext, query: ExpenseQueryDto): Promise<ExpenseSummary> {
    const empty: ExpenseSummary = { count: 0, total: "0.00", categories: [] };
    if (context.authorizedBranchIds.length === 0) return empty;

    const recorded = () =>
      this.query(context, query)
        .andWhere("expense.status = 'RECORDED'")
        .select("count(*)", "count");
    const SUM = "round(coalesce(sum(expense.amount), 0), 2)";

    const [whole, categories] = await Promise.all([
      recorded().addSelect(SUM, "total").getRawOne<{ count: string; total: string }>(),
      recorded()
        .addSelect(SUM, "total")
        .addSelect("expense.category", "category")
        .groupBy("expense.category")
        .orderBy("total", "DESC")
        .getRawMany<{ count: string; total: string; category: ExpenseCategory }>(),
    ]);

    if (!whole) return empty;
    return {
      count: Number(whole.count),
      total: whole.total,
      categories: categories.map((row) => ({ ...row, count: Number(row.count) })),
    };
  }

  async create(context: TenantContext, dto: CreateExpenseDto): Promise<ExpenseView> {
    this.repositories.assertBranchAuthorized(context, dto.branchId);

    const row = await this.repositories.for(Expense, context).insert({
      ...dto,
      createdBy: context.userId,
    });
    return this.findOne(context, row.id);
  }

  async update(context: TenantContext, id: string, dto: UpdateExpenseDto): Promise<ExpenseView> {
    const { expectedVersion, ...changes } = dto;
    await this.findOne(context, id);

    const result = await this.repositories.for(Expense, context).update(
      { id, version: expectedVersion, status: "RECORDED" },
      {
        ...changes,
        // Left out means cleared: the request is the whole record.
        paidTo: changes.paidTo ?? null,
        reference: changes.reference ?? null,
        note: changes.note ?? null,
        updatedBy: context.userId,
        version: expectedVersion + 1,
      },
    );
    if (result.affected === 0) throw changedSince();
    return this.findOne(context, id);
  }

  async void(context: TenantContext, id: string, reason: string): Promise<ExpenseView> {
    const existing = await this.findOne(context, id);

    const result = await this.repositories.for(Expense, context).update(
      { id, version: existing.version, status: "RECORDED" },
      {
        status: "VOIDED",
        voidReason: reason,
        voidedAt: new Date(),
        voidedBy: context.userId,
        version: existing.version + 1,
      },
    );
    if (result.affected === 0) throw changedSince();
    return this.findOne(context, id);
  }

  /** One expense, or 404 — a branch the caller may not act in included. */
  private async findOne(context: TenantContext, id: string): Promise<ExpenseView> {
    const found =
      context.authorizedBranchIds.length === 0
        ? null
        : await this.query(context, {}).andWhere("expense.id = :id", { id }).getOne();
    if (!found) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
    }
    return viewOf(found);
  }

  private query(
    context: TenantContext,
    query: Partial<ExpenseQueryDto>,
  ): SelectQueryBuilder<Expense> {
    const builder = this.repositories
      .for(Expense, context)
      .createQueryBuilder("expense")
      .leftJoinAndSelect("expense.branch", "branch")
      .leftJoinAndSelect("expense.createdByUser", "author")
      .andWhere("expense.branchId IN (:...authorizedBranches)", {
        authorizedBranches: context.authorizedBranchIds,
      });

    if (query.branchId) {
      builder.andWhere("expense.branchId = :branchId", { branchId: query.branchId });
    }
    if (query.category) {
      builder.andWhere("expense.category = :category", { category: query.category });
    }
    if (query.method) builder.andWhere("expense.method = :method", { method: query.method });
    if (query.status && query.status !== "ALL") {
      builder.andWhere("expense.status = :status", { status: query.status });
    }
    if (query.from) builder.andWhere("expense.expenseDate >= :from", { from: query.from });
    if (query.to) builder.andWhere("expense.expenseDate <= :to", { to: query.to });
    if (query.search) {
      builder.andWhere(
        "(expense.paidTo ILIKE :search OR expense.reference ILIKE :search OR expense.note ILIKE :search)",
        { search: `%${query.search.trim().replace(/\s+/g, " ")}%` },
      );
    }
    return builder;
  }
}

/** The author's name and nothing else of their account. */
function viewOf(row: Expense): ExpenseView {
  const { branch, createdByUser, ...expense } = row;
  return {
    ...expense,
    branch: branch ? { id: branch.id, name: branch.name } : null,
    recordedBy: createdByUser?.name ?? null,
  };
}

const changedSince = () =>
  new ConflictException({
    code: ApiErrorCode.CONFLICT,
    message: "This expense was changed or voided since you opened it. Reload and try again.",
  });
