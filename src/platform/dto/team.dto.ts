import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from "class-validator";

import { OPERATOR_PERMISSIONS, OPERATOR_ROLES } from "../operator-access.js";
import type { OperatorPermission, OperatorRole } from "../operator-access.js";
import { Address } from "./platform.dto.js";
import { Trimmed } from "./rules.js";

const Code = () =>
  Matches(/^\s*\d{3}\s?\d{3}\s*$/, { message: "Enter the 6-digit code from your app." });
const NewPassword = () =>
  MinLength(12, { message: "The password must be at least 12 characters." });

export class OperatorNameDto {
  @Trimmed()
  @IsString()
  @IsNotEmpty({ message: "Enter a name." })
  @MaxLength(200)
  name!: string;
}

/** The caller's own code. Left out with single sign-on, which has none. */
export class ConfirmedDto {
  @IsOptional() @Code() code?: string;
}

export class OperatorAccessDto extends OperatorNameDto {
  @IsIn(OPERATOR_ROLES) role!: OperatorRole;

  /** Not read for an owner, who has everything. */
  @IsArray()
  @ArrayMaxSize(OPERATOR_PERMISSIONS.length)
  @IsIn(OPERATOR_PERMISSIONS, { each: true })
  permissions!: OperatorPermission[];

  @IsOptional() @Code() code?: string;
}

export class NewOperatorDto extends OperatorAccessDto {
  @Address()
  @IsEmail({}, { message: "Enter a valid email address." })
  @MaxLength(255)
  email!: string;
}

export class SetupTokenDto {
  @IsString() @MinLength(20) @MaxLength(100) token!: string;
}

export class SetupDto extends SetupTokenDto {
  @IsString() @NewPassword() @MaxLength(256) password!: string;
  @Code() code!: string;
}

export class OwnPasswordDto {
  @IsString() @MinLength(1, { message: "Enter your password." }) @MaxLength(256) current!: string;
  @IsString() @NewPassword() @MaxLength(256) password!: string;
}

export class OwnAuthenticatorDto {
  @IsString() @MinLength(1, { message: "Enter your password." }) @MaxLength(256) current!: string;
  /** What `start` answered, back again. */
  @IsString() @MaxLength(200) sealed!: string;
  @Code() code!: string;
}
