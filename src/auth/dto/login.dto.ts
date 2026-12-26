import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { Transform } from "class-transformer";

export class LoginDto {
  @IsEmail({}, { message: "email must be a valid email address" })
  @MaxLength(255)
  // Normalised before validation so "  Ada@Lab.test " matches the stored
  // address. Non-string input is left alone for @IsEmail to reject.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  )
  email!: string;

  /**
   * Bounded, not shaped. Complexity rules belong to the screen that sets a
   * password, not to the one that checks it — rejecting a login for a
   * password that fails today's policy would lock out accounts whose
   * passwords were valid when created.
   *
   * The upper bound matters: scrypt has no 72-byte truncation, so an
   * unbounded field would let a caller submit megabytes to be hashed.
   */
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  password!: string;

  /** From an authenticator app, or a recovery code. Asked for when needed. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  code?: string;
}
