import type { Path64, Point64 } from 'clipper2-ts';

export interface PolygonMm {
  readonly outer: Path64;
  readonly holes: readonly Path64[];
}

export interface BoundsMm {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export function bounds(ring: readonly Point64[]): BoundsMm {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { x, y } of ring) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

export function comparePoint(a: Point64, b: Point64): number {
  return a.x - b.x || a.y - b.y;
}

export function compareRing(a: Path64, b: Path64): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const order = comparePoint(a[i]!, b[i]!);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

// Exact on the local integer grid. Each difference and product stays below 2^53.
export function orient(a: Point64, b: Point64, c: Point64): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

export function signedArea2(ring: Path64): bigint {
  let sum = 0n;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    sum += BigInt(a.x * b.y - a.y * b.x);
  }
  return sum;
}

export function areaM2(polygons: readonly PolygonMm[]): number {
  let sum = 0n;
  for (const { outer, holes } of polygons) {
    sum += signedArea2(outer);
    for (const hole of holes) sum += signedArea2(hole);
  }
  return Number(sum) / 2_000_000;
}

export function canonicalRing(ring: Path64, ccw: boolean): Path64 {
  const oriented = (signedArea2(ring) > 0n) === ccw ? ring : [...ring].reverse();
  let first = 0;
  for (let i = 1; i < oriented.length; i++) {
    if (comparePoint(oriented[i]!, oriented[first]!) < 0) first = i;
  }
  return [...oriented.slice(first), ...oriented.slice(0, first)];
}

function inBox(p: Point64, a: Point64, b: Point64): boolean {
  return p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x)
    && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);
}

export function segmentsMeet(a: Point64, b: Point64, c: Point64, d: Point64): boolean {
  if (Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.max(c.x, d.x) < Math.min(a.x, b.x)
    || Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)) return false;

  const cSide = orient(a, b, c);
  const dSide = orient(a, b, d);
  const aSide = orient(c, d, a);
  const bSide = orient(c, d, b);
  if (cSide === 0 && inBox(c, a, b)) return true;
  if (dSide === 0 && inBox(d, a, b)) return true;
  if (aSide === 0 && inBox(a, c, d)) return true;
  if (bSide === 0 && inBox(b, c, d)) return true;
  return ((cSide < 0 && dSide > 0) || (cSide > 0 && dSide < 0))
    && ((aSide < 0 && bSide > 0) || (aSide > 0 && bSide < 0));
}

export function hasSelfIntersection(ring: Path64): boolean {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const c = ring[(i + 2) % ring.length]!;
    // Adjacent collinear edges may continue straight, but may never backtrack.
    if (orient(a, b, c) === 0 && (inBox(c, a, b) || inBox(a, b, c))) return true;
    for (let j = i + 2; j < ring.length; j++) {
      if (i === 0 && j === ring.length - 1) continue;
      if (segmentsMeet(a, b, ring[j]!, ring[(j + 1) % ring.length]!)) return true;
    }
  }
  return false;
}

export function ringsMeet(a: Path64, b: Path64): boolean {
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      if (segmentsMeet(a[i]!, a[(i + 1) % a.length]!, b[j]!, b[(j + 1) % b.length]!)) return true;
    }
  }
  return false;
}

export function locate(point: Point64, ring: Path64): 'inside' | 'outside' | 'boundary' {
  let winding = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const side = orient(a, b, point);
    if (side === 0 && inBox(point, a, b)) return 'boundary';
    if (a.y <= point.y && b.y > point.y && side > 0) winding++;
    if (a.y > point.y && b.y <= point.y && side < 0) winding--;
  }
  return winding === 0 ? 'outside' : 'inside';
}

export function strictlyEncloses(outer: Path64, inner: Path64): boolean {
  return locate(inner[0]!, outer) === 'inside' && !ringsMeet(outer, inner);
}

export function ringsOverlap(a: Path64, b: Path64): boolean {
  return ringsMeet(a, b) || locate(a[0]!, b) === 'inside' || locate(b[0]!, a) === 'inside';
}

export function rectangle(box: BoundsMm): Path64 {
  const { minX, minY, maxX, maxY } = box;
  return [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }];
}

/** Rejects a crossing or swallowed hole, even when all rectangle corners are inside. */
export function containsRectangle(polygon: PolygonMm, box: BoundsMm): boolean {
  const candidate = rectangle(box);
  const whollyClearOfBoundary = (ring: Path64) => ring.every((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    if (Math.max(a.x, b.x) < box.minX || Math.min(a.x, b.x) > box.maxX
      || Math.max(a.y, b.y) < box.minY || Math.min(a.y, b.y) > box.maxY) return true;
    if (inBox(a, candidate[0]!, candidate[2]!) || inBox(b, candidate[0]!, candidate[2]!)) return false;
    return !candidate.some((c, j) => segmentsMeet(a, b, c, candidate[(j + 1) % 4]!));
  });
  return locate(candidate[0]!, polygon.outer) === 'inside' && whollyClearOfBoundary(polygon.outer)
    && polygon.holes.every(hole => locate(candidate[0]!, hole) === 'outside' && whollyClearOfBoundary(hole));
}
