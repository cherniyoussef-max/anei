/**
 * Zero-dependency ISO/IEC 18004 QR Code Model 2 encoder (Byte mode, EC Level M, Versions 1–14).
 * Produces deterministic boolean module matrices for SVG and PDF vector rendering.
 */

export type QrMatrix = {
  version: number;
  size: number;
  modules: boolean[][];
};

type VersionSpec = {
  version: number;
  dataCodewords: number;
  ecPerBlock: number;
  g1Blocks: number;
  g1Data: number;
  g2Blocks: number;
  g2Data: number;
  alignment: number[];
};

// ISO/IEC 18004 Error Correction Level M specifications (Versions 1–14, up to 362 UTF-8 bytes)
const VERSION_SPECS: readonly VersionSpec[] = [
  { version: 1, dataCodewords: 16, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, alignment: [] },
  { version: 2, dataCodewords: 28, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, alignment: [6, 18] },
  { version: 3, dataCodewords: 44, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, alignment: [6, 22] },
  { version: 4, dataCodewords: 64, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, alignment: [6, 26] },
  { version: 5, dataCodewords: 86, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, alignment: [6, 30] },
  { version: 6, dataCodewords: 108, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, alignment: [6, 34] },
  { version: 7, dataCodewords: 124, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, alignment: [6, 22, 38] },
  { version: 8, dataCodewords: 154, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, alignment: [6, 24, 42] },
  { version: 9, dataCodewords: 182, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, alignment: [6, 26, 46] },
  { version: 10, dataCodewords: 216, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, alignment: [6, 28, 50] },
  { version: 11, dataCodewords: 254, ecPerBlock: 30, g1Blocks: 1, g1Data: 50, g2Blocks: 4, g2Data: 51, alignment: [6, 30, 54] },
  { version: 12, dataCodewords: 290, ecPerBlock: 22, g1Blocks: 6, g1Data: 36, g2Blocks: 2, g2Data: 37, alignment: [6, 32, 58] },
  { version: 13, dataCodewords: 334, ecPerBlock: 22, g1Blocks: 8, g1Data: 37, g2Blocks: 1, g2Data: 38, alignment: [6, 34, 62] },
  { version: 14, dataCodewords: 365, ecPerBlock: 24, g1Blocks: 4, g1Data: 40, g2Blocks: 5, g2Data: 41, alignment: [6, 26, 46, 66] },
];

// GF(256) lookup tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_EXP[i + 255] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly: Uint8Array = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const work = new Uint8Array(data.length + ecCount);
  work.set(data, 0);
  for (let i = 0; i < data.length; i += 1) {
    const coef = work[i];
    if (coef === 0) continue;
    for (let j = 1; j < gen.length; j += 1) {
      work[i + j] ^= gfMul(gen[j], coef);
    }
  }
  return work.slice(data.length);
}

function selectVersion(byteLength: number): VersionSpec {
  for (const spec of VERSION_SPECS) {
    const countBits = spec.version >= 10 ? 16 : 8;
    const neededBits = 4 + countBits + byteLength * 8;
    if (neededBits <= spec.dataCodewords * 8) return spec;
  }
  throw new Error(`QR payload too long (${byteLength} bytes; max 362 bytes)`);
}

function buildDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i -= 1) {
      bits.push((value >>> i) & 1);
    }
  };

  // Byte mode indicator: 0100
  pushBits(0b0100, 4);
  // Character count indicator
  pushBits(bytes.length, spec.version >= 10 ? 16 : 8);
  // Payload bytes
  for (const byte of bytes) {
    pushBits(byte, 8);
  }
  // Terminator (up to 4 zero bits)
  const totalDataBits = spec.dataCodewords * 8;
  const terminatorLen = Math.min(4, totalDataBits - bits.length);
  pushBits(0, terminatorLen);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length / 8; i += 1) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) {
      val = (val << 1) | bits[i * 8 + b];
    }
    out[i] = val;
  }

  let padToggle = 0;
  for (let i = bits.length / 8; i < spec.dataCodewords; i += 1) {
    out[i] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
  }
  return out;
}

