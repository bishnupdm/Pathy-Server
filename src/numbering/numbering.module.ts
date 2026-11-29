import { Module } from "@nestjs/common";

import { NumberingService } from "./numbering.service.js";

/**
 * Server-assigned business identifiers (docs/DATABASE.md §37).
 *
 * Shared rather than owned by one feature: patients, visits and — from
 * Phase 8 — orders all need a counter, and a second implementation of
 * "hand out the next number" is a second chance to get concurrency wrong.
 */
@Module({
  providers: [NumberingService],
  exports: [NumberingService],
})
export class NumberingModule {}
