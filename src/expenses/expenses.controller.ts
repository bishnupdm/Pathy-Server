import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from "@nestjs/common";

import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import {
  CreateExpenseDto,
  ExpenseQueryDto,
  UpdateExpenseDto,
  VoidExpenseDto,
} from "./dto/expense.dto.js";
import { ExpensesService } from "./expenses.service.js";

/** Expenses (docs/API.md §23.1). There is no `DELETE`: one is voided. */
@Controller({ path: "expenses", version: "1" })
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @RequirePermissions("expense:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: ExpenseQueryDto) {
    const { rows, meta } = await this.expenses.list(tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("expense:read")
  @Get("summary")
  summary(@CurrentTenant() tenant: TenantContext, @Query() query: ExpenseQueryDto) {
    return this.expenses.summary(tenant, query);
  }

  @RequirePermissions("expense:manage")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateExpenseDto) {
    return this.expenses.create(tenant, dto);
  }

  @RequirePermissions("expense:manage")
  @Put(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateExpenseDto,
  ) {
    return this.expenses.update(tenant, id, dto);
  }

  @RequirePermissions("expense:manage")
  @Post(":id/void")
  @HttpCode(HttpStatus.OK)
  void(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: VoidExpenseDto,
  ) {
    return this.expenses.void(tenant, id, dto.reason);
  }
}
