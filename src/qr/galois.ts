/**
 * Arithmetic in GF(256), which is what Reed-Solomon runs on.
 *
 * A QR code's error correction is Reed-Solomon over the field of 256 elements,
 * so every byte is treated as a polynomial coefficient and multiplied modulo an
 * irreducible polynomial. The one QR specifies is 0x11D.
 *
 * Multiplication is done through logarithms, because in a finite field every
 * non-zero element is a power of a generator, and 2 is a generator here. So
 * `a * b` is `antilog(log(a) + log(b))`, and a 256-entry table turns a loop into
 * two lookups and an add. Both tables are built once, at module load, from the
 * same doubling that defines the field.
 *
 * This is a well-specified piece of maths rather than a design decision, so the
 * comments here are about which choices belong to QR and which belong to the
 * field. The field is standard; 0x11D and "2 is the generator" are QR's.
 */

/** The field polynomial QR uses: x^8 + x^4 + x^3 + x^2 + 1. */
const PRIME = 0x11d;

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);

{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    // Doubling past the top bit wraps back into the field.
    if (x & 0x100) x ^= PRIME;
  }
  // The top half repeats the bottom, so a sum of two logs never needs a modulo.
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255] as number;
}

export function mul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[(LOG[a] as number) + (LOG[b] as number)] as number;
}

/**
 * Multiply two polynomials, coefficients highest power first.
 *
 * Addition in this field is XOR, which is why the accumulate below has no
 * carry and cannot overflow.
 */
export function polyMul(a: number[], b: number[]): number[] {
  const out = new Array<number>(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      out[i + j] = (out[i + j] as number) ^ mul(a[i] as number, b[j] as number);
    }
  }
  return out;
}

/**
 * The generator polynomial for `degree` error correction codewords.
 *
 * It is the product of (x - 2^0)(x - 2^1)...(x - 2^(degree-1)). Building it
 * rather than tabulating it means there is no table to mistype, and the
 * multiplication it is built from is already tested.
 */
export function generator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) poly = polyMul(poly, [1, EXP[i] as number]);
  return poly;
}

/**
 * The Reed-Solomon codewords for a block: the remainder of the data polynomial
 * divided by the generator, which is exactly what the receiver checks against.
 */
export function remainder(data: Uint8Array, degree: number): Uint8Array {
  const gen = generator(degree);
  const buffer = new Uint8Array(data.length + degree);
  buffer.set(data);
  for (let i = 0; i < data.length; i++) {
    const factor = buffer[i] as number;
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j++) {
      buffer[i + j] = (buffer[i + j] as number) ^ mul(gen[j] as number, factor);
    }
  }
  return buffer.subarray(data.length);
}
