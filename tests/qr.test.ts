/**
 * The QR encoder.
 *
 * A wrong QR encoder does not throw. It produces a neat square that no camera
 * will read, and every structural test you can write in Node passes on it. Both
 * bugs this had were exactly that shape: the format bits went in with row and
 * column swapped, and the version BCH loop ran twelve times instead of six.
 * Nothing here caught either. Chrome's own `BarcodeDetector` caught both, in one
 * run, on all twenty-four version and level combinations.
 *
 * So the real oracle is an independent decoder in a browser, and it was run
 * before any of the numbers below were written down. What this file does is stop
 * a verified encoder from drifting: the golden case pins a known-good matrix,
 * and the rest check the arithmetic and the structure that a future change is
 * most likely to break.
 *
 * If the golden case ever fails, do not update the number. Re-run the round trip
 * against a real decoder first, because the number is only worth anything
 * because a decoder agreed with it once.
 */

import { describe, expect, it } from "vitest";
import { generator, mul, remainder } from "../src/qr/galois.js";
import { capacity, encodeQr, formatBits, smallestVersion, versionBits } from "../src/qr/qr.js";

describe("the field", () => {
  it("multiplies the way a field must", () => {
    expect(mul(0, 123)).toBe(0);
    expect(mul(123, 0)).toBe(0);
    expect(mul(1, 123)).toBe(123);
    for (const [a, b] of [[2, 3], [17, 200], [255, 255], [8, 32]] as const) {
      expect(mul(a, b), `${a}·${b}`).toBe(mul(b, a));
    }
  });

  it("builds a generator of the right shape", () => {
    for (const degree of [7, 10, 13, 18, 24, 30]) {
      const g = generator(degree);
      expect(g.length, `degree ${degree}`).toBe(degree + 1);
      expect(g[0], `degree ${degree} is monic`).toBe(1);
    }
  });

  it("produces a codeword that divides cleanly, which is the whole point", () => {
    // A Reed-Solomon codeword is data followed by its own remainder, and
    // dividing that by the same generator must give zero. This is the defining
    // property, so it checks the arithmetic without a table to mistype.
    const data = new Uint8Array([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236]);
    const ec = remainder(data, 10);
    const codeword = new Uint8Array([...data, ...ec]);
    expect(Array.from(remainder(codeword, 10))).toEqual(new Array(10).fill(0));
  });
});

describe("the published tables", () => {
  it("agrees with the standard on byte-mode capacity", () => {
    // Straight out of ISO/IEC 18004 table 7. If the block structure above is
    // mistyped, this is where it shows, and it shows as a number rather than as
    // a code nobody can scan.
    const L = [17, 32, 53, 78, 106, 134, 154, 192, 230, 271, 321, 367];
    const M = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287];
    for (let v = 1; v <= 12; v++) {
      expect(capacity(v, "L"), `v${v} L`).toBe(L[v - 1]);
      expect(capacity(v, "M"), `v${v} M`).toBe(M[v - 1]);
    }
  });

  it("picks the smallest version that fits", () => {
    expect(smallestVersion(17, "L")).toBe(1);
    expect(smallestVersion(18, "L")).toBe(2);
    expect(smallestVersion(230, "L")).toBe(9);
    expect(smallestVersion(231, "L")).toBe(10);
    expect(smallestVersion(368, "L")).toBeNull();
  });

  it("computes the version information the standard lists", () => {
    // The bug here ran the division twelve times instead of six, which shifts
    // the generator by a negative amount. JavaScript wraps that around rather
    // than throwing, so it produced a plausible wrong answer.
    expect(versionBits(7)).toBe(0x07c94);
    expect(versionBits(8)).toBe(0x085bc);
    expect(versionBits(9)).toBe(0x09a99);
    expect(versionBits(10)).toBe(0x0a4d3);
  });

  it("computes the format information the standard lists", () => {
    const L = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976];
    const M = [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0];
    for (let mask = 0; mask < 8; mask++) {
      expect(formatBits("L", mask), `L mask ${mask}`).toBe(L[mask]);
      expect(formatBits("M", mask), `M mask ${mask}`).toBe(M[mask]);
    }
  });
});

describe("the matrix", () => {
  const code = encodeQr("https://arsalanrc.github.io/rally/#j=r2o1abc.AAQ", "L");

  it("is the size the version says", () => {
    expect(code.version).toBe(3);
    expect(code.modules.length).toBe(3 * 4 + 17);
    expect(code.modules.every((row) => row.length === code.modules.length)).toBe(true);
  });

  it("has a finder in three corners and not the fourth", () => {
    // The whole 7 by 7, not a diagonal sample. Three modules on a diagonal is
    // a pattern ordinary data hits by chance, and the first version of this
    // test failed for exactly that reason rather than for a real fault.
    const PATTERN = [
      "#######",
      "#.....#",
      "#.###.#",
      "#.###.#",
      "#.###.#",
      "#.....#",
      "#######",
    ];
    const n = code.modules.length;
    const isFinder = (top: number, left: number) =>
      PATTERN.every((row, r) =>
        [...row].every((ch, c) => (code.modules[top + r] as boolean[])[left + c] === (ch === "#")),
      );
    expect(isFinder(0, 0), "top left").toBe(true);
    expect(isFinder(0, n - 7), "top right").toBe(true);
    expect(isFinder(n - 7, 0), "bottom left").toBe(true);
    // The fourth corner is data. A finder there would mean the corners had been
    // placed by mirroring rather than by position, which is a real mistake and
    // one that still produces a square that looks right.
    expect(isFinder(n - 7, n - 7), "bottom right").toBe(false);
  });

  it("alternates along the timing patterns", () => {
    const n = code.modules.length;
    for (let i = 8; i < n - 8; i++) {
      expect((code.modules[6] as boolean[])[i], `row 6 at ${i}`).toBe(i % 2 === 0);
      expect((code.modules[i] as boolean[])[6], `col 6 at ${i}`).toBe(i % 2 === 0);
    }
  });

  it("sets the dark module", () => {
    const n = code.modules.length;
    expect((code.modules[n - 8] as boolean[])[8]).toBe(true);
  });

  it("matches the matrix a real decoder read", () => {
    // Pinned after Chrome's BarcodeDetector decoded this exact input. The mask
    // is part of it: mask choice is a scoring decision, so a change to the
    // penalty rules would move it and produce a different, still-valid code.
    // That is worth noticing rather than absorbing.
    let hash = 0x811c9dc5;
    for (const row of code.modules) {
      for (const module of row) {
        hash ^= module ? 1 : 0;
        hash = Math.imul(hash, 0x01000193);
      }
    }
    expect(code.mask).toBe(3);
    expect((hash >>> 0).toString(16)).toBe("f91541ed");
  });
});

describe("what it refuses", () => {
  it("throws rather than truncating a URL that will not fit", () => {
    // A truncated QR scans perfectly and goes somewhere else, which is worse
    // than an error by a long way.
    expect(() => encodeQr("x".repeat(368), "L")).toThrow(/will not fit/);
  });

  it("holds a real rally link comfortably", () => {
    const link = `https://arsalanrc.github.io/rally/#j=${"a".repeat(180)}`;
    const code = encodeQr(link, "L");
    expect(code.version).toBeLessThanOrEqual(10);
  });
});
