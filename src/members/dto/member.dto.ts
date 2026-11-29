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
   * Roles to grant in this laboratory. May be empty — a member with no role
   * can sign in and do nothing, which is a legitimate starting state for
   * somebody whose role has not been decided yet.
   */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID("4", { each: true })
  roleIds?: string[];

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

export class SetMemberBranchesDto {
  @IsArray()
  @ArrayUnique()
  @IsUUID("4", { each: true })
  branchIds!: string[];
}
