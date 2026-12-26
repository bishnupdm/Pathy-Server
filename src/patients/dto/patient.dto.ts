import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { Transform, Type } from "class-transformer";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { AGE_UNITS, BLOOD_GROUPS, PATIENT_GENDERS } from "../../database/entities/status.js";
import type { AgeUnit } from "../../database/entities/status.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

/** Optional free text: an empty string means "not given", not "set to empty". */
const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

/**
 * The longest life this accepts as a stated age, per unit.
 *
 * Bounds rather than a single number of days, because the unit is what the
 * person actually said: a neonate is "four days old", never "0.01 years".
 */
export const MAX_AGE: Record<AgeUnit, number> = { DAY: 43800, MONTH: 1440, YEAR: 120 };

/**
 * An age the patient stated, for when nobody knows the birth date.
 *
 * The server turns this into `date_of_birth` and sets `dobIsEstimated`, so
 * there stays one column to compute an age from (see `Patient.dobIsEstimated`).
 * It is never stored as given.
 */
export class PatientAgeDto {
  @IsInt() @Min(0) @Max(MAX_AGE.DAY) value!: number;

  @IsIn(AGE_UNITS) unit!: AgeUnit;
}

class PatientFieldsDto {
  @IsOptional() @IsString() @MaxLength(100) @Transform(trimToNull) lastName?: string | null;

  /**
   * `YYYY-MM-DD`. A date, never a timestamp: a birth date has no time and no
   * timezone, and sending one as an instant shifts it across midnight for
   * anyone in another zone.
   */
  @IsOptional() @IsDateString({ strict: true }) dateOfBirth?: string | null;

  /**
   * An alternative to `dateOfBirth`, not a companion to it.
   *
   * Sending both is refused: they would disagree the moment they were
   * written from different sources, and there is no honest way to choose
   * between them afterwards.
   */
  @IsOptional() @ValidateNested() @Type(() => PatientAgeDto) age?: PatientAgeDto;

  @IsOptional() @IsString() @MaxLength(30) @Transform(trimToNull) phone?: string | null;
  @IsOptional() @IsEmail() @MaxLength(255) @Transform(trimToNull) email?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) @Transform(trimToNull) address?: string | null;
  @IsOptional() @IsIn(BLOOD_GROUPS) bloodGroup?: (typeof BLOOD_GROUPS)[number] | null;
}

export class CreatePatientDto extends PatientFieldsDto {
  /**
   * The client may supply the patient's UUID.
   *
   * This is what makes offline registration work: a record created on a
   * device has an identity from the moment it exists, and synchronising it
   * later must not mint a second one (docs/DATABASE.md §3, §37). Re-sending
   * the same id is therefore not a conflict — the server returns the patient
   * that id already names, which makes registration idempotent and a retried
   * request harmless.
   *
   * It is an *identifier*, not authority: the row it creates is stamped with
   * the tenant derived from the session, and an id already used by another
   * laboratory is simply not found in this one.
   */
  @IsOptional() @IsUUID("4") id?: string;

  @IsString() @MinLength(1) @MaxLength(100) @Transform(trim) firstName!: string;

  @IsIn(PATIENT_GENDERS) gender!: (typeof PATIENT_GENDERS)[number];

  /**
   * Register despite a likely duplicate.
   *
   * Duplicate detection refuses the registration and names what it matched;
   * this is how the receptionist says "I have looked, and this really is a
   * different person" — twins sharing a birth date, or a family sharing one
   * phone number (docs/PHASES.md §13, docs/PRD.md §18).
   */
  @IsOptional() @IsBoolean() allowDuplicate?: boolean;
}

export class UpdatePatientDto extends PatientFieldsDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) @Transform(trim) firstName?: string;

  @IsOptional() @IsIn(PATIENT_GENDERS) gender?: (typeof PATIENT_GENDERS)[number];

  /**
   * The version the client believes it is editing (docs/DATABASE.md §38).
   *
   * Optional, because an online form that just loaded the record is not
   * racing anyone. A synchronising client always sends it: holding version 4
   * while the server holds 5 means someone else has edited the patient, and
   * the server must report that rather than overwrite them.
   */
  @IsOptional() @IsInt() @Min(1) expectedVersion?: number;
}

/**
 * Patient search (docs/DESIGN.md §28).
 *
 * One `search` box covering code, name, phone and email, because that is how
 * a receptionist works: they have *something* the patient said, not a field
 * name. `dateOfBirth` is separate — it is an exact filter, not a substring,
 * and combining it with a name is what narrows a common name to one person.
 */
export class PatientQueryDto extends PaginationQueryDto {
  @IsOptional() @IsDateString({ strict: true }) dateOfBirth?: string;
}

/** Most recently registered, by name, or most recently seen. */
export const PATIENT_SORTS = ["NEWEST", "NAME", "LAST_VISIT"] as const;
export type PatientSort = (typeof PATIENT_SORTS)[number];

/** `OUTSTANDING`: owes something on a bill the caller can see. */
export const PATIENT_BALANCES = ["OUTSTANDING"] as const;

/** The patient list. History takes the narrower query above. */
export class PatientListQueryDto extends PatientQueryDto {
  /** Calendar dates, both ends included. */
  @IsOptional() @IsDateString({ strict: true }) registeredFrom?: string;
  @IsOptional() @IsDateString({ strict: true }) registeredTo?: string;

  @IsOptional() @IsIn(PATIENT_GENDERS) gender?: (typeof PATIENT_GENDERS)[number];

  /** Needs `billing:read`. */
  @IsOptional() @IsIn(PATIENT_BALANCES) balance?: (typeof PATIENT_BALANCES)[number];

  /** `LAST_VISIT` needs `visit:read`. */
  @IsOptional() @IsIn(PATIENT_SORTS) sort?: PatientSort;
}
