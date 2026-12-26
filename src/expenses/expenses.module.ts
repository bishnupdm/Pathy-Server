import { Module } from "@nestjs/common";

import { ExpensesController } from "./expenses.controller.js";
import { ExpensesService } from "./expenses.service.js";

/** What the laboratory spends (docs/UI_IMPLEMENTATION_PLAN.md §AZ). */
@Module({ controllers: [ExpensesController], providers: [ExpensesService] })
export class ExpensesModule {}
