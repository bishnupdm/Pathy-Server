/**
 * What an uploaded image actually is
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD.8).
 *
 * ## Why the browser's word is not enough
 *
 * `Content-Type` on a multipart part is supplied by the client. A caller
 * can label anything `image/png`, and until now `assertImage` believed the
 * label — which meant the bytes embedded into every rendered document were
 * whatever had been uploaded, under a name the server had taken on trust.
 *
 * So the bytes are read. Three formats, three signatures, and anything
 * whose first bytes do not match one of them is refused whatever the
 * request called it. SVG is still absent and still deliberate: it is a
 * document that can carry script, and it would be inlined into a report.
 *
 * ## Why the dimensions matter
 *
 * A header band is a fixed number of millimetres and the artwork is scaled
 * into it. A 120 × 40 scan comes out visibly soft at 180mm wide, and a
 * 12 000 × 4 000 one makes every PDF the laboratory issues tens of
 * megabytes. Neither is visible in a preview on a laptop screen, which is
 * exactly why the server says so rather than leaving it to be discovered
 * on paper.
 *
 * ## No dependency
 *
 * Every one of these headers is a handful of bytes at a known offset.
 * Pulling in an image library to read six integers would add a parser —
 * and a parser's attack surface — to a path that handles untrusted bytes.
 */

/** The three types `FilesService.IMAGE_MIME_TYPES` admits. */
export type ProbedFormat = "image/png" | "image/jpeg" | "image/webp";

export interface ProbedImage {
  format: ProbedFormat;
  width: number;
  height: number;
}

/**
 * Read the format and dimensions, or answer null.
 *
 * Null means "these are not bytes of a format this system embeds" — never
 * "probably fine". The caller turns that into a refusal.
 */
export function probeImage(bytes: Buffer): ProbedImage | null {
  return probePng(bytes) ?? probeJpeg(bytes) ?? probeWebp(bytes);
}

/** `\x89PNG\r\n\x1a\n`, then an IHDR whose first two fields are the size. */
function probePng(bytes: Buffer): ProbedImage | null {
  if (bytes.length < 24) return null;
  if (bytes.readUInt32BE(0) !== 0x89504e47 || bytes.readUInt32BE(4) !== 0x0d0a1a0a) return null;
  // IHDR must be the first chunk — a PNG whose first chunk is anything else
  // is malformed, and guessing where the size lives in a malformed file is
  // how a parser becomes a liability.
  if (bytes.toString("ascii", 12, 16) !== "IHDR") return null;

  return {
    format: "image/png",
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

/**
 * `\xff\xd8`, then a walk to the first start-of-frame marker.
 *
 * JPEG keeps its dimensions in whichever SOF segment the encoder used, so
 * there is no fixed offset to read. The walk is bounded by the buffer and
 * by each segment's own declared length, and stops at the start of scan
 * data — past which there are no more headers to find.
 */
function probeJpeg(bytes: Buffer): ProbedImage | null {
  if (bytes.length < 4) return null;
  if (bytes.readUInt16BE(0) !== 0xffd8) return null;

  let offset = 2;

  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      // Not a marker where one must be: malformed, and not worth guessing.
      return null;
    }

    const marker = bytes[offset + 1] ?? 0;

    // Standalone markers carry no length byte.
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd9)) {
      offset += 2;
      continue;
    }
    // Start of scan: the entropy-coded data begins and no header follows.
    if (marker === 0xda) return null;

    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2) return null;

    // SOF0–SOF15, less the four that are not frame headers (DHT, JPG, DAC,
    // DNL). Height precedes width, both 16-bit, after the precision byte.
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

    if (isFrame) {
      if (offset + 9 >= bytes.length) return null;
      return {
        format: "image/jpeg",
        height: bytes.readUInt16BE(offset + 5),
        width: bytes.readUInt16BE(offset + 7),
      };
    }

    offset += 2 + length;
  }

  return null;
}

/** `RIFF....WEBP`, then one of the three chunk layouts. */
function probeWebp(bytes: Buffer): ProbedImage | null {
  if (bytes.length < 30) return null;
  if (bytes.toString("ascii", 0, 4) !== "RIFF") return null;
  if (bytes.toString("ascii", 8, 12) !== "WEBP") return null;

  const chunk = bytes.toString("ascii", 12, 16);

  // Lossy: a VP8 bitstream whose keyframe header holds 14-bit dimensions.
  if (chunk === "VP8 ") {
    return {
      format: "image/webp",
      width: bytes.readUInt16LE(26) & 0x3fff,
      height: bytes.readUInt16LE(28) & 0x3fff,
    };
  }

  // Lossless: 14 bits each, packed across four bytes, both minus one.
  if (chunk === "VP8L") {
    const packed = bytes.readUInt32LE(21);
    return {
      format: "image/webp",
      width: (packed & 0x3fff) + 1,
      height: ((packed >> 14) & 0x3fff) + 1,
    };
  }

  // Extended: 24-bit canvas size, little-endian, both minus one.
  if (chunk === "VP8X") {
    return {
      format: "image/webp",
      width: bytes.readUIntLE(24, 3) + 1,
      height: bytes.readUIntLE(27, 3) + 1,
    };
  }

  return null;
}
