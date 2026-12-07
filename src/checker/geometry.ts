import type { XYMultiPolygon, XYRing, XYSegment } from '../contracts';
import {
  compareRatios, cross, delta, dot, equal, orientation, point,
  type Point, type Ratio,
} from './exact';

export class GeometryError extends Error {}

export interface Edge {
  readonly a: Point;
  readonly b: Point;
}

interface Box {
  readonly x0: bigint;
  readonly y0: bigint;
  readonly x1: bigint;
  readonly y1: bigint;
}

export interface Polygon {
  readonly outer: readonly Point[];
  readonly holes: readonly (readonly Point[])[];
  readonly edges: readonly Edge[];
  readonly area2: bigint;
  readonly box: Box;
}

export type Region = readonly Polygon[];

const min = (a: bigint, b: bigint) => a < b ? a : b;
const max = (a: bigint, b: bigint) => a > b ? a : b;
const sign = (n: bigint) => n < 0n ? -1 : n > 0n ? 1 : 0;

function box(a: Point, b: Point): Box {
  return { x0: min(a.x, b.x), y0: min(a.y, b.y), x1: max(a.x, b.x), y1: max(a.y, b.y) };
}

function boxesMeet(a: Box, b: Box): boolean {
  return a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
}

function ringEdges(ring: readonly Point[]): Edge[] {
  return ring.map((a, i) => ({ a, b: ring[(i + 1) % ring.length]! }));
}

function onSegment(p: Point, e: Edge): boolean {
  return orientation(e.a, e.b, p) === 0n && dot(delta(p, e.a), delta(p, e.b)) <= 0n;
}

interface Intersection {
  readonly proper: boolean;
  /** Ends of either edge lying on both edges. */
  readonly contacts: readonly Point[];
}

const noIntersection: Intersection = { proper: false, contacts: [] };

function intersection(a: Edge, b: Edge): Intersection {
  if (!boxesMeet(box(a.a, a.b), box(b.a, b.b))) return noIntersection;
  const ab0 = sign(orientation(a.a, a.b, b.a));
  const ab1 = sign(orientation(a.a, a.b, b.b));
  const ba0 = sign(orientation(b.a, b.b, a.a));
  const ba1 = sign(orientation(b.a, b.b, a.b));
  if (ab0 * ab1 < 0 && ba0 * ba1 < 0) return { proper: true, contacts: [] };
  const contacts = [];
  if (ab0 === 0 && onSegment(b.a, a)) contacts.push(b.a);
  if (ab1 === 0 && onSegment(b.b, a)) contacts.push(b.b);
  if (ba0 === 0 && onSegment(a.a, b)) contacts.push(a.a);
  if (ba1 === 0 && onSegment(a.b, b)) contacts.push(a.b);
  return { proper: false, contacts };
}

function signedArea2(ring: readonly Point[]): bigint {
  return ringEdges(ring).reduce((sum, { a, b }) => sum + cross(a, b), 0n);
}

function polygon(outer: readonly Point[], holes: readonly (readonly Point[])[] = []): Polygon {
  let bounds = box(outer[0]!, outer[0]!);
  for (const p of outer) {
    bounds = {
      x0: min(bounds.x0, p.x), y0: min(bounds.y0, p.y),
      x1: max(bounds.x1, p.x), y1: max(bounds.y1, p.y),
    };
  }
  const rings = [outer, ...holes];
  return {
    outer,
    holes,
    edges: rings.flatMap(ringEdges),
    area2: rings.reduce((sum, ring) => sum + signedArea2(ring), 0n),
    box: bounds,
  };
}

type Location = { readonly kind: 'inside' | 'outside' } | { readonly kind: 'boundary'; readonly edge: Edge };

/** Exact winding test with query coordinates expressed as 2*p, allowing midpoints. */
function locate2(x: bigint, y: bigint, poly: Polygon): Location {
  let winding = 0;
  for (const e of poly.edges) {
    const ax = 2n * e.a.x;
    const ay = 2n * e.a.y;
    const bx = 2n * e.b.x;
    const by = 2n * e.b.y;
    const turn = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (turn === 0n && min(ax, bx) <= x && x <= max(ax, bx) && min(ay, by) <= y && y <= max(ay, by)) {
      return { kind: 'boundary', edge: e };
    }
    if (ay <= y && by > y && turn > 0n) winding++;
    if (by <= y && ay > y && turn < 0n) winding--;
  }
  return { kind: winding === 0 ? 'outside' : 'inside' };
}

function readPoint(p: XYRing[number], path: string): Point {
  if (p == null || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
    throw new GeometryError(`non-finite-coordinate at ${path}`);
  }
  return point(p);
}

