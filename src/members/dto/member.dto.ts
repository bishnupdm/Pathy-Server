import {
  ArrayUnique,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from "class-validator";
import { Transform } from "class-transformer";

import { ACCOUNT_STATUSES } from "../../database/entities/status.js";
import type { AccountStatus } from "../../database/entities/status.js";
import { PaginationQueryDto } from "../../common/http/pagination.dto.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

/**
 * Addresses are stored and matched in lower case.
 *
 * `uq_users_email` is case-sensitive, so without this "Alice@lab.test" and
 * "alice@lab.test" would be two accounts for one person — and the second
 * would be invited successfully, which is worse than a refusal.
 */
const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim().toLowerCase() : value;

/**
 * List parameters for the member list.
 *
 * `status` filters the **membership**, which is what governs access to this
 * laboratory. A retired member is hidden unless asked for, the same way
 * retired configuration is.
 */
export class MemberQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn([...ACCOUNT_STATUSES, "ALL"])
  status?: AccountStatus | "ALL";

  /** Only members granted access to this branch. */
  @IsOptional()
  @IsUUID("4")
  branchId?: string;
}

export class InviteMemberDto {
  @IsEmail()
  @MaxLength(255)
  @Transform(normalizeEmail)
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @Transform(trim)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Transform(trim)
  phone?: string;

  /**
   * The password this person signs in with, chosen by whoever adds them.
   *
   * Optional, and the two answers differ. **Given**, it becomes the new
   * account's credential and the response mints nothing: there is no secret
   * to reveal, because the administrator typed it and already holds it.
   * **Omitted**, a one-time password is generated and returned exactly once
   * — what every invitation did before the add-member form carried these
   * fields, and what `reset-password` still does.
   *
   * **Ignored for an address that already has a platform account.** That
   * person's credential is one login across every laboratory they work for
   * (docs/MULTI_TENANCY.md §13), and overwriting it here would reset their
   * access elsewhere — the same rule that makes `temporaryPassword` null in
   * that case.
   *
   * This is the screen that *sets* a password, so the length policy lives
   * here rather than on `LoginDto`, which deliberately bounds and does not
   * shape: refusing a sign-in for a password that fails today's policy would
   * lock out accounts whose passwords were valid when they were made. The
   * upper bound matters for the same reason it does there — scrypt does not
   * truncate, so an unbounded field would hand megabytes to the hasher.
   *
   * Not trimmed. Every other string here is, because a stray space in a name
   * is a typo; in a password it is a character the person typed, and
   * removing it stores a credential they cannot sign in with.
   */
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(256)
  password?: string;

  /**
   * What this person may do, as permission codes.
   *
   * **There is no role to assign** — access is configured per member
   * (migration `PerMemberPermissions`), so an invitation carries the codes
   * an administrator ticked. May be empty, and often is: somebody can be
   * added today and configured when they start. An empty list means "can
   * sign in, can do nothing yet", never "everything".
   *
   * Validated as strings here and against the catalogue in the service,
   * which is the closed set that can actually answer "is this a code".
   */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  permissions?: string[];

  /**
   * Branches to grant. Also legitimately empty: branch access is a separate
   * grant from membership, and an empty list means "no branch yet", never
   * "all of them" (docs/MULTI_TENANCY.md §11).
   */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID("4", { each: true })
  branchIds?: string[];
}

/**
 * What an administrator may change about a member's person.
 *
 * Name and phone only. The email address is the login identity and is shared
 * across every laboratory the person belongs to, so changing it here would
 * reach outside this tenant — see the note on `MembersService.update`.
 */
export class UpdateMemberDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @Transform(trim)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Transform(trim)
  phone?: string;
}

export class SetMemberStatusDto {
  @IsIn(ACCOUNT_STATUSES)
  status!: AccountStatus;
}

/**
 * The whole of what one member may do.
 *
 * A replacement rather than deltas, like `SetMemberBranchesDto` beside it:
 * two administrators editing one member concurrently end with one of their
 * intended sets rather than a merge of both. An empty array is legitimate
 * and means no permissions.
 */
export class SetMemberPermissionsDto {
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  permissions!: string[];
}

export class SetMemberBranchesDto {
  @IsArray()
  @ArrayUnique()
  @IsUUID("4", { each: true })
  branchIds!: string[];
}
