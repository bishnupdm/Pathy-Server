import { Transform } from "class-transformer";
import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

/**
 * What a person may change about their own account (docs/API.md §10).
 *
 * Three fields, and the absent ones are the point. **Their role is not
 * here** — access is granted by an administrator and `RolesService` is the
 * only thing that writes it — and neither is their status, their branches or
 * their password: the first three are somebody else's to decide, and a
 * password has its own route, which asks for the current one (§9.1).
 *
 * Every field is optional and only what the request names is written, the
 * rule `MembersService.update` and `BrandingService.update` both follow.
 */
export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @MinLength(1, { message: "name must not be empty" })
  @MaxLength(200)
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value))
  name?: string;

  /**
   * The sign-in address.
   *
   * Normalised exactly as `LoginDto` normalises it, so the address somebody
   * sets here is the address they can then sign in with — a trailing space or
   * a capital letter stored in the column would make the two disagree.
   */
  @IsOptional()
  @IsEmail({}, { message: "email must be a valid email address" })
  @MaxLength(255)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  )
  email?: string;

  /**
   * Cleared with an empty string, which stores `null`.
   *
   * `MembersService.update` already treats `""` as "remove it"; this keeps
   * the two writers of the same column agreeing about what blank means.
   */
  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value))
  phone?: string;
}