function readRing(input: XYRing, path: string, hole: boolean): Point[] {
  if (!Array.isArray(input) || input.length < 3) {
    throw new GeometryError(`too-few-vertices at ${path}`);
  }
  const ring = Array.from(input, (p, i) => readPoint(p, `${path}[${i}]`));
  if (equal(ring[0]!, ring[ring.length - 1]!)) {
    throw new GeometryError(`ring-closed-duplicate-vertex at ${path}`);
  }
  const edges = ringEdges(ring);
  for (const [i, e] of edges.entries()) {
    if (equal(e.a, e.b)) throw new GeometryError(`duplicate-consecutive-vertex at ${path}[${i}]`);
    const next = edges[(i + 1) % edges.length]!;
    if (orientation(e.a, e.b, next.b) === 0n && dot(delta(e.b, e.a), delta(next.b, next.a)) < 0n) {
      throw new GeometryError(`self-intersection at ${path}: adjacent edges backtrack`);
    }
    for (let j = i + 2; j < edges.length; j++) {
      if (i === 0 && j === edges.length - 1) continue;
      const hit = intersection(e, edges[j]!);
      if (hit.proper || hit.contacts.length > 0) {
        throw new GeometryError(`self-intersection at ${path}: edges ${i} and ${j} meet`);
      }
    }
  }
  const area2 = signedArea2(ring);
  if (area2 === 0n) throw new GeometryError(`zero-area-ring at ${path}`);
  if (hole ? area2 > 0n : area2 < 0n) throw new GeometryError(`wrong-orientation at ${path}`);
  return ring;
}

interface Relation {
  readonly aWithinB: boolean;
  readonly bWithinA: boolean;
  readonly overlap: boolean;
  readonly touch: boolean;
}

function boundarySides(edges: readonly Edge[], splits: readonly (readonly Point[])[], other: Polygon) {
  let inside = false;
  let leftOutside = false;
  let sharedInside = false;
  for (const [i, e] of edges.entries()) {
    const dir = delta(e.b, e.a);
    const sorted = [e.a, e.b, ...splits[i]!].sort((a, b) => sign(dot(delta(a, b), dir)));
    for (let j = 1; j < sorted.length; j++) {
      const a = sorted[j - 1]!;
      const b = sorted[j]!;
      if (equal(a, b)) continue;
      const location = locate2(a.x + b.x, a.y + b.y, other);
      if (location.kind === 'inside') {
        inside = true;
      } else if (location.kind === 'boundary' && dot(dir, delta(location.edge.b, location.edge.a)) > 0n) {
        sharedInside = true;
      } else {
        leftOutside = true;
      }
    }
  }
  return { inside, leftOutside, sharedInside };
}

/**
 * Filled-polygon relation. A proper crossing establishes positive-area overlap
 * and an escape in each direction. Otherwise intersections split each boundary
 * into runs whose midpoints classify the whole run. Filled land is always on
 * the left, including clockwise holes. Checking the reverse boundary catches a
 * completely swallowed hole even when the forward boundary never leaves land.
 */
export function relate(a: Polygon, b: Polygon): Relation {
  if (!boxesMeet(a.box, b.box)) return { aWithinB: false, bWithinA: false, overlap: false, touch: false };
  const aSplits: Point[][] = a.edges.map(() => []);
  const bSplits: Point[][] = b.edges.map(() => []);
  let touch = false;
  for (const [i, ea] of a.edges.entries()) {
    for (const [j, eb] of b.edges.entries()) {
      const hit = intersection(ea, eb);
      if (hit.proper) return { aWithinB: false, bWithinA: false, overlap: true, touch: true };
      if (hit.contacts.length > 0) {
        touch = true;
        aSplits[i]!.push(...hit.contacts);
        bSplits[j]!.push(...hit.contacts);
      }
    }
  }
  const ab = boundarySides(a.edges, aSplits, b);
  const ba = boundarySides(b.edges, bSplits, a);
  return {
    aWithinB: !ab.leftOutside && !ba.inside,
    bWithinA: !ba.leftOutside && !ab.inside,
    overlap: ab.inside || ba.inside || ab.sharedInside || ba.sharedInside,
    touch,
  };
}

export function readRegion(input: XYMultiPolygon, path: string, required = false): Region {
  if (!Array.isArray(input) || (required && input.length === 0)) {
    throw new GeometryError(`empty or malformed region at ${path}`);
  }
  const result: Polygon[] = [];
  for (const [i, p] of (input as XYMultiPolygon).entries()) {
    const name = `${path}[${i}]`;
    if (p == null || !Array.isArray(p.holes)) throw new GeometryError(`malformed polygon at ${name}`);
    const outer = readRing(p.outer, `${name}.outer`, false);
    const outerOnly = polygon(outer);
    const filledHoles: Polygon[] = [];
    const holes = Array.from(p.holes, (h, j) => {
      const hole = readRing(h, `${name}.holes[${j}]`, true);
      const filled = polygon([...hole].reverse());
      const placement = relate(filled, outerOnly);
      if (!placement.aWithinB || placement.touch) {
        throw new GeometryError(`hole-outside-outer at ${name}.holes[${j}]: hole must be strictly inside`);
      }
      if (filledHoles.some((previous) => {
        const relation = relate(previous, filled);
        return relation.overlap || relation.touch;
      })) {
        throw new GeometryError(`holes-overlap at ${name}.holes[${j}]`);
      }
      filledHoles.push(filled);
      return hole;
    });
    const poly = polygon(outer, holes);
    for (const previous of result) {
      const relation = relate(previous, poly);
      if (relation.overlap || relation.touch) throw new GeometryError(`multipolygon components are not disjoint at ${name}`);
    }
    result.push(poly);
  }
  return result;
}

