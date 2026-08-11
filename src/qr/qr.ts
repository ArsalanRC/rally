/**
 * A QR encoder, written out rather than installed.
 *
 * Two devices in the same room should not need a messenger to carry a link
 * between them. The host shows a QR, the guest points their phone's own camera
 * at it, and the page opens with the code already in the URL. No app, no typing,
 * nothing pasted.
 *
 * This is here rather than from npm because the repo's claim is zero runtime
 * dependencies, and one QR library would end it. It is also not much: the parts
 * below are a specification rather than a design, so most of the work was
 * reading ISO/IEC 18004 carefully and the comments mark the places where a
 * choice was actually made.
 *
 * Byte mode only. The payload is a URL with a base64url fragment, which has
 * lower-case letters in it, and alphanumeric mode does not. Levels L and M only,
 * because the code is on screen for ten seconds at arm's length rather than
 * printed on a crate.
 *
 * **How this is known to be right.** A QR encoder is easy to write and easy to
 * get subtly wrong, and a wrong one produces a plausible-looking square that no
 * camera reads. So it was checked against an independent decoder: the browser's
 * own `BarcodeDetector` decoded matrices produced here, for every version this
 * supports, and the results are pinned as golden tests. The unit tests below
 * that check structure and field arithmetic would all pass on an encoder that
 * produced unreadable output; the round trip is what makes them mean something.
 */

import { remainder } from "./galois.js";

export type EcLevel = "L" | "M";

/**
 * Per version and level: error correction codewords per block, then the block
 * structure. Straight from the standard's table 9, which is why it is a table
 * and not a formula. Two groups exist because most versions cannot divide their
 * data evenly, so the second group's blocks hold one codeword more.
 */
interface Spec {
  ec: number;
  blocks1: number;
  data1: number;
  blocks2: number;
  data2: number;
}

const SPECS: Record<EcLevel, Spec[]> = {
  L: [
    { ec: 7, blocks1: 1, data1: 19, blocks2: 0, data2: 0 },
    { ec: 10, blocks1: 1, data1: 34, blocks2: 0, data2: 0 },
    { ec: 15, blocks1: 1, data1: 55, blocks2: 0, data2: 0 },
    { ec: 20, blocks1: 1, data1: 80, blocks2: 0, data2: 0 },
    { ec: 26, blocks1: 1, data1: 108, blocks2: 0, data2: 0 },
    { ec: 18, blocks1: 2, data1: 68, blocks2: 0, data2: 0 },
    { ec: 20, blocks1: 2, data1: 78, blocks2: 0, data2: 0 },
    { ec: 24, blocks1: 2, data1: 97, blocks2: 0, data2: 0 },
    { ec: 30, blocks1: 2, data1: 116, blocks2: 0, data2: 0 },
    { ec: 18, blocks1: 2, data1: 68, blocks2: 2, data2: 69 },
    { ec: 20, blocks1: 4, data1: 81, blocks2: 0, data2: 0 },
    { ec: 24, blocks1: 2, data1: 92, blocks2: 2, data2: 93 },
  ],
  M: [
    { ec: 10, blocks1: 1, data1: 16, blocks2: 0, data2: 0 },
    { ec: 16, blocks1: 1, data1: 28, blocks2: 0, data2: 0 },
    { ec: 26, blocks1: 1, data1: 44, blocks2: 0, data2: 0 },
    { ec: 18, blocks1: 2, data1: 32, blocks2: 0, data2: 0 },
    { ec: 24, blocks1: 2, data1: 43, blocks2: 0, data2: 0 },
    { ec: 16, blocks1: 4, data1: 27, blocks2: 0, data2: 0 },
    { ec: 18, blocks1: 4, data1: 31, blocks2: 0, data2: 0 },
    { ec: 22, blocks1: 2, data1: 38, blocks2: 2, data2: 39 },
    { ec: 22, blocks1: 3, data1: 36, blocks2: 2, data2: 37 },
    { ec: 26, blocks1: 4, data1: 43, blocks2: 1, data2: 44 },
    { ec: 30, blocks1: 1, data1: 50, blocks2: 4, data2: 51 },
    { ec: 22, blocks1: 6, data1: 36, blocks2: 2, data2: 37 },
  ],
};

/** Where the alignment patterns go, per version. Table E.1 of the standard. */
const ALIGNMENT: number[][] = [
  [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58],
];

/** L is 01 and M is 00, which is not the order you would guess. */
const LEVEL_BITS: Record<EcLevel, number> = { L: 0b01, M: 0b00 };

