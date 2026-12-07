import type { Range, XY } from '../contracts';

/**
 * Every finite binary64 coordinate is an integer multiple of 2^-1074 m.
 * Keep that integer so a near-collinear edge or a translated polygon has the
 * same topology as the supplied metric geometry. No second snap is applied.
 */
export const METRE = 1n << 1074n;
export const SQUARE_METRE = METRE * METRE;
const bits = new DataView(new ArrayBuffer(8));
const fractionMask = (1n << 52n) - 1n;

export interface Point {
  readonly x: bigint;
  readonly y: bigint;
}

export interface Ratio {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export function units(value: number): bigint {
  bits.setFloat64(0, value);
  const binary = bits.getBigUint64(0);
  const exponent = Number((binary >> 52n) & 0x7ffn);
  const fraction = binary & fractionMask;
  const magnitude = exponent === 0 ? fraction : ((1n << 52n) | fraction) << BigInt(exponent - 1);
  return binary >> 63n ? -magnitude : magnitude;
}

export function point(p: XY): Point {
  return { x: units(p.x), y: units(p.y) };
}

export function equal(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

export function delta(a: Point, b: Point): Point {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function dot(a: Point, b: Point): bigint {
  return a.x * b.x + a.y * b.y;
}

export function cross(a: Point, b: Point): bigint {
  return a.x * b.y - a.y * b.x;
}

export function orientation(a: Point, b: Point, c: Point): bigint {
  return cross(delta(b, a), delta(c, a));
}

export function compareRatios(a: Ratio, b: Ratio): bigint {
  return a.numerator * b.denominator - b.numerator * a.denominator;
}

function integerSqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let root = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  while (true) {
    const next = (root + n / root) >> 1n;
    if (next >= root) return root;
    root = next;
  }
}

/** Enclose an exact rational value, or its square root, in adjacent binary64 values. */
function bounds(numerator: bigint, denominator: bigint, squareRoot: boolean): Range {
  if (numerator === 0n) return { min: 0, max: 0 };
  let exponent = numerator.toString(2).length - denominator.toString(2).length;
  const belowPower = exponent >= 0
    ? numerator < denominator << BigInt(exponent)
    : numerator << BigInt(-exponent) < denominator;
  if (belowPower) exponent--;
  if (squareRoot) exponent = Math.floor(exponent / 2);
  const stepExponent = Math.max(-1074, exponent - 52);
  const shift = stepExponent * (squareRoot ? 2 : 1);
  const n = shift < 0 ? numerator << BigInt(-shift) : numerator;
  const d = shift > 0 ? denominator << BigInt(shift) : denominator;
  const q = squareRoot ? integerSqrt(n / d) : n / d;
  const representable = (squareRoot ? q * q : q) * d === n;
  const step = 2 ** stepExponent;
  return { min: Number(q) * step, max: Number(representable ? q : q + 1n) * step };
}

export function rationalBounds(numerator: bigint, denominator: bigint): Range {
  if (numerator >= 0n) return bounds(numerator, denominator, false);
  const positive = bounds(-numerator, denominator, false);
  return { min: -positive.max, max: -positive.min };
}

export function areaBounds(area2: bigint): Range {
  return rationalBounds(area2, 2n * SQUARE_METRE);
}

export function distanceBounds(squared: Ratio, sign = 1): Range {
  const positive = bounds(squared.numerator, squared.denominator * SQUARE_METRE, true);
  return sign < 0 ? { min: -positive.max, max: -positive.min } : positive;
}

export function finiteRange(r: Range, min = -Infinity): boolean {
  return r != null && Number.isFinite(r.min) && Number.isFinite(r.max) && min <= r.min && r.min <= r.max;
}

export function exactSum(a: Range, b: Range, multiplier = 1n): Range {
  return {
    min: rationalBounds(units(a.min) + multiplier * units(b.min), METRE).min,
    max: rationalBounds(units(a.max) + multiplier * units(b.max), METRE).max,
  };
}

export function exactScale(r: Range, numerator: number, denominator = 1): Range {
  const num = BigInt(numerator);
  const den = BigInt(denominator) * METRE;
  return {
    min: rationalBounds(units(r.min) * num, den).min,
    max: rationalBounds(units(r.max) * num, den).max,
  };
}
