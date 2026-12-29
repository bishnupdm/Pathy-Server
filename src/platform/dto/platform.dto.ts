import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { TENANT_STATUSES } from "../../database/entities/status.js";
import type { TenantStatus } from "../../database/entities/status.js";
import { STAGES } from "../billing/plan-view.service.js";
import type { Stage } from "../billing/plan-view.service.js";
import { OPERATOR_ROLES } from "../operators.service.js";
import type { OperatorRole } from "../operators.service.js";
import { Trimmed } from "./rules.js";

const Address = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  );

/** Asking for a laboratory: the public form and the admin site's are the same. */
export class NewLaboratoryDto {
  @Trimmed()
  @IsString()
  @IsNotEmpty({ message: "Enter the laboratory's name." })
  @MaxLength(180)
  labName!: string;

  @Trimmed()
  @IsString()
  @IsNotEmpty({ message: "Enter the owner's name." })
  @MaxLength(200)
  ownerName!: string;

  @Address()
  @IsEmail({}, { message: "Enter a valid email address." })
  @MaxLength(255)
  email!: string;

  @Trimmed()
  @Matches(/^\+?[\d\s()-]{7,30}$/, { message: "Enter a valid telephone number." })
  phone!: string;
}

export class SignupTokenDto {
  @IsString() @MinLength(20) @MaxLength(100) token!: string;
}

export class CompleteSignupDto extends SignupTokenDto {
  /** Not trimmed. Left out by somebody who already has an account. */
  @IsOptional()
  @IsString()
  @MinLength(8, { message: "The password must be at least 8 characters." })
  @MaxLength(256)
  password?: string;

  /** The agreements that were on the page (`AgreementsService.accept`). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID(undefined, { each: true })
  accepted: string[] = [];
}

export class OperatorLoginDto {
  @Address()
  @IsEmail({}, { message: "Enter a valid email address." })
  @MaxLength(255)
  email!: string;
  @IsString() @MinLength(1) @MaxLength(256) password!: string;
  @Matches(/^\s*\d{3}\s?\d{3}\s*$/, { message: "Enter the 6-digit code from your app." })
  code!: string;
}

export class OperatorRoleDto {
  @IsIn(OPERATOR_ROLES) role!: OperatorRole;
}

export class LaboratoryQueryDto extends PaginationQueryDto {
  @IsOptional() @IsIn(TENANT_STATUSES) status?: TenantStatus;
  @IsOptional() @IsIn(STAGES) stage?: Stage;
}

export const ERROR_STATES = ["open", "resolved"] as const;

export class ErrorQueryDto extends PaginationQueryDto {
  @IsOptional() @IsIn(ERROR_STATES) state?: (typeof ERROR_STATES)[number];
}

export class SuspendDto {
  @Trimmed()
  @IsString()
  @IsNotEmpty({ message: "Say why." })
  @MaxLength(300)
  reason!: string;
}

export class StarterTestsDto {
  /** Null: a new laboratory starts with no tests. */
  @ValidateIf((_, value) => value !== null)
  @IsUUID(undefined, { message: "Choose a laboratory." })
  tenantId!: string | null;
}

export class ReportsIncludedDto {
  @IsBoolean() included!: boolean;
}