export function readSegment(input: XYSegment, path: string): Edge {
  if (input == null) throw new GeometryError(`road-alignment-unsupported at ${path}: no segment`);
  const a = readPoint(input.a, `${path}.a`);
  const b = readPoint(input.b, `${path}.b`);
  if (equal(a, b)) throw new GeometryError(`road-alignment-unsupported at ${path}: coincident endpoints`);
  return { a, b };
}

export function within(inner: Region, outer: Region): boolean {
  return inner.every((p) => outer.some((q) => p === q || relate(p, q).aWithinB));
}

export function overlaps(a: Region, b: Region): boolean {
  return a.some((p) => b.some((q) => p === q || relate(p, q).overlap));
}

/** Union for disjoint or nested polygons, including differently partitioned boundaries. */
export function nestedUnion(polygons: Region): Region | null {
  const maximal: Polygon[] = [];
  for (const p of polygons) {
    let contained = false;
    const covered = new Set<Polygon>();
    for (const q of maximal) {
      const relation = relate(p, q);
      if (relation.aWithinB) {
        contained = true;
        break;
      }
      if (relation.bWithinA) covered.add(q);
    }
    if (contained) continue;
    for (const q of covered) maximal.splice(maximal.indexOf(q), 1);
    maximal.push(p);
  }
  for (const [i, p] of maximal.entries()) {
    for (let j = 0; j < i; j++) {
      if (relate(p, maximal[j]!).overlap) return null;
    }
  }
  return maximal;
}

export function area2(region: Region): bigint {
  return region.reduce((sum, p) => sum + p.area2, 0n);
}

const zero: Ratio = { numerator: 0n, denominator: 1n };

export function lineSquaredDistance(p: Point, edge: Edge): Ratio {
  const turn = orientation(edge.a, edge.b, p);
  const along = delta(edge.b, edge.a);
  return { numerator: turn * turn, denominator: dot(along, along) };
}

export function footWithin(p: Point, edge: Edge): boolean {
  const along = delta(edge.b, edge.a);
  const projection = dot(delta(p, edge.a), along);
  return projection >= 0n && projection <= dot(along, along);
}

function pointDistance(p: Point, edge: Edge): Ratio {
  const along = delta(edge.b, edge.a);
  const pa = delta(p, edge.a);
  const projection = dot(pa, along);
  if (projection <= 0n) return { numerator: dot(pa, pa), denominator: 1n };
  if (projection >= dot(along, along)) {
    const pb = delta(p, edge.b);
    return { numerator: dot(pb, pb), denominator: 1n };
  }
  return lineSquaredDistance(p, edge);
}

function edgeDistance(a: Edge, b: Edge): Ratio {
  const hit = intersection(a, b);
  if (hit.proper || hit.contacts.length > 0) return zero;
  return [pointDistance(a.a, b), pointDistance(a.b, b), pointDistance(b.a, a), pointDistance(b.b, a)]
    .reduce((best, r) => compareRatios(r, best) < 0n ? r : best);
}

export function boundaryDistance(region: Region, boundary: readonly Edge[]): Ratio | null {
  let closest: Ratio | null = null;
  for (const p of region) {
    for (const a of p.edges) {
      for (const b of boundary) {
        const distance = edgeDistance(a, b);
        if (distance.numerator === 0n) return zero;
        if (closest === null || compareRatios(distance, closest) < 0n) closest = distance;
      }
    }
  }
  return closest;
}

export function rectangle(x0: bigint, y0: bigint, x1: bigint, y1: bigint): Polygon {
  return polygon([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
}

export function rectangularBounds(p: Polygon): Box | null {
  if (p.holes.length > 0) return null;
  const b = p.box;
  return p.area2 === 2n * (b.x1 - b.x0) * (b.y1 - b.y0) ? b : null;
}

export function rectangularRing(b: Box, width: bigint): Polygon {
  const outer = rectangle(b.x0 - width, b.y0 - width, b.x1 + width, b.y1 + width);
  const hole = rectangle(b.x0, b.y0, b.x1, b.y1);
  return polygon(outer.outer, [[...hole.outer].reverse()]);
}

export function hasCommonSpan(a: Edge, b: Edge): boolean {
  const hit = intersection(a, b);
  return hit.contacts.length > 1 && hit.contacts.some((p) => !equal(p, hit.contacts[0]!));
}
