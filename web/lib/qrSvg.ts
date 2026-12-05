/**
 * Dependency-free QR code encoder (ISO/IEC 18004): byte mode, error
 * correction level M, versions 1 to 10 (up to 213 bytes), full mask
 * evaluation. Produces a module matrix and an SVG string so the Publish
 * checklist can show a scannable code for the live URL without adding a
 * runtime dependency: the Base App is mobile-first and the publish happens
 * on a desktop.
 *
 * The frontend has no QR library of its own (`qrcode` and `qr` in
 * node_modules are transitive). The matrices this file produces were
 * cross-checked against `qrcode` for every version when it was written;
 * qrSvg.test.ts pins the structural invariants and one full matrix.
 */

export type QrMatrix = boolean[][];

// Per version, level M: [total codewords, ec codewords per block,
// group-1 block count, group-1 data codewords, group-2 block count, group-2 data codewords].
const EC_M: ReadonlyArray<readonly [number, number, number, number, number, number] | null> = [
  null,
  [26, 10, 1, 16, 0, 0],
  [44, 16, 1, 28, 0, 0],
  [70, 26, 1, 44, 0, 0],
  [100, 18, 2, 32, 0, 0],
  [134, 24, 2, 43, 0, 0],
  [172, 16, 4, 27, 0, 0],
  [196, 18, 4, 31, 0, 0],
  [242, 22, 2, 38, 2, 39],
  [292, 22, 3, 36, 2, 37],
  [346, 26, 4, 43, 1, 44],
];

const ALIGNMENT: ReadonlyArray<readonly number[]> = [
  [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
];

export const QR_MAX_VERSION = 10;

function dataCapacity(version: number): number {
  const spec = EC_M[version]!;
  return spec[2] * spec[3] + spec[4] * spec[5];
}

/** Byte-mode capacity in bytes for `version`: data codewords minus mode + count + terminator overhead. */
export function qrByteCapacity(version: number): number {
  const countBits = version <= 9 ? 8 : 16;
  return Math.floor((dataCapacity(version) * 8 - 4 - countBits) / 8);
}

function smallestVersion(byteLength: number): number {
  for (let version = 1; version <= QR_MAX_VERSION; version += 1) {
    if (byteLength <= qrByteCapacity(version)) return version;
  }
  throw new Error(`QR payload too long: ${byteLength} bytes exceeds ${qrByteCapacity(QR_MAX_VERSION)} (version ${QR_MAX_VERSION}, level M)`);
}

// ── GF(256) Reed-Solomon ──────────────────────────────────────────────

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!;
}

function rsGenerator(degree: number): Uint8Array {
  let poly = Uint8Array.from([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = next[j]! ^ poly[j]!;
      next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, EXP[i]!);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, degree: number): Uint8Array {
  const generator = rsGenerator(degree);
  const remainder = new Uint8Array(degree);
  for (const byte of data) {
    const factor = byte ^ remainder[0]!;
    remainder.copyWithin(0, 1);
    remainder[degree - 1] = 0;
    for (let i = 0; i < degree; i += 1) remainder[i] = remainder[i]! ^ gfMul(generator[i + 1]!, factor);
  }
  return remainder;
}

// ── Codewords ─────────────────────────────────────────────────────────

function dataCodewords(bytes: Uint8Array, version: number): Uint8Array {
  const capacity = dataCapacity(version);
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, version <= 9 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const out = new Uint8Array(capacity);
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) byte = (byte << 1) | bits[i + b]!;
    out[i / 8] = byte;
  }
  for (let i = bits.length / 8, pad = 0xec; i < capacity; i += 1, pad ^= 0xec ^ 0x11) out[i] = pad;
  return out;
}

function interleave(data: Uint8Array, version: number): Uint8Array {
  const [total, ecPerBlock, g1Count, g1Data, g2Count, g2Data] = EC_M[version]!;
  const blocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < g1Count + g2Count; i += 1) {
    const length = i < g1Count ? g1Data : g2Data;
    const block = data.subarray(offset, offset + length);
    offset += length;
    blocks.push(block);
    ecBlocks.push(rsEncode(block, ecPerBlock));
  }
  const out = new Uint8Array(total);
  let k = 0;
  const longest = Math.max(g1Data, g2Data);
  for (let i = 0; i < longest; i += 1) {
    for (const block of blocks) if (i < block.length) out[k++] = block[i]!;
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (const block of ecBlocks) out[k++] = block[i]!;
  }
  return out;
}

