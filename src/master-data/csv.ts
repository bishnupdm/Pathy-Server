/**
 * A CSV reader for uploaded configuration (RFC 4180).
 *
 * Hand-written rather than a dependency, for the same reason
 * `labman-web/src/lib/barcode.ts` is: the grammar is small, fixed, and the
 * whole of it is on this page. What it has to survive is a real spreadsheet
 * export, which means three things a naive `split(",")` gets wrong — quoted
 * fields containing commas, escaped quotes inside them, and newlines inside
 * a quoted cell.
 *
 * **Every record carries the line it started on.** That is the point of
 * parsing by hand here: a bulk import whose errors cannot be traced back to
 * a line in the operator's own file is not usable, and a row index is not a
 * line number once one cell contains a newline.
 *
 * Cells are returned exactly as written, untrimmed. Whitespace is the
 * caller's decision — a test name may legitimately contain spaces, and only
 * the caller knows which columns are codes.
 */

export interface CsvRow {
  /** 1-based line in the source text where this record began. */
  line: number;
  cells: string[];
}

/** A byte-order mark, which every spreadsheet on Windows writes. */
const BOM = 0xfeff;

export function parseCsv(text: string): CsvRow[] {
  const rows: CsvRow[] = [];

  let cells: string[] = [];
  let field = "";
  let quoted = false;
  /** The line the cursor is on. */
  let line = 1;
  /** The line the record being built began on. */
  let recordLine = 1;

  const endRecord = (): void => {
    cells.push(field);
    field = "";

    // A record of one empty cell is a blank line rather than a row of data.
    // Rows that are entirely empty cells (`,,,`) are left for the caller:
    // whether they mean anything depends on the columns.
    if (cells.length > 1 || cells[0] !== "") rows.push({ line: recordLine, cells });

    cells = [];
  };

  for (let index = text.charCodeAt(0) === BOM ? 1 : 0; index < text.length; index += 1) {
    const char = text[index];

    if (quoted) {
      if (char === '"') {
        // A doubled quote is one literal quote; a single one closes the cell.
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
        continue;
      }

      // A newline inside quotes belongs to the value, but still advances the
      // line count so the *next* record is attributed correctly.
      if (char === "\n") line += 1;
      field += char;
      continue;
    }

    // A quote opens a quoted cell only at the start of one. Mid-cell it is
    // an ordinary character, which is what a spreadsheet writing `5" pipe`
    // produces.
    if (char === '"' && field === "") {
      quoted = true;
      continue;
    }

    if (char === ",") {
      cells.push(field);
      field = "";
      continue;
    }

    // CRLF: the carriage return is dropped and the newline ends the record.
    if (char === "\r") continue;

    if (char === "\n") {
      endRecord();
      line += 1;
      recordLine = line;
      continue;
    }

    field += char;
  }

  // A file that does not end with a newline still has a last record.
  if (field !== "" || cells.length > 0) endRecord();

  return rows;
}
