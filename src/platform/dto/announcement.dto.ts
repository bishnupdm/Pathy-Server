import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";

import { AGREEMENT_KINDS } from "../agreements.service.js";
import type { AgreementKind } from "../agreements.service.js";
import { ANNOUNCEMENT_KINDS } from "../announcements.service.js";
import type { AnnouncementKind } from "../announcements.service.js";
import { given, holds, Lines, Trimmed } from "./rules.js";

const Somewhere = holds(
  "Choose on screen, by email, or both.",
  (value, args) => Boolean(value) || (args?.object as AnnouncementDto).byEmail,
);
const AfterItStarts = holds("It has to come off after it goes on.", (value, args) => {
  const { from } = args?.object as AnnouncementDto;
  return new Date(String(value)) > (from === null ? new Date() : new Date(from));
});

export class AnnouncementDto {
  @IsIn(ANNOUNCEMENT_KINDS) kind!: AnnouncementKind;
  @Trimmed()
  @IsString()
  @IsNotEmpty({ message: "Give it a title." })
  @MaxLength(120)
  title!: string;
  @Lines()
  @IsString()
  @IsNotEmpty({ message: "Write the message." })
  @MaxLength(2_000)
  message!: string;
  /** Null is every laboratory. */
  @ValidateIf(given) @IsUUID() tenantId!: string | null;
  @IsBoolean() @Somewhere() onScreen!: boolean;
  @IsBoolean() byEmail!: boolean;
  /** Null is now. */
  @ValidateIf(given) @IsISO8601({ strict: true }) from!: string | null;
  @ValidateIf((dto: AnnouncementDto) => dto.onScreen || dto.until !== null)
  @IsISO8601({ strict: true }, { message: "Say when it comes off the screen." })
  @AfterItStarts()
  until!: string | null;
}

export class AgreementDto {
  @IsIn(AGREEMENT_KINDS) kind!: AgreementKind;
  @Trimmed() @IsString() @MaxLength(500) summary!: string;
  /** The drafts in `docs/legal` leave [blanks] for a lawyer to fill. */
  @Lines()
  @IsString()
  @IsNotEmpty({ message: "Paste the text." })
  @MaxLength(200_000)
  @Matches(/^[^[\]]*$/, { message: "There are still [blanks] to fill in." })
  body!: string;
}

export class AcceptDto {
  @IsArray() @ArrayMaxSize(10) @IsUUID(undefined, { each: true }) documentIds!: string[];
}

export class AgreementVersionDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000) version?: number;
}