const MAX_VERSION = SPECS.L.length;

const size = (version: number) => version * 4 + 17;

function totalData(spec: Spec): number {
  return spec.blocks1 * spec.data1 + spec.blocks2 * spec.data2;
}

/**
 * How many bytes fit, after the mode indicator and the length field.
 *
 * The length field is 8 bits up to version 9 and 16 bits from version 10, which
 * is the one discontinuity in this whole calculation and the easiest thing to
 * forget.
 */
export function capacity(version: number, level: EcLevel): number {
  const spec = SPECS[level][version - 1];
  if (!spec) return 0;
  const headerBits = 4 + (version >= 10 ? 16 : 8);
  return Math.floor((totalData(spec) * 8 - headerBits) / 8);
}

/** The smallest version that holds `bytes`, or null if none of them do. */
export function smallestVersion(bytes: number, level: EcLevel): number | null {
  for (let v = 1; v <= MAX_VERSION; v++) if (capacity(v, level) >= bytes) return v;
  return null;
}

/* ------------------------------------------------------------------- bits */

class Bits {
  readonly bits: number[] = [];

  push(value: number, width: number): void {
    for (let i = width - 1; i >= 0; i--) this.bits.push((value >> i) & 1);
  }

  get length(): number {
    return this.bits.length;
  }

  toCodewords(): Uint8Array {
    const out = new Uint8Array(Math.ceil(this.bits.length / 8));
    for (let i = 0; i < this.bits.length; i++) {
      if (this.bits[i]) out[i >> 3] = (out[i >> 3] as number) | (0x80 >> (i & 7));
    }
    return out;
  }
}

/**
 * Mode indicator, length, payload, terminator, then the two pad bytes the
 * standard names, alternating until the block is full.
 */
function encodeData(bytes: Uint8Array, version: number, level: EcLevel): Uint8Array {
  const spec = SPECS[level][version - 1] as Spec;
  const total = totalData(spec);
  const bits = new Bits();

  bits.push(0b0100, 4); // byte mode
  bits.push(bytes.length, version >= 10 ? 16 : 8);
  for (const b of bytes) bits.push(b, 8);

  // Terminator, up to four bits, then round up to a whole codeword.
  const capacityBits = total * 8;
  for (let i = 0; i < 4 && bits.length < capacityBits; i++) bits.bits.push(0);
  while (bits.length % 8 !== 0) bits.bits.push(0);

  const words = Array.from(bits.toCodewords());
  // 0xEC and 0x11 are specified, not arbitrary. They alternate so a decoder can
  // see at a glance that the tail is padding.
  for (let i = 0; words.length < total; i++) words.push(i % 2 === 0 ? 0xec : 0x11);
  return new Uint8Array(words);
}

/**
 * Split into blocks, compute each block's error correction, then interleave.
 *
 * Interleaving is the whole point of the block structure: a scratch across the
 * code damages consecutive modules, and consecutive modules belong to different
 * blocks, so the damage is spread thinly enough for each block to repair itself.
 */
function interleave(data: Uint8Array, version: number, level: EcLevel): Uint8Array {
  const spec = SPECS[level][version - 1] as Spec;
  const blocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];

  let at = 0;
  const take = (count: number, length: number) => {
    for (let i = 0; i < count; i++) {
      const block = data.subarray(at, at + length);
      at += length;
      blocks.push(block);
      ecBlocks.push(remainder(block, spec.ec));
    }
  };
  take(spec.blocks1, spec.data1);
  take(spec.blocks2, spec.data2);

  const out: number[] = [];
  const longest = Math.max(spec.data1, spec.data2);
  for (let i = 0; i < longest; i++) {
    for (const block of blocks) if (i < block.length) out.push(block[i] as number);
  }
  for (let i = 0; i < spec.ec; i++) {
    for (const block of ecBlocks) out.push(block[i] as number);
  }
  return new Uint8Array(out);
}

/* ----------------------------------------------------------------- matrix */

type Grid = Int8Array[];

/** -1 is free, 0 and 1 are placed modules. Function patterns are marked so the
 *  data placement and the masking both know to leave them alone. */
function blank(n: number): Grid {
  return Array.from({ length: n }, () => new Int8Array(n).fill(-1));
}