// ── Matrix ────────────────────────────────────────────────────────────

function bch(value: number, bits: number, generator: number, generatorDegree: number): number {
  let remainder = value << generatorDegree;
  for (let i = bits - 1; i >= 0; i -= 1) {
    if ((remainder >>> (i + generatorDegree)) & 1) remainder ^= generator << i;
  }
  return (value << generatorDegree) | remainder;
}

/** 15 format bits for level M and `mask` (ec indicator 00), masked with 0x5412. */
export function qrFormatBits(mask: number): number {
  return bch((0b00 << 3) | mask, 5, 0x537, 10) ^ 0x5412;
}

/** 18 version bits (versions 7 and up). */
export function qrVersionBits(version: number): number {
  return bch(version, 6, 0x1f25, 12);
}

interface Grid {
  size: number;
  modules: boolean[][];
  reserved: boolean[][];
}

function emptyGrid(size: number): Grid {
  return {
    size,
    modules: Array.from({ length: size }, () => Array<boolean>(size).fill(false)),
    reserved: Array.from({ length: size }, () => Array<boolean>(size).fill(false)),
  };
}

function set(grid: Grid, row: number, col: number, dark: boolean) {
  grid.modules[row]![col] = dark;
  grid.reserved[row]![col] = true;
}

function placeFinder(grid: Grid, top: number, left: number) {
  for (let r = -1; r <= 7; r += 1) {
    for (let c = -1; c <= 7; c += 1) {
      const row = top + r;
      const col = left + c;
      if (row < 0 || col < 0 || row >= grid.size || col >= grid.size) continue;
      const onRing = r === 0 || r === 6 || c === 0 || c === 6;
      const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      const inside = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      set(grid, row, col, inside && (onRing || inCore));
    }
  }
}

function placeAlignment(grid: Grid, centerRow: number, centerCol: number) {
  for (let r = -2; r <= 2; r += 1) {
    for (let c = -2; c <= 2; c += 1) {
      const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
      set(grid, centerRow + r, centerCol + c, dark);
    }
  }
}

function placeFunctionPatterns(grid: Grid, version: number) {
  const { size } = grid;
  placeFinder(grid, 0, 0);
  placeFinder(grid, 0, size - 7);
  placeFinder(grid, size - 7, 0);
  for (let i = 8; i < size - 8; i += 1) {
    set(grid, 6, i, i % 2 === 0);
    set(grid, i, 6, i % 2 === 0);
  }
  const centers = ALIGNMENT[version]!;
  for (const row of centers) {
    for (const col of centers) {
      const nearFinder = (row <= 8 && col <= 8) || (row <= 8 && col >= size - 9) || (row >= size - 9 && col <= 8);
      if (!nearFinder) placeAlignment(grid, row, col);
    }
  }
  // Format information areas (filled after masking) and the dark module.
  for (let i = 0; i < 8; i += 1) {
    grid.reserved[8]![i] = true;
    grid.reserved[8]![size - 1 - i] = true;
    grid.reserved[i]![8] = true;
    grid.reserved[size - 1 - i]![8] = true;
  }
  grid.reserved[8]![8] = true;
  set(grid, size - 8, 8, true);
  if (version >= 7) {
    const bits = qrVersionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      set(grid, a, b, dark);
      set(grid, b, a, dark);
    }
  }
}

function placeFormat(grid: Grid, mask: number) {
  const bits = qrFormatBits(mask);
  const { size } = grid;
  for (let i = 0; i < 15; i += 1) {
    const dark = ((bits >>> i) & 1) === 1;
    // Around the top-left finder.
    if (i < 6) grid.modules[i]![8] = dark;
    else if (i < 8) grid.modules[i + 1]![8] = dark;
    else if (i === 8) grid.modules[8]![7] = dark; // column 6 is the timing pattern
    else grid.modules[8]![14 - i] = dark;
    // Split between the other two finders.
    if (i < 8) grid.modules[8]![size - 1 - i] = dark;
    else grid.modules[size - 15 + i]![8] = dark;
  }
}

function placeData(grid: Grid, codewords: Uint8Array) {
  const { size } = grid;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (const col of [right, right - 1]) {
        if (grid.reserved[row]![col]) continue;
        let dark = false;
        if (bitIndex < totalBits) {
          dark = ((codewords[bitIndex >>> 3]! >>> (7 - (bitIndex & 7))) & 1) === 1;
          bitIndex += 1;
        }
        grid.modules[row]![col] = dark;
      }
    }
    upward = !upward;
  }
}

