import { applyDecorators } from "@nestjs/common";
import { Transform, Type } from "class-transformer";
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

import { RECORD_STATUSES } from "../../database/entities/status.js";
import type { RecordStatus } from "../../database/entities/status.js";
import {
  ALIGNMENTS,
  BAND_HEIGHT_MM,
  CHROME_MODES,
  DESIGN_HEADER_MODES,
  DOCUMENT_THEMES,
  DOCUMENT_TYPES,
  HEADER_LAYOUTS,
  IMAGE_FITS,
  LETTERHEAD_SPACE_MM,
  MARGIN_MM,
  PAGE_SIZES,
  TEXT_SIZE_PX,
} from "../document-types.js";
import type {
  Alignment,
  ChromeMode,
  DesignHeaderMode,
  DocumentTheme,
  DocumentType,
  HeaderLayout,
  ImageFit,
  PageSize,
} from "../document-types.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

/**
 * A millimetre measurement, bounded exactly the way the CHECK constraints
 * are.
 *
 * Composed rather than repeated: eight controls carry the same five
 * decorators, and five lines copied eight times is five chances for one
 * copy to drift from the constraint it mirrors.
 */
const BandHeight = () =>
  applyDecorators(
    IsOptional(),
    Type(() => Number),
    IsNumber({ maxDecimalPlaces: 1 }),
    Min(BAND_HEIGHT_MM.min),
    Max(BAND_HEIGHT_MM.max),
  );

const LetterheadSpace = () =>
  applyDecorators(
    IsOptional(),
    Type(() => Number),
    IsNumber({ maxDecimalPlaces: 1 }),
    Min(LETTERHEAD_SPACE_MM.min),
    Max(LETTERHEAD_SPACE_MM.max),
  );

const Margin = () =>
  applyDecorators(
    IsOptional(),
    Type(() => Number),
    IsNumber({ maxDecimalPlaces: 1 }),
    Min(MARGIN_MM.min),
    Max(MARGIN_MM.max),
  );

/**
 * A template, as a `PUT` names it (docs/API.md §22.2).
 *
 * **Every field is optional and a `PUT` changes only what it names** — the
 * same rule `UpdateReportIdentityDto` follows, and for a stronger reason
 * here: this is a form of sixty-odd controls spread across an accordion,
 * and a save that sent the whole shape would let a collapsed section
 * overwrite a field the person never saw.
 *
 * `null` still clears a nullable field. A field the request omits keeps
 * what it had.
 */
export class UpdateDocumentTemplateDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) @Transform(trim) name?: string;

  @IsOptional() @IsIn([...RECORD_STATUSES]) status?: RecordStatus;

  /** Which design a `BUILT` band is drawn in. */
  @IsOptional() @IsIn([...DOCUMENT_THEMES]) theme?: DocumentTheme;

  // --- Page ----------------------------------------------------------------

  @IsOptional() @IsIn([...PAGE_SIZES]) pageSize?: PageSize;

  @Margin() marginTopMm?: number;

  @Margin() marginRightMm?: number;

  @Margin() marginBottomMm?: number;

  @Margin() marginLeftMm?: number;

  // --- Header --------------------------------------------------------------

  /**
   * `UPLOAD` is refused unless the template already carries a header image.
   *
   * The CHECK constraint says the same thing, and the service turns it into
   * a sentence before the database has to — a 500 from a constraint
   * violation tells an administrator nothing about which control to use.
   */
  @IsOptional() @IsIn([...CHROME_MODES]) headerMode?: ChromeMode;

  /** The header kept underneath a letterhead. */
  @IsOptional() @IsIn([...DESIGN_HEADER_MODES]) designHeaderMode?: DesignHeaderMode;

  /** Clear space from the paper's edge, under `FULL_PAGE` only. */
  @LetterheadSpace() letterheadTopMm?: number;

  @LetterheadSpace() letterheadBottomMm?: number;

  @BandHeight() headerHeightMm?: number;

  @IsOptional() @IsIn([...IMAGE_FITS]) headerFit?: ImageFit;

  @IsOptional() @IsIn([...ALIGNMENTS]) headerAlign?: Alignment;

  @IsOptional() @IsIn([...HEADER_LAYOUTS]) headerLayout?: HeaderLayout;

  @IsOptional() @IsBoolean() headerShowLogo?: boolean;

  @IsOptional() @IsBoolean() headerShowTagline?: boolean;

  @IsOptional() @IsBoolean() headerShowContact?: boolean;

  @IsOptional() @IsBoolean() headerShowWebsite?: boolean;

  @IsOptional() @IsBoolean() headerShowAddress?: boolean;

  @IsOptional() @IsBoolean() headerRepeat?: boolean;

  @IsOptional() @IsBoolean() headerRule?: boolean;

  // --- Footer --------------------------------------------------------------

  @IsOptional() @IsIn([...CHROME_MODES]) footerMode?: ChromeMode;

  @BandHeight() footerHeightMm?: number;

  @IsOptional() @IsIn([...IMAGE_FITS]) footerFit?: ImageFit;

  @IsOptional() @IsIn([...ALIGNMENTS]) footerAlign?: Alignment;

  @IsOptional() @IsBoolean() footerShowContact?: boolean;

  @IsOptional() @IsBoolean() footerShowPageNumbers?: boolean;

  @IsOptional() @IsBoolean() footerRepeat?: boolean;

  @IsOptional() @IsBoolean() footerRule?: boolean;

  /**
   * The five footer lines.
   *
   * Null by default and never seeded. An accreditation line this software
   * supplied would be a regulatory claim made on a laboratory's behalf.
   */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  @Transform(trimToNull)
  footerAccreditationText?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  @Transform(trimToNull)
  footerCertificationText?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  @Transform(trimToNull)
  footerRegistrationText?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  @Transform(trimToNull)
  footerDisclaimerText?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  @Transform(trimToNull)
  footerThankYouText?: string | null;

  // --- Body ----------------------------------------------------------------

  @IsOptional() @IsString() @MaxLength(120) @Transform(trimToNull) title?: string | null;

  @IsOptional() @IsBoolean() showBarcode?: boolean;

  @IsOptional() @IsBoolean() showBodyWatermark?: boolean;

  @IsOptional() @IsBoolean() showReferringDoctor?: boolean;

  @IsOptional() @IsBoolean() showPatientContact?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(TEXT_SIZE_PX.min)
  @Max(TEXT_SIZE_PX.max)
  textSizePx?: number;

  @IsOptional() @IsBoolean() showUnits?: boolean;

  @IsOptional() @IsBoolean() showReferenceRanges?: boolean;

  @IsOptional() @IsBoolean() showAbnormalFlags?: boolean;

  @IsOptional() @IsBoolean() showMethod?: boolean;

  @IsOptional() @IsBoolean() showSpecimen?: boolean;

  @IsOptional() @IsBoolean() showTimeline?: boolean;

  @IsOptional() @IsBoolean() showSignatures?: boolean;

  @BandHeight() signatureHeightMm?: number;

  @IsOptional() @IsBoolean() showDepartmentTotals?: boolean;

  @IsOptional() @IsBoolean() showPaymentHistory?: boolean;

  @IsOptional() @IsBoolean() showAmountInWords?: boolean;

  @IsOptional() @IsBoolean() showBalanceDue?: boolean;

  @IsOptional() @IsBoolean() showReceivedBy?: boolean;

  @IsOptional() @IsString() @MaxLength(4000) @Transform(trimToNull) bodyNote?: string | null;

  @IsOptional() @IsString() @MaxLength(4000) @Transform(trimToNull) disclaimer?: string | null;
}

/**
 * Which template a request is about.
 *
 * `branchId` absent is the tenant default; present is that branch's
 * override. Deliberately a query parameter rather than two routes — the
 * screen switches between them with a picker, and one route with one shape
 * is what lets it.
 */
export class TemplateScopeQueryDto {
  @IsOptional() @IsUUID("4") branchId?: string;
}

export class DocumentTypeParamDto {
  @IsIn([...DOCUMENT_TYPES]) documentType!: DocumentType;
}

/** Which logo slot a branding upload is for. */
export class LogoSlotQueryDto {
  @IsOptional() @IsIn(["PRIMARY", "SECONDARY"]) slot?: "PRIMARY" | "SECONDARY";
}

/** Which band a template image belongs to, and whose template it is. */
export class ImageBandQueryDto {
  /** `PAGE` is the whole-page letterhead, which is not a band at all. */
  @IsIn(["HEADER", "FOOTER", "PAGE"]) band!: "HEADER" | "FOOTER" | "PAGE";

  @IsOptional() @IsUUID("4") branchId?: string;
}
