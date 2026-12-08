const KNOWN_ROOT_MP4_BOXES = new Set(["ftyp", "styp", "moov"]);

function readUint64Safe(view: DataView, offset: number): number | null {
  if (offset + 8 > view.byteLength) return null;
  const high = view.getUint32(offset, false);
  const low = view.getUint32(offset + 4, false);
  const value = high * 4294967296 + low;
  return Number.isSafeInteger(value) ? value : null;
}

function readBoxHeader(
  bytes: Uint8Array,
  offset: number,
  containerEnd: number,
): { type: string; headerSize: number; boxEnd: number } | null {
  if (offset + 8 > bytes.byteLength || offset + 8 > containerEnd) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size32 = view.getUint32(offset, false);
  const b0 = bytes[offset + 4];
  const b1 = bytes[offset + 5];
  const b2 = bytes[offset + 6];
  const b3 = bytes[offset + 7];
  if (
    b0 < 0x20 || b0 > 0x7e ||
    b1 < 0x20 || b1 > 0x7e ||
    b2 < 0x20 || b2 > 0x7e ||
    b3 < 0x20 || b3 > 0x7e
  ) {
    return null;
  }
  const type = String.fromCharCode(b0, b1, b2, b3);
  if (size32 === 0) {
    return { type, headerSize: 8, boxEnd: containerEnd };
  }
  if (size32 === 1) {
    if (offset + 16 > bytes.byteLength) return null;
    const size64 = readUint64Safe(view, offset + 8);
    if (size64 === null || size64 < 16 || offset + size64 > containerEnd) return null;
    return { type, headerSize: 16, boxEnd: offset + size64 };
  }
  if (size32 < 8 || offset + size32 > containerEnd) return null;
  return { type, headerSize: 8, boxEnd: offset + size32 };
}

function parseMvhdPayload(bytes: Uint8Array, payloadStart: number, boxEnd: number): number | null {
  if (payloadStart >= boxEnd || boxEnd > bytes.byteLength) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = bytes[payloadStart];
  if (version === 0 && payloadStart + 20 <= boxEnd) {
    const timescale = view.getUint32(payloadStart + 12, false);
    const duration = view.getUint32(payloadStart + 16, false);
    if (timescale > 0 && duration > 0) {
      return Math.max(1, Math.round(duration / timescale));
    }
    return null;
  }
  if (version === 1 && payloadStart + 32 <= boxEnd) {
    const timescale = view.getUint32(payloadStart + 20, false);
    const duration = readUint64Safe(view, payloadStart + 24);
    if (timescale > 0 && duration !== null && duration > 0) {
      return Math.max(1, Math.round(duration / timescale));
    }
    return null;
  }
  return null;
}

function parseMoovChildren(bytes: Uint8Array, start: number, moovEnd: number): number | null {
  let offset = start;
  while (offset + 8 <= moovEnd && offset + 8 <= bytes.byteLength) {
    const child = readBoxHeader(bytes, offset, moovEnd);
    if (!child) return null;
    if (child.type === "mvhd") {
      return parseMvhdPayload(bytes, offset + child.headerSize, child.boxEnd);
    }
    offset = child.boxEnd;
  }
  return null;
}

/**
 * Parses duration in whole seconds from a complete or head-aligned ISO BMFF (MP4 / MOV)
 * buffer by structurally walking top-level boxes from offset 0 (`ftyp`/`styp`/`moov`)
 * into `moov` -> `mvhd` (versions 0 and 1). Rejects malformed containers and zero/invalid
 * timescale/duration values.
 */
export function parseMp4DurationSeconds(bytes: Uint8Array): number | null {
  if (bytes.byteLength < 16) return null;
  const first = readBoxHeader(bytes, 0, bytes.byteLength);
  if (!first || !KNOWN_ROOT_MP4_BOXES.has(first.type)) {
    return null;
  }

  let offset = 0;
  while (offset + 8 <= bytes.byteLength) {
    const box = readBoxHeader(bytes, offset, bytes.byteLength);
    if (!box) return null;
    if (box.type === "moov") {
      return parseMoovChildren(bytes, offset + box.headerSize, box.boxEnd);
    }
    offset = box.boxEnd;
  }
  return null;
}

/**
 * Extracts verified MP4 duration from remote object storage by walking ISO BMFF
 * top-level box headers via bounded Range requests, locating `moov` -> `mvhd`
 * anywhere in the object (head, middle, or tail) without reading full media streams.
 */
export async function inspectRemoteMp4DurationSeconds(input: {
  contentLength: number;
  readRange: (start: number, end: number) => Promise<Uint8Array | null>;
  maxBoxHops?: number;
}): Promise<number | null> {
  const total = input.contentLength;
  if (!Number.isSafeInteger(total) || total < 16) return null;

  const headEnd = Math.min(total - 1, 65_535);
  const headBytes = await input.readRange(0, headEnd);
  if (!headBytes || headBytes.byteLength < 16) return null;

  const first = readBoxHeader(headBytes, 0, total);
  if (!first || !KNOWN_ROOT_MP4_BOXES.has(first.type)) {
    return null;
  }

  const maxHops = input.maxBoxHops ?? 64;
  let offset = 0;

  for (let hop = 0; hop < maxHops && offset + 8 <= total; hop += 1) {
    let headerSlice: Uint8Array;
    let sliceOffset: number;

    if (offset + 16 <= headBytes.byteLength) {
      headerSlice = headBytes;
      sliceOffset = offset;
    } else {
      const fetched = await input.readRange(offset, Math.min(total - 1, offset + 15));
      if (!fetched || fetched.byteLength < 8) return null;
      headerSlice = fetched;
      sliceOffset = 0;
    }

    const box = readBoxHeader(headerSlice, sliceOffset, total - (offset - sliceOffset));
    if (!box) return null;
    const boxEnd = offset + (box.boxEnd - sliceOffset);
    const boxSize = boxEnd - offset;

    if (box.type === "moov") {
      if (boxEnd <= headBytes.byteLength) {
        return parseMoovChildren(headBytes, offset + box.headerSize, boxEnd);
      }
      const MAX_FULL_MOOV_BYTES = 4 * 1024 * 1024;
      if (boxSize <= MAX_FULL_MOOV_BYTES) {
        const moovBytes = await input.readRange(offset, boxEnd - 1);
        if (!moovBytes || moovBytes.byteLength < boxSize) return null;
        return parseMoovChildren(moovBytes, box.headerSize, moovBytes.byteLength);
      }

      // Very large `moov`: walk immediate child box headers until `mvhd` is located.
      let childOffset = offset + box.headerSize;
      for (let childHop = 0; childHop < 64 && childOffset + 8 <= boxEnd; childHop += 1) {
        const childHeader = await input.readRange(childOffset, Math.min(boxEnd - 1, childOffset + 15));
        if (!childHeader || childHeader.byteLength < 8) return null;
        const child = readBoxHeader(childHeader, 0, boxEnd - childOffset);
        if (!child) return null;
        const childEnd = childOffset + child.boxEnd;
        if (child.type === "mvhd") {
          const mvhdSize = childEnd - childOffset;
          if (mvhdSize > 256) return null;
          const mvhdBytes = await input.readRange(childOffset, childEnd - 1);
          if (!mvhdBytes || mvhdBytes.byteLength < mvhdSize) return null;
          return parseMvhdPayload(mvhdBytes, child.headerSize, mvhdBytes.byteLength);
        }
        childOffset = childEnd;
      }
      return null;
    }

    offset = boxEnd;
  }

  return null;
}
