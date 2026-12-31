import type { ParameterDataType } from "../database/entities/status.js";

/**
 * The few units a laboratory can switch between on the result sheet
 * (docs/UI_IMPLEMENTATION_PLAN.md §BM).
 *
 * A short list on purpose: a unit is here because laboratories really do
 * report that value both ways. Everything else is plain text on the sheet and
 * is changed in Settings.
 *
 * Every step between two units of one quantity is a power of ten, so what is
 * kept here is an exponent and never a factor. PostgreSQL does the
 * multiplying (`UnitsService`). A unit that is not a power of ten away, such as
 * mg/dL and mmol/L for glucose, does not belong in this list as it stands.
 */

/** What a choice is offered from. A stored parameter, or part of one. */
export interface MeasuredParameter {
  name: string;
  code: string;
  dataType: ParameterDataType;
  unit: string | null;
}

interface Unit {
  /** As it is saved and printed, in the plain spelling the catalogue uses. */
  text: string;
  /** A value in this unit is the value in the quantity's first unit × 10^power. */
  power: number;
  /** Other ways laboratories write it, as `spelling` leaves them. */
  also: readonly string[];
}

interface Quantity {
  names: readonly string[];
  codes: readonly string[];
  units: readonly Unit[];
}

const GRAMS: readonly Unit[] = [
  { text: "g/dL", power: 0, also: ["gm/dl", "gms/dl", "g%", "gm%", "gms%"] },
  { text: "g/L", power: 1, also: ["gm/l", "gms/l"] },
];

const SHARE_OF_CELLS: readonly Unit[] = [
  { text: "%", power: 0, also: ["percent"] },
  { text: "fraction", power: -2, also: [] },
];

/** One kind of white cell, as its share of the count. */
const cells = (names: readonly string[], code: string): Quantity => ({
  names,
  codes: [code],
  units: SHARE_OF_CELLS,
});

const THOUSANDS: Unit = {
  text: "10^3/uL",
  power: 0,
  also: ["109/l", "k/ul", "thou/ul", "thousand/ul", "thousands/ul"],
};
const CELLS: Unit = { text: "cells/uL", power: 3, also: ["cell/ul", "/ul"] };
const LAKHS: Unit = {
  text: "lakh/uL",
  power: -2,
  also: ["lakhs/ul", "lac/ul", "lacs/ul", "105/ul"],
};

const QUANTITIES: readonly Quantity[] = [
  { names: ["hemoglobin", "hb"], codes: ["HGB", "HB"], units: GRAMS },
  {
    names: [
      "mchc",
      "meancorpuscularhemoglobinconcentration",
      "meancellhemoglobinconcentration",
      "meancorpuscularhemoglobinconc",
      "meancellhemoglobinconc",
    ],
    codes: ["MCHC"],
    units: GRAMS,
  },
  {
    names: ["hematocrit", "pcv", "packedcellvolume"],
    codes: ["HCT", "PCV"],
    units: [
      { text: "%", power: 0, also: ["percent"] },
      { text: "L/L", power: -2, also: [] },
    ],
  },
  {
    names: [
      "tlc",
      "wbc",
      "wbccount",
      "totalwbc",
      "totalwbccount",
      "leukocytecount",
      "totalleukocytecount",
      "whitebloodcellcount",
      "totalwhitebloodcellcount",
      "whitebloodcells",
    ],
    codes: ["WBC", "TLC"],
    units: [THOUSANDS, CELLS],
  },
  {
    names: ["plt", "platelets", "plateletcount", "totalplateletcount"],
    codes: ["PLT"],
    units: [THOUSANDS, LAKHS, CELLS],
  },
  cells(["neutrophil", "neutrophils", "polymorphs"], "NEUT"),
  cells(["lymphocyte", "lymphocytes"], "LYMPH"),
  cells(["monocyte", "monocytes"], "MONO"),
  cells(["eosinophil", "eosinophils"], "EOS"),
  cells(["basophil", "basophils"], "BASO"),
];

/** "Haematocrit (PCV)" and "Hematocrit" are one name. */
const plainName = (name: string): string =>
  name
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/[^a-z]/g, "")
    .replaceAll("haem", "hem")
    .replaceAll("leuco", "leuko");

/** "x10³/µL", "10^3/uL" and "10^3/cumm" are one unit: a cubic millimetre is a microlitre. */
const spelling = (unit: string): string =>
  unit
    .toLowerCase()
    .replace(/[µμ]/g, "u")
    .replace(/[³⁵⁹]/g, (digit) => ({ "³": "3", "⁵": "5", "⁹": "9" })[digit] ?? digit)
    .replace(/[\s^*.×]/g, "")
    .replace(/^x(?=1)/, "")
    .replace(/cumm|mm3/, "ul");

const quantityOf = (parameter: Omit<MeasuredParameter, "unit">): Quantity | undefined =>
  parameter.dataType === "NUMERIC"
    ? QUANTITIES.find(
        ({ names, codes }) =>
          names.includes(plainName(parameter.name)) || codes.includes(parameter.code),
      )
    : undefined;

const unitOf = (quantity: Quantity | undefined, text: string | null): Unit | undefined => {
  if (text === null) return undefined;
  const written = spelling(text);
  return quantity?.units.find(
    (unit) => spelling(unit.text) === written || unit.also.includes(written),
  );
};

/** Written as this laboratory writes the one it has: 10³/µL beside cells/µL. */
const inTheStyleOf = (text: string, present: string): string =>
  /[µμ³]/.test(present) ? text.replace("uL", "µL").replace("^3", "³") : text;

/**
 * What the sheet offers for this parameter, the unit it has now included and
 * spelt as it is. Empty when there is nothing to choose.
 */
export function unitChoices(parameter: MeasuredParameter): string[] {
  const { unit } = parameter;
  const quantity = quantityOf(parameter);
  const present = unitOf(quantity, unit);
  if (quantity === undefined || present === undefined || unit === null) return [];

  return quantity.units.map((choice) =>
    choice === present ? unit : inTheStyleOf(choice.text, unit),
  );
}

/**
 * How far apart two units of this parameter are: a value in `to` is the value
 * in `from` × 10^this. Null when either is not one of the units it can have, and
 * then nothing may be converted.
 */
export function powerBetween(
  parameter: Omit<MeasuredParameter, "unit">,
  from: string | null,
  to: string | null,
): number | null {
  const quantity = quantityOf(parameter);
  const [before, after] = [unitOf(quantity, from), unitOf(quantity, to)];
  return before === undefined || after === undefined ? null : after.power - before.power;
}

/** Whether two parameters measure the same thing: haemoglobin alone, and in a CBC. */
export function sameQuantity(left: MeasuredParameter, right: MeasuredParameter): boolean {
  const quantity = quantityOf(left);
  return quantity !== undefined && quantity === quantityOf(right);
}

/** 10^`power` written out: "1000", "0.01". Text, so nothing is ever a double. */
export function powerOfTen(power: number): string {
  if (power === 0) return "1";
  return power > 0 ? `1${"0".repeat(power)}` : `0.${"0".repeat(-power - 1)}1`;
}

/** Which power of ten a number is, or null when it is not one. */
export function powerWritten(literal: string): number | null {
  const whole = /^1(0*)$/.exec(literal)?.[1];
  if (whole !== undefined) return whole.length;
  const zeros = /^0\.(0*)1$/.exec(literal)?.[1];
  return zeros === undefined ? null : -(zeros.length + 1);
}
