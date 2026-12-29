import { IsString, Matches, MaxLength } from "class-validator";

/**
 * A screen that stopped working, as the browser tells it (docs/API.md §26.7).
 *
 * Never what the error said: it can quote a patient's name. Each of these has a
 * shape that words do not fit.
 */
export class CrashDto {
  /** The address, without what comes after a question mark. */
  @IsString() @MaxLength(300) @Matches(/^\/[^?#\s]*$/) page!: string;
  /** "TypeError". */
  @IsString() @Matches(/^[A-Za-z][A-Za-z0-9]{0,59}$/) kind!: string;
  /** "chunks/0d3a.js:2:31415", or nothing when the browser did not say. */
  @IsString() @MaxLength(200) @Matches(/^([\w./()[\]~@%-]+(:\d+){1,2})?$/) place!: string;
}
