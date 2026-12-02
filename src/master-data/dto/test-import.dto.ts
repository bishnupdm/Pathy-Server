import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

/** The two text formats a catalogue can be submitted in. */
export const IMPORT_FORMATS = ["CSV", "JSON"] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];

/**
 * Comfortably inside the JSON body limit in `bootstrap.ts`, so an oversized
 * catalogue is refused by validation — naming the limit — rather than by the
 * body parser, whose 413 arrives outside the error envelope.
 */
export const MAX_IMPORT_CHARACTERS = 1_000_000;

/**
 * A catalogue submitted as text (`docs/API.md` §12).
 *
 * **The payload is text, not a file**, in both the pasted and the uploaded
 * case: the browser reads a chosen file and posts its contents here. That is
 * deliberate — a multipart route would be a second content type, a second
 * size limit and a second decoding path reaching the same parser, and the
 * only thing it would add is the server learning a filename it has no use
 * for. Multipart exists elsewhere in this API for images, where the bytes
 * themselves are what gets stored (`docs/API.md` §18).
 */
export class ImportTestsDto {
  @IsIn(IMPORT_FORMATS)
  format!: ImportFormat;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_IMPORT_CHARACTERS, {
    message: `content must be at most ${String(MAX_IMPORT_CHARACTERS)} characters; split a larger catalogue into more than one import`,
  })
  content!: string;

  /**
   * Validate and report, writing nothing.
   *
   * The screen runs this first, because the alternative is an operator
   * discovering a malformed row by its effect on configuration the whole
   * laboratory orders against.
   */
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}
