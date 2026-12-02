import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";
import { Transform, Type } from "class-transformer";

import { GRAM_STAINS, TEST_TEMPLATE_KINDS } from "../../database/entities/status.js";
import type { GramStain, TestTemplateKind } from "../../database/entities/status.js";
import { CODE_MESSAGE, CODE_PATTERN, trim, upper } from "./catalogue.dto.js";

/**
 * Payloads for the master data Phase 11.1 adds (docs/PHASES.md Phase 11.1).
 *
 * The organism and antibiotic masters are ordinary catalogue resources —
 * name, code, description, status — plus the one field each that a
 * susceptibility report needs, so they restate the shared fields rather
 * than extending `CreateCatalogueItemDto`. Extending it would make adding a
 * field to departments silently add it here too.
 */

export class CreateOrganismDto {
  @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @Matches(CODE_PATTERN, { message: CODE_MESSAGE })
  @Transform(upper)
  code!: string;

  /** `NOT_APPLICABLE` for yeasts, moulds and parasites. */
  @IsOptional() @IsIn(GRAM_STAINS) gramStain?: GramStain;

  @IsOptional() @IsString() @MaxLength(2000) @Transform(trim) description?: string;
  @IsOptional() @IsIn(["ACTIVE", "INACTIVE"]) status?: "ACTIVE" | "INACTIVE";
}

export class UpdateOrganismDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @Matches(CODE_PATTERN, { message: CODE_MESSAGE })
  @Transform(upper)
  code?: string;

  @IsOptional() @IsIn(GRAM_STAINS) gramStain?: GramStain;
  @IsOptional() @IsString() @MaxLength(2000) @Transform(trim) description?: string;
  @IsOptional() @IsIn(["ACTIVE", "INACTIVE"]) status?: "ACTIVE" | "INACTIVE";
}

export class CreateAntibioticDto {
  @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @Matches(CODE_PATTERN, { message: CODE_MESSAGE })
  @Transform(upper)
  code!: string;

  /**
   * Free text, not a value set: the list of antibiotic classes is
   * open-ended, and a laboratory reporting one this software had not
   * anticipated must not be refused by a CHECK constraint.
   */
  @IsOptional() @IsString() @MaxLength(100) @Transform(trim) antibioticClass?: string;

  @IsOptional() @IsString() @MaxLength(2000) @Transform(trim) description?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) displayOrder?: number;
  @IsOptional() @IsIn(["ACTIVE", "INACTIVE"]) status?: "ACTIVE" | "INACTIVE";
}

export class UpdateAntibioticDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @Matches(CODE_PATTERN, { message: CODE_MESSAGE })
  @Transform(upper)
  code?: string;

  @IsOptional() @IsString() @MaxLength(100) @Transform(trim) antibioticClass?: string;
  @IsOptional() @IsString() @MaxLength(2000) @Transform(trim) description?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) displayOrder?: number;
  @IsOptional() @IsIn(["ACTIVE", "INACTIVE"]) status?: "ACTIVE" | "INACTIVE";
}

/**
 * A block of report prose, held against a test.
 *
 * `body` is plain text with explicit paragraph breaks — never rich-text
 * markup. A released report has to render identically years later, and an
 * editor's markup is not a stable format to promise that against
 * (docs/PHASES.md Phase 11.4).
 */
export class CreateTestTemplateDto {
  @IsOptional() @IsIn(TEST_TEMPLATE_KINDS) kind?: TestTemplateKind;

  @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) title!: string;
  @IsString() @MinLength(1) @MaxLength(10000) @Transform(trim) body!: string;
  @IsOptional() @IsInt() @Min(0) displayOrder?: number;
}

export class UpdateTestTemplateDto {
  @IsOptional() @IsIn(TEST_TEMPLATE_KINDS) kind?: TestTemplateKind;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) title?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(10000) @Transform(trim) body?: string;
  @IsOptional() @IsInt() @Min(0) displayOrder?: number;
}

/**
 * A histopathology or cytology starting point, keyed on the specimen type.
 *
 * The four prose fields are the four sections a narrative result carries
 * (docs/PHASES.md Phase 11.4), so a template drops into a result with no
 * mapping step. All four are optional — a template that fills only the
 * gross description is a perfectly good template.
 */
export class CreateNarrativeTemplateDto {
  @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @Matches(CODE_PATTERN, { message: CODE_MESSAGE })
  @Transform(upper)
  code!: string;

  /** Absent means the template suits any specimen. */
  @IsOptional() @IsUUID() sampleTypeId?: string;

  @IsOptional() @IsString() @MaxLength(10000) @Transform(trim) grossDescription?: string;
  @IsOptional() @IsString() @MaxLength(10000) @Transform(trim) microscopy?: string;
  @IsOptional() @IsString() @MaxLength(10000) @Transform(trim) impression?: string;
  @IsOptional() @IsString() @MaxLength(10000) @Transform(trim) note?: string;
  @IsOptional() @IsString() @MaxLength(2000) @Transform(trim) description?: string;
  @IsOptional() @IsIn(["ACTIVE", "INACTIVE"]) status?: "ACTIVE" | "INACTIVE";
}

export class UpdateNarrativeTemplateDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @Matches(CODE_PATTERN, { message: CODE_MESSAGE })
  @Transform(upper)
  code?: string;

  @IsOptional() @IsUUID() sampleTypeId?: string;
  @IsOptional() @IsString() @MaxLength(10000) @Transform(trim) grossDescription?: string;
  @IsOptional() @IsString() @MaxLength(10000) @Transform(trim) microscopy?: string;
  @IsOptional() @IsString() @MaxLength(10000) @Transform(trim) impression?: string;
  @IsOptional() @IsString() @MaxLength(10000) @Transform(trim) note?: string;
  @IsOptional() @IsString() @MaxLength(2000) @Transform(trim) description?: string;
  @IsOptional() @IsIn(["ACTIVE", "INACTIVE"]) status?: "ACTIVE" | "INACTIVE";
}
