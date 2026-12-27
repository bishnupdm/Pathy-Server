import { IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf } from "class-validator";

import { given, Trimmed } from "./rules.js";

/** Typed out, so that nobody closes or erases one laboratory meaning another. */
export class LabIdDto {
  @IsString() @MinLength(1, { message: "Type the Lab ID." }) @MaxLength(20) labId!: string;
}

export class CloseDto extends LabIdDto {
  @IsOptional() @Trimmed() @IsString() @MaxLength(300) reason = "";
}

/** The password again: a screen left open must not be enough for either. */
export class OwnerCloseDto extends CloseDto {
  @IsString() @MinLength(1, { message: "Enter your password." }) @MaxLength(256) password!: string;
}

export class ExportDto {
  @IsString() @MinLength(1, { message: "Enter your password." }) @MaxLength(256) password!: string;
  /** Null is the records; "2026-12" is the files of that month. */
  @ValidateIf(given) @Matches(/^20\d{2}-(0[1-9]|1[0-2])$/) month!: string | null;
}