function interleaveCodewords(data: Uint8Array, spec: VersionSpec): Uint8Array {
  const blocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let b = 0; b < spec.g1Blocks; b += 1) {
    const slice = data.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    blocks.push(slice);
    ecBlocks.push(rsComputeEc(slice, spec.ecPerBlock));
  }
  for (let b = 0; b < spec.g2Blocks; b += 1) {
    const slice = data.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    blocks.push(slice);
    ecBlocks.push(rsComputeEc(slice, spec.ecPerBlock));
  }

  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  const result: number[] = [];

  for (let i = 0; i < maxDataLen; i += 1) {
    for (const blk of blocks) {
      if (i < blk.length) result.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const ec of ecBlocks) {
      result.push(ec[i]);
    }
  }

  return new Uint8Array(result);
}

function computeFormatBits(maskIndex: number): number {
  // EC Level M = 0b00
  const data = (0b00 << 3) | maskIndex;
  let rem = data << 10;
  const poly = 0x537;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((rem >>> bit) & 1) {
      rem ^= poly << (bit - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  const poly = 0x1f25;
  for (let bit = 17; bit >= 12; bit -= 1) {
    if ((rem >>> bit) & 1) {
      rem ^= poly << (bit - 12);
    }
  }
  return (version << 12) | rem;
}

function applyMaskCondition(maskIndex: number, r: number, c: number): boolean {
  switch (maskIndex) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function penaltyScore(grid: boolean[][]): number {
  const n = grid.length;
  let score = 0;

  // Rule 1: 5+ consecutive same-color modules in row or column
  for (let r = 0; r < n; r += 1) {
    let runColor = grid[r][0];
    let runLen = 1;
    for (let c = 1; c < n; c += 1) {
      if (grid[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = grid[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let c = 0; c < n; c += 1) {
    let runColor = grid[0][c];
    let runLen = 1;
    for (let r = 1; r < n; r += 1) {
      if (grid[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = grid[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 same-color blocks
  for (let r = 0; r < n - 1; r += 1) {
    for (let c = 0; c < n - 1; c += 1) {
      const v = grid[r][c];
      if (grid[r][c + 1] === v && grid[r + 1][c] === v && grid[r + 1][c + 1] === v) {
        score += 3;
      }
    }
  }

  // Rule 3: 1:1:3:1:1 finder-like patterns with 4 light modules before or after
  const matchesPattern = (line: boolean[], start: number): boolean => {
    const p1 = [true, false, true, true, true, false, true, false, false, false, false];
    const p2 = [false, false, false, false, true, false, true, true, true, false, true];
    let ok1 = true;
    let ok2 = true;
    for (let k = 0; k < 11; k += 1) {
      if (line[start + k] !== p1[k]) ok1 = false;
      if (line[start + k] !== p2[k]) ok2 = false;
    }
    return ok1 || ok2;
  };
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c <= n - 11; c += 1) {
      if (matchesPattern(grid[r], c)) score += 40;
    }
  }
  const col = new Array<boolean>(n);
  for (let c = 0; c < n; c += 1) {
    for (let r = 0; r < n; r += 1) col[r] = grid[r][c];
    for (let r = 0; r <= n - 11; r += 1) {
      if (matchesPattern(col, r)) score += 40;
    }
  }

  // Rule 4: dark module balance around 50%
  let dark = 0;
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (grid[r][c]) dark += 1;
    }
  }
  const pct = (dark * 100) / (n * n);
  const k = Math.floor(Math.abs(pct - 50) / 5);
  score += k * 10;

  return score;
}

export function encodeQrMatrix(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersion(bytes.length);
  const size = 17 + 4 * spec.version;

  const dataCw = buildDataCodewords(bytes, spec);
  const fullCw = interleaveCodewords(dataCw, spec);

  const modules: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const isFunction: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark;
    isFunction[r][c] = true;
  };

  // Finder patterns + 1-module white separator
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inOuter &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFn(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    setFn(6, i, dark);
    setFn(i, 6, dark);
  }

  // Alignment patterns
  const alignCoords = spec.alignment;
  for (let i = 0; i < alignCoords.length; i += 1) {
    for (let j = 0; j < alignCoords.length; j += 1) {
      const last = alignCoords.length - 1;
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      const cr = alignCoords[i];
      const cc = alignCoords[j];
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setFn(cr + dr, cc + dc, dark);
        }
      }
    }
  }

  // Dark module
  setFn(size - 8, 8, true);

  // Reserve format info cells
  for (let i = 0; i <= 8; i += 1) {
    if (!isFunction[8][i]) setFn(8, i, false);
    if (!isFunction[i][8]) setFn(i, 8, false);
  }
  for (let i = 0; i < 8; i += 1) {
    setFn(8, size - 1 - i, false);
  }
  for (let i = 0; i < 7; i += 1) {
    setFn(size - 1 - i, 8, false);
  }

  // Reserve & write version info for V >= 7
  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i += 1) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(a, b, bit);
      setFn(b, a, bit);
    }
  }

  // Place data + ECC bits in standard zig-zag order
  let bitIdx = 0;
  const totalBits = fullCw.length * 8;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol -= 1; // Skip vertical timing column
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (const dc of [0, -1]) {
        const c = rightCol + dc;
        if (isFunction[r][c]) continue;
        let bit = false;
        if (bitIdx < totalBits) {
          const byte = fullCw[bitIdx >>> 3];
          bit = ((byte >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx += 1;
        }
        modules[r][c] = bit;
      }
    }
    upward = !upward;
  }

  const placeFormatInfo = (grid: boolean[][], maskIndex: number) => {
    const fBits = computeFormatBits(maskIndex);
    for (let i = 0; i < 15; i += 1) {
      const bit = ((fBits >>> i) & 1) === 1;
      // Bit 0 (LSB) -> (0,8) & (8,size-1); Bit 14 (MSB) -> (8,0) & (size-1,8)
      if (i < 6) grid[i][8] = bit;
      else if (i < 8) grid[i + 1][8] = bit;
      else if (i === 8) grid[8][7] = bit;
      else grid[8][14 - i] = bit;

      if (i < 8) grid[8][size - 1 - i] = bit;
      else grid[size - 15 + i][8] = bit;
    }
    grid[size - 8][8] = true;
  };

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestGrid: boolean[][] = modules;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = modules.map((row, r) =>
      row.map((val, c) => (isFunction[r][c] ? val : val !== applyMaskCondition(mask, r, c))),
    );
    placeFormatInfo(candidate, mask);
    const score = penaltyScore(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestGrid = candidate;
    }
  }

  void bestMask;
  return { version: spec.version, size, modules: bestGrid };
}

export type QrVectorData = {
  size: number;
  quietZone: number;
  viewBoxSize: number;
  pathD: string;
};

export function buildQrVectorData(text: string, quietZone = 4): QrVectorData {
  const matrix = encodeQrMatrix(text);
  const parts: string[] = [];
  for (let r = 0; r < matrix.size; r += 1) {
    let runStart = -1;
    for (let c = 0; c <= matrix.size; c += 1) {
      const dark = c < matrix.size && matrix.modules[r][c];
      if (dark && runStart === -1) {
        runStart = c;
      } else if (!dark && runStart !== -1) {
        const len = c - runStart;
        parts.push(`M${runStart + quietZone},${r + quietZone}h${len}v1h-${len}z`);
        runStart = -1;
      }
    }
  }
  return {
    size: matrix.size,
    quietZone,
    viewBoxSize: matrix.size + quietZone * 2,
    pathD: parts.join(""),
  };
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function renderQrSvgString(
  vector: QrVectorData,
  options?: {
    sizePx?: number;
    darkColor?: string;
    lightColor?: string;
    label?: string;
  },
): string {
  const sizePx = options?.sizePx ?? 240;
  const darkColor = escapeXmlAttr(options?.darkColor ?? "#0B172A");
  const lightColor = escapeXmlAttr(options?.lightColor ?? "#FFFFFF");
  const label = escapeXmlAttr(options?.label ?? "QR Code");
  const vb = vector.viewBoxSize;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb} ${vb}" width="${sizePx}" height="${sizePx}" role="img" aria-label="${label}" shape-rendering="crispEdges">`,
    `<title>${label}</title>`,
    `<rect width="${vb}" height="${vb}" fill="${lightColor}"/>`,
    `<path d="${vector.pathD}" fill="${darkColor}"/>`,
    `</svg>`,
  ].join("");
}
