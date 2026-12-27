import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";
import { Transform, Type } from "class-transformer";

import { RESULT_TYPES } from "../../database/entities/status.js";
import type { ResultType } from "../../database/entities/status.js";
import {
  CatalogueQueryDto,
  CODE_MESSAGE,
  CODE_PATTERN,
  bool,
  trim,
  upper,
} from "./catalogue.dto.js";

/** The list of tests, narrowed by what a test is or by what it is missing. */
export class TestQueryDto extends CatalogueQueryDto {
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @IsOptional()
  @IsUUID()
  sampleTypeId?: string;

  @IsOptional()
  @IsIn(RESULT_TYPES)
  resultType?: ResultType;

  /** Only the tests that cannot go on a bill as they are (`needsAttention`). */
  @IsOptional()
  @IsBoolean()
  @Transform(bool)
  attention?: boolean;
}

export class CreateTestDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @Transform(trim)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @Matches(CODE_PATTERN, { message: CODE_MESSAGE })
  @Transform(upper)
  code!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Transform(trim)
  description?: string;

  @IsOptional()
  @IsUUID()
  departmentId?: string;

  /**
   * Whether this test needs a specimen. Defaults to `true` in the database.
   *
   * Sent explicitly as `false` for a test that genuinely needs no tube. Left
   * off, a new test requires one — and is then refused at order placement
   * until `sampleTypeId` names which, rather than quietly planning nothing
   * (see the `requires_specimen` migration).
   */
  @IsOptional()
  @IsBoolean()
  @Transform(bool)
  requiresSpecimen?: boolean;

  @IsOptional()
  @IsUUID()
  sampleTypeId?: string;

  @IsOptional()
  @IsUUID()
  containerId?: string;

  /**
   * Money as a decimal string, never a JavaScript number.
   *
   * The column is NUMERIC (docs/DATABASE.md §2); parsing through a double on
   * the way in would round before the database ever sees the value.
   */
  @IsOptional()
  @IsNumberString({ no_symbols: false }, { message: "price must be a decimal amount" })
  price?: string;

  /** Expected turnaround in minutes. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  turnaroundTime?: number;

  /**
   * Which of the three result shapes this test produces. Defaults to
   * `QUANTITATIVE`, which is what every test configured before Phase 11 is.
   */
  @IsOptional()
  @IsIn(RESULT_TYPES)
  resultType?: ResultType;

  /** The method line a report carries — "CLIA", "Enzymatic, Trinder". */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(trim)
  method?: string;

  @IsOptional()
  @IsIn(["ACTIVE", "INACTIVE"])
  status?: "ACTIVE" | "INACTIVE";
}

export class UpdateTestDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @Matches(CODE_PATTERN, { message: CODE_MESSAGE })
  @Transform(upper)
  code?: string;

  @IsOptional() @IsString() @MaxLength(2000) @Transform(trim) description?: string | null;

  /**
   * The three tenant-owned references, each nullable on the wire.
   *
   * `null` is how a caller **clears** one, and the drawer relies on it:
   * omitting a field has to mean "leave it alone", so there would otherwise
   * be no way to unset a department or a specimen type once set.
   * `@IsOptional()` skips validation for `null` as well as `undefined`,
   * which is what makes the pair expressible — and the type says so rather
   * than claiming a `string` the request may not have sent.
   */
  @IsOptional() @IsUUID() departmentId?: string | null;
  @IsOptional() @IsBoolean() @Transform(bool) requiresSpecimen?: boolean;
  @IsOptional() @IsUUID() sampleTypeId?: string | null;
  @IsOptional() @IsUUID() containerId?: string | null;
  @IsOptional() @IsNumberString({}, { message: "price must be a decimal amount" }) price?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) turnaroundTime?: number | null;
  @IsOptional() @IsIn(RESULT_TYPES) resultType?: ResultType;
  @IsOptional() @IsString() @MaxLength(200) @Transform(trim) method?: string | null;
  @IsOptional() @IsIn(["ACTIVE", "INACTIVE"]) status?: "ACTIVE" | "INACTIVE";
}

export class CreateTestParameterDto {
  @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @Matches(CODE_PATTERN, { message: CODE_MESSAGE })
  @Transform(upper)
  code!: string;

  @IsOptional()
  @IsIn(["NUMERIC", "TEXT", "OPTION", "BOOLEAN"])
  dataType?: "NUMERIC" | "TEXT" | "OPTION" | "BOOLEAN";

  @IsOptional() @IsString() @MaxLength(50) @Transform(trim) unit?: string;
  @IsOptional() @IsInt() @Min(0) displayOrder?: number;

  /**
   * A derived parameter — the A:G ratio, LDL by Friedewald, eGFR.
   *
   * The formula is validated against the test's own parameters before it is
   * stored, and evaluated only by PostgreSQL over NUMERIC
   * (`FormulaService`). The two fields have to agree: a CHECK constraint
   * refuses a calculated parameter with no formula, or a formula on one
   * that is not calculated.
   */
  @IsOptional() @IsBoolean() isCalculated?: boolean;

  @IsOptional() @IsString() @MaxLength(1000) @Transform(trim) formula?: string;
}

export class UpdateTestParameterDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name?: string;
  @IsOptional()
  @IsIn(["NUMERIC", "TEXT", "OPTION", "BOOLEAN"])
  dataType?: "NUMERIC" | "TEXT" | "OPTION" | "BOOLEAN";
  @IsOptional() @IsString() @MaxLength(50) @Transform(trim) unit?: string;
  @IsOptional() @IsInt() @Min(0) displayOrder?: number;
  @IsOptional() @IsBoolean() isCalculated?: boolean;
  @IsOptional() @IsString() @MaxLength(1000) @Transform(trim) formula?: string;
}

export class CreateParameterOptionDto {
  @IsString() @MinLength(1) @MaxLength(100) @Transform(trim) value!: string;
  @IsOptional() @IsString() @MaxLength(200) @Transform(trim) label?: string;
  @IsOptional() @IsInt() @Min(0) displayOrder?: number;
}
