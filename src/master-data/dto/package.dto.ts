import {
  ArrayUnique,
  IsArray,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  IsIn,
} from "class-validator";
import { Transform } from "class-transformer";

import { CODE_MESSAGE, CODE_PATTERN, trim, upper } from "./catalogue.dto.js";

export class CreatePackageDto {
  @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @Matches(CODE_PATTERN, { message: CODE_MESSAGE })
  @Transform(upper)
  code!: string;

  @IsOptional() @IsString() @MaxLength(2000) @Transform(trim) description?: string;
  @IsOptional() @IsNumberString({}, { message: "price must be a decimal amount" }) price?: string;
  @IsOptional() @IsIn(["ACTIVE", "INACTIVE"]) status?: "ACTIVE" | "INACTIVE";

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID("4", { each: true })
  testIds?: string[];
}

export class UpdatePackageDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @Matches(CODE_PATTERN, { message: CODE_MESSAGE })
  @Transform(upper)
  code?: string;

  @IsOptional() @IsString() @MaxLength(2000) @Transform(trim) description?: string;
  @IsOptional() @IsNumberString({}, { message: "price must be a decimal amount" }) price?: string;
  @IsOptional() @IsIn(["ACTIVE", "INACTIVE"]) status?: "ACTIVE" | "INACTIVE";
}

export class SetPackageTestsDto {
  @IsArray()
  @ArrayUnique()
  @IsUUID("4", { each: true })
  testIds!: string[];
}
