import { Transform } from "class-transformer";
import { IsEmail, IsString, Matches, MaxLength, MinLength } from "class-validator";

/** The same bounds `InviteMemberDto` sets, and like it never trimmed. */
const LENGTH_MESSAGE = "The new password must be at least 8 characters.";

export class ConfirmPasswordDto {
  @IsString() @MinLength(1) @MaxLength(256) password!: string;
}

export class ChangePasswordDto {
  @IsString() @MinLength(1) @MaxLength(256) currentPassword!: string;
  @IsString() @MinLength(8, { message: LENGTH_MESSAGE }) @MaxLength(256) newPassword!: string;
}

export class ForgotPasswordDto {
  @IsEmail({}, { message: "email must be a valid email address" })
  @MaxLength(255)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  )
  email!: string;
}

export class ResetPasswordDto {
  @IsString() @MinLength(20) @MaxLength(100) token!: string;
  @IsString() @MinLength(8, { message: LENGTH_MESSAGE }) @MaxLength(256) newPassword!: string;
}

export class TwoStepCodeDto {
  @Matches(/^\s*\d{3}\s?\d{3}\s*$/, { message: "Enter the 6-digit code from your app." })
  code!: string;
}