function placeFinder(grid: Grid, reserved: boolean[][], row: number, col: number): void {
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const y = row + r;
      const x = col + c;
      if (y < 0 || y >= grid.length || x < 0 || x >= grid.length) continue;
      const inRing = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      const dark =
        inRing &&
        ((r === 0 || r === 6 || c === 0 || c === 6) ||
          (r >= 2 && r <= 4 && c >= 2 && c <= 4));
      (grid[y] as Int8Array)[x] = dark ? 1 : 0;
      (reserved[y] as boolean[])[x] = true;
    }
  }
}

function placeFunctions(grid: Grid, version: number): boolean[][] {
  const n = grid.length;
  const reserved: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));

  placeFinder(grid, reserved, 0, 0);
  placeFinder(grid, reserved, 0, n - 7);
  placeFinder(grid, reserved, n - 7, 0);

  // Timing patterns, the alternating row and column that tell a decoder the
  // module pitch.
  for (let i = 8; i < n - 8; i++) {
    const dark = i % 2 === 0 ? 1 : 0;
    (grid[6] as Int8Array)[i] = dark;
    (reserved[6] as boolean[])[i] = true;
    (grid[i] as Int8Array)[6] = dark;
    (reserved[i] as boolean[])[6] = true;
  }

  for (const row of ALIGNMENT[version - 1] as number[]) {
    for (const col of ALIGNMENT[version - 1] as number[]) {
      // The three corners already carry finders, so alignment skips them.
      if ((row === 6 && col === 6) || (row === 6 && col === n - 7) || (row === n - 7 && col === 6)) {
        continue;
      }
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1 ? 1 : 0;
          (grid[row + r] as Int8Array)[col + c] = dark;
          (reserved[row + r] as boolean[])[col + c] = true;
        }
      }
    }
  }

  // The dark module. Always set, always here, and there is no reason for it
  // beyond the standard saying so.
  (grid[n - 8] as Int8Array)[8] = 1;
  (reserved[n - 8] as boolean[])[8] = true;

  // Reserve the format areas; the bits go in once a mask is chosen.
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      (reserved[8] as boolean[])[i] = true;
      (reserved[i] as boolean[])[8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    (reserved[8] as boolean[])[n - 1 - i] = true;
    (reserved[n - 1 - i] as boolean[])[8] = true;
  }

  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = ((bits >> i) & 1) as 0 | 1;
      const r = Math.floor(i / 3);
      const c = (i % 3) + n - 11;
      (grid[r] as Int8Array)[c] = bit;
      (reserved[r] as boolean[])[c] = true;
      (grid[c] as Int8Array)[r] = bit;
      (reserved[c] as boolean[])[r] = true;
    }
  }

  return reserved;
}

/** 18-bit BCH(18,6). The generator is 0x1F25, from the standard. */
export function versionBits(version: number): number {
  // Six iterations, not twelve: the dividend is 18 bits and the generator is
  // 13, so only the top six bits get reduced. Running it twelve times shifts
  // the generator by a negative amount, which in JavaScript wraps around and
  // corrupts the result rather than throwing.
  let rest = version << 12;
  for (let i = 0; i < 6; i++) {
    if (rest & (1 << (17 - i))) rest ^= 0x1f25 << (5 - i);
  }
  return (version << 12) | rest;
}

/** 15-bit BCH(15,5), then XOR with the specified mask so an all-zero format
 *  cannot look like a valid one. */
export function formatBits(level: EcLevel, mask: number): number {
  const data = (LEVEL_BITS[level] << 3) | mask;
  let rest = data << 10;
  for (let i = 0; i < 5; i++) {
    if (rest & (1 << (14 - i))) rest ^= 0x537 << (4 - i);
  }
  return ((data << 10) | rest) ^ 0x5412;
}

function placeFormat(grid: Grid, level: EcLevel, mask: number): void {
  const n = grid.length;
  const bits = formatBits(level, mask);
  /* The bit order here is the standard's and it is not symmetric, so it reads
     as arbitrary. The first copy runs up column 8 and along row 8; the second
     runs along row 8 from the right and down column 8 from the bottom. Getting
     the two axes the wrong way round produces a code that looks perfect and
     that no decoder will read, because the format tells the decoder which mask
     to undo. */
  for (let i = 0; i < 15; i++) {
    const bit = ((bits >> i) & 1) as 0 | 1;

    if (i < 6) (grid[i] as Int8Array)[8] = bit;
    else if (i === 6) (grid[7] as Int8Array)[8] = bit;
    else if (i === 7) (grid[8] as Int8Array)[8] = bit;
    else if (i === 8) (grid[8] as Int8Array)[7] = bit;
    else (grid[8] as Int8Array)[14 - i] = bit;

    if (i < 8) (grid[8] as Int8Array)[n - 1 - i] = bit;
    else (grid[n - 15 + i] as Int8Array)[8] = bit;
  }
}