function maskBit(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

function applyMask(grid: Grid, mask: number) {
  for (let row = 0; row < grid.size; row += 1) {
    for (let col = 0; col < grid.size; col += 1) {
      if (!grid.reserved[row]![col] && maskBit(mask, row, col)) grid.modules[row]![col] = !grid.modules[row]![col];
    }
  }
}

function penalty(modules: boolean[][]): number {
  const size = modules.length;
  let score = 0;
  const runPenalty = (line: boolean[]) => {
    let run = 1;
    for (let i = 1; i <= size; i += 1) {
      if (i < size && line[i] === line[i - 1]) {
        run += 1;
      } else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
  };
  const finderPenalty = (line: boolean[]) => {
    const pattern = [true, false, true, true, true, false, true];
    for (let i = 0; i + 7 <= size; i += 1) {
      let matches = true;
      for (let k = 0; k < 7; k += 1) if (line[i + k] !== pattern[k]) { matches = false; break; }
      if (!matches) continue;
      const lightBefore = i >= 4 && line.slice(i - 4, i).every((m) => !m);
      const lightAfter = i + 11 <= size && line.slice(i + 7, i + 11).every((m) => !m);
      if (lightBefore || lightAfter) score += 40;
    }
  };
  for (let i = 0; i < size; i += 1) {
    const row = modules[i]!;
    const col = modules.map((r) => r[i]!);
    runPenalty(row);
    runPenalty(col);
    finderPenalty(row);
    finderPenalty(col);
  }
  for (let row = 0; row + 1 < size; row += 1) {
    const above = modules[row]!;
    const below = modules[row + 1]!;
    for (let col = 0; col + 1 < size; col += 1) {
      const m = above[col];
      if (m === above[col + 1] && m === below[col] && m === below[col + 1]) score += 3;
    }
  }
  let dark = 0;
  for (const row of modules) for (const m of row) if (m) dark += 1;
  const percent = (dark * 100) / (size * size);
  const k = Math.floor(Math.abs(percent - 50) / 5);
  score += k * 10;
  return score;
}

export interface QrCode {
  version: number;
  size: number;
  mask: number;
  modules: QrMatrix;
}

/** Encode `text` (UTF-8) at level M, choosing the smallest version and the best mask. */
export function encodeQr(text: string, options: { mask?: number } = {}): QrCode {
  const bytes = new TextEncoder().encode(text);
  const version = smallestVersion(bytes.length);
  const size = version * 4 + 17;
  const codewords = interleave(dataCodewords(bytes, version), version);

  const candidates = options.mask !== undefined ? [options.mask] : [0, 1, 2, 3, 4, 5, 6, 7];
  let best: { mask: number; modules: boolean[][]; score: number } | null = null;
  for (const mask of candidates) {
    const grid = emptyGrid(size);
    placeFunctionPatterns(grid, version);
    placeData(grid, codewords);
    applyMask(grid, mask);
    placeFormat(grid, mask);
    const score = penalty(grid.modules);
    if (!best || score < best.score) best = { mask, modules: grid.modules, score };
  }
  return { version, size, mask: best!.mask, modules: best!.modules };
}

/**
 * The QR code as a standalone SVG: one path for all dark modules, a quiet
 * zone of `margin` modules, `viewBox` sized in modules so it scales to any
 * CSS size.
 */
export function qrSvg(text: string, { margin = 2, dark = '#000000', light = '#ffffff', title }: { margin?: number; dark?: string; light?: string; title?: string } = {}): string {
  const code = encodeQr(text);
  const extent = code.size + margin * 2;
  const parts: string[] = [];
  for (let row = 0; row < code.size; row += 1) {
    for (let col = 0; col < code.size; col += 1) {
      if (code.modules[row]?.[col]) parts.push(`M${col + margin} ${row + margin}h1v1h-1z`);
    }
  }
  const escaped = title ? title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${extent} ${extent}" shape-rendering="crispEdges" role="img"${title ? ` aria-label="${escaped}"` : ''}>`
    + (title ? `<title>${escaped}</title>` : '')
    + `<rect width="${extent}" height="${extent}" fill="${light}"/>`
    + `<path d="${parts.join('')}" fill="${dark}"/>`
    + '</svg>';
}
