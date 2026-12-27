import { Transform } from "class-transformer";
import { registerDecorator } from "class-validator";
import type { ValidationArguments } from "class-validator";

const text = (change: (value: string) => string | null) => () =>
  Transform(({ value }: { value: unknown }) => (typeof value === "string" ? change(value) : value));

/** One line: these go into email subjects and headings. */
export const Trimmed = text((value) => value.trim().replace(/\s+/g, " "));
/** Several lines, kept. */
export const Lines = text((value) => value.trim().replace(/[ \t]+/g, " "));
/** An emptied field is no value at all. */
export const BlankIsNull = text((value) => value.trim().toUpperCase() || null);

/** For `ValidateIf`: null is an answer, and needs no more checking. */
export const given = (_: object, value: unknown): boolean => value !== null;

/** A rule of our own, said in words. */
export const holds =
  (message: string, validate: (value: unknown, args?: ValidationArguments) => boolean) =>
  () =>
  (target: object, propertyName: string): void => {
    registerDecorator({
      target: target.constructor,
      propertyName,
      options: { message },
      validator: { validate },
    });
  };