/**
 * Lay the codewords into the free modules.
 *
 * Two columns at a time, right to left, alternating upwards and downwards, and
 * column 6 is skipped entirely because it is the vertical timing pattern.
 */
function placeData(grid: Grid, reserved: boolean[][], words: Uint8Array): void {
  const n = grid.length;
  let bit = 0;
  let upward = true;

  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const row = upward ? n - 1 - step : step;
      for (const col of [right, right - 1]) {
        if ((reserved[row] as boolean[])[col]) continue;
        const byte = words[bit >> 3] ?? 0;
        (grid[row] as Int8Array)[col] = ((byte >> (7 - (bit & 7))) & 1) as 0 | 1;
        bit += 1;
      }
    }
    upward = !upward;
  }
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/**
 * The four penalty rules, scored so the least patterned mask wins.
 *
 * Masking exists because a decoder finds the code by its patterns, so large
 * plain areas and anything that mimics a finder make it harder to lock on. The
 * weights are specified.
 */
export function penalty(grid: Grid): number {
  const n = grid.length;
  let score = 0;

  const runScore = (line: number[]) => {
    let total = 0;
    let run = 1;
    for (let i = 1; i < n; i++) {
      if (line[i] === line[i - 1]) {
        run += 1;
      } else {
        if (run >= 5) total += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) total += 3 + (run - 5);
    return total;
  };

  const FINDER_LIKE = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const hasFinderLike = (line: number[], at: number) =>
    FINDER_LIKE.every((v, k) => line[at + k] === v);

  for (let i = 0; i < n; i++) {
    const row: number[] = [];
    const col: number[] = [];
    for (let j = 0; j < n; j++) {
      row.push((grid[i] as Int8Array)[j] as number);
      col.push((grid[j] as Int8Array)[i] as number);
    }
    score += runScore(row) + runScore(col);
    for (let j = 0; j + 11 <= n; j++) {
      // Both directions, since the 1:1:3:1:1 with four light modules beside it
      // is confusable with a finder whichever way round it sits.
      if (hasFinderLike(row, j) || hasFinderLike([...row].reverse(), j)) score += 40;
      if (hasFinderLike(col, j) || hasFinderLike([...col].reverse(), j)) score += 40;
    }
  }

  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = (grid[r] as Int8Array)[c];
      if (
        v === (grid[r] as Int8Array)[c + 1] &&
        v === (grid[r + 1] as Int8Array)[c] &&
        v === (grid[r + 1] as Int8Array)[c + 1]
      ) {
        score += 3;
      }
    }
  }

  let dark = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if ((grid[r] as Int8Array)[c] === 1) dark++;
  const percent = (dark * 100) / (n * n);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;

  return score;
}

export interface QrCode {
  version: number;
  level: EcLevel;
  mask: number;
  /** Row-major, true where the module is dark. */
  modules: boolean[][];
}

/**
 * Encode `text` as a QR code, choosing the smallest version that fits.
 *
 * Throws rather than truncating. A QR that silently dropped the tail of a URL
 * would scan perfectly and go to the wrong place, which is worse than an error.
 */
export function encodeQr(text: string, level: EcLevel = "L"): QrCode {
  const bytes = new TextEncoder().encode(text);
  const version = smallestVersion(bytes.length, level);
  if (!version) {
    throw new Error(
      `${bytes.length} bytes will not fit a version ${MAX_VERSION} code at level ${level}.`,
    );
  }

  const words = interleave(encodeData(bytes, version, level), version, level);
  const n = size(version);

  let best: { grid: Grid; mask: number; score: number } | null = null;
  for (let mask = 0; mask < 8; mask++) {
    const grid = blank(n);
    const reserved = placeFunctions(grid, version);
    placeData(grid, reserved, words);
    const fn = MASKS[mask] as (r: number, c: number) => boolean;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!(reserved[r] as boolean[])[c] && fn(r, c)) {
          (grid[r] as Int8Array)[c] = ((grid[r] as Int8Array)[c] === 1 ? 0 : 1) as 0 | 1;
        }
      }
    }
    placeFormat(grid, level, mask);
    const score = penalty(grid);
    if (!best || score < best.score) best = { grid, mask, score };
  }

  const chosen = best as { grid: Grid; mask: number; score: number };
  return {
    version,
    level,
    mask: chosen.mask,
    modules: chosen.grid.map((row) => Array.from(row, (v) => v === 1)),
  };
}
