import { pipeline, Readable } from "node:stream";
import { crc32, createDeflateRaw } from "node:zlib";

export interface ZipEntry {
  readonly name: string;
  readonly data: AsyncIterable<string | Buffer>;
}

/** Sizes follow the contents, and names are UTF-8. */
const FLAGS = 0x0808;
const DEFLATE = 8;
const MOST = 0xffff_ffff;

/**
 * A ZIP file, made as it is sent: nothing is held but the piece going past.
 *
 * Reading stops when whoever is receiving it does, and then every `finally`
 * behind `entries` runs, which is what closes the database transaction.
 */
export async function* zip(entries: AsyncIterable<ZipEntry>): AsyncGenerator<Buffer> {
  const [time, date] = dosNow();
  const directory: Buffer[] = [];
  let offset = 0;

  for await (const { name, data } of entries) {
    const title = Buffer.from(name);
    const start = offset;
    const head = record("SHHHHHLLLHH", [
      0x04034b50,
      20,
      FLAGS,
      DEFLATE,
      time,
      date,
      0,
      0,
      0,
      title.length,
      0,
    ]);
    yield Buffer.concat([head, title]);

    let checksum = 0;
    let size = 0;
    let packed = 0;
    async function* measured() {
      for await (const piece of data) {
        const bytes = Buffer.from(piece as Buffer);
        checksum = crc32(bytes, checksum);
        size += bytes.length;
        yield bytes;
      }
    }
    const deflate = createDeflateRaw();
    // A failure while reading comes out of `deflate`, in the loop below.
    pipeline(Readable.from(measured()), deflate, () => undefined);
    for await (const bytes of deflate as AsyncIterable<Buffer>) {
      packed += bytes.length;
      yield bytes;
    }
    const sums = [checksum, packed, size];
    yield record("SLLL", [0x08074b50, ...sums]);

    offset += head.length + title.length + packed + 16;
    if (offset > MOST || size > MOST) throw new Error("This is too much for one ZIP file.");
    const kept = [0x02014b50, 20, 20, FLAGS, DEFLATE, time, date, ...sums, title.length];
    directory.push(record("SHHHHHHLLLHHHHHLL", [...kept, 0, 0, 0, 0, 0, start]), title);
  }

  const listed = Buffer.concat(directory);
  const count = directory.length / 2;
  yield listed;
  yield record("SHHHHLLH", [0x06054b50, 0, 0, count, count, listed.length, offset, 0]);
}

/** Little-endian numbers: `H` is two bytes, `S` and `L` are four. */
function record(shape: string, values: readonly number[]): Buffer {
  return Buffer.concat(
    values.map((value, at) => {
      const field = Buffer.alloc(shape[at] === "H" ? 2 : 4);
      if (field.length === 2) field.writeUInt16LE(value);
      else field.writeUInt32LE(value);
      return field;
    }),
  );
}

function dosNow(): [number, number] {
  const now = new Date();
  return [
    (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1),
    ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate(),
  ];
}
