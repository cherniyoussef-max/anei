/**
 * Parses duration in whole seconds from an ISO BMFF (MP4 / MOV) byte buffer by
 * scanning top-level boxes for `moov` -> `mvhd` (versions 0 and 1). Returns
 * `null` when `moov`/`mvhd` is not present in the provided slice or invalid.
 */
export function parseMp4DurationSeconds(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  function readUint64AsNumber(offset: number): number | null {
    if (offset + 8 > view.byteLength) return null;
    const high = view.getUint32(offset, false);
    const low = view.getUint32(offset + 4, false);
    const value = high * 4294967296 + low;
    return Number.isSafeInteger(value) ? value : null;
  }

  function readBoxHeader(offset: number, end: number): { type: string; headerSize: number; boxEnd: number } | null {
    if (offset + 8 > end) return null;
    const size32 = view.getUint32(offset, false);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    if (size32 === 0) {
      return { type, headerSize: 8, boxEnd: end };
    }
    if (size32 === 1) {
      const size64 = readUint64AsNumber(offset + 8);
      if (size64 === null || size64 < 16 || offset + size64 > end) return null;
      return { type, headerSize: 16, boxEnd: offset + size64 };
    }
    if (size32 < 8 || offset + size32 > end) return null;
    return { type, headerSize: 8, boxEnd: offset + size32 };
  }

  function scanBoxes(start: number, end: number): number | null {
    let offset = start;
    while (offset + 8 <= end) {
      const box = readBoxHeader(offset, end);
      if (!box) {
        // Fallback: if we are scanning a tail slice, search byte-aligned for `mvhd`
        return null;
      }
      if (box.type === "moov") {
        const inner = scanBoxes(offset + box.headerSize, box.boxEnd);
        if (inner !== null) return inner;
      } else if (box.type === "mvhd") {
        const p = offset + box.headerSize;
        if (p >= box.boxEnd) return null;
        const version = bytes[p];
        if (version === 0 && p + 20 <= box.boxEnd) {
          const timescale = view.getUint32(p + 12, false);
          const duration = view.getUint32(p + 16, false);
          if (timescale > 0 && duration > 0) return Math.max(1, Math.round(duration / timescale));
        } else if (version === 1 && p + 32 <= box.boxEnd) {
          const timescale = view.getUint32(p + 20, false);
          const duration = readUint64AsNumber(p + 24);
          if (timescale > 0 && duration !== null && duration > 0) {
            return Math.max(1, Math.round(duration / timescale));
          }
        }
        return null;
      }
      offset = box.boxEnd;
    }
    return null;
  }

  const topLevel = scanBoxes(0, bytes.byteLength);
  if (topLevel !== null) return topLevel;

  // Tail-slice fallback: when reading only the end of a non-faststart MP4,
  // top-level `moov` header may precede the slice; scan for `mvhd` box marker.
  for (let i = 4; i + 28 <= bytes.byteLength; i += 1) {
    if (bytes[i] === 0x6d && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x68 && bytes[i + 3] === 0x64) {
      const boxStart = i - 4;
      const boxSize = view.getUint32(boxStart, false);
      if (boxSize < 28 || boxStart + boxSize > bytes.byteLength) continue;
      const version = bytes[i + 4];
      if (version === 0 && i + 24 <= bytes.byteLength) {
        const timescale = view.getUint32(i + 16, false);
        const duration = view.getUint32(i + 20, false);
        if (timescale > 0 && duration > 0) return Math.max(1, Math.round(duration / timescale));
      } else if (version === 1 && i + 36 <= bytes.byteLength) {
        const timescale = view.getUint32(i + 24, false);
        const duration = readUint64AsNumber(i + 28);
        if (timescale > 0 && duration !== null && duration > 0) {
          return Math.max(1, Math.round(duration / timescale));
        }
      }
    }
  }

  return null;
}
