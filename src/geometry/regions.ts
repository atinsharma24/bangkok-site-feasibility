import {
  ClipType, Clipper64, EndType, FillRule, JoinType, PolyTree64, inflatePaths,
  type Path64, type Paths64, type Point64, type PolyPath64,
} from 'clipper2-ts';
import type { XYMultiPolygon, XYPolygon } from '../contracts/coords';
import { toMetres, toMm } from './projection';
import {
  canonicalRing, comparePoint, compareRing, hasSelfIntersection, orient, ringsOverlap, signedArea2, strictlyEncloses,
  type PolygonMm,
} from './topology';

export const ARC_TOLERANCE_MM = 5;
// Allow for cap chords, input and mask/offset snapping, and repeated grid
// intersections. This is a computational clearance, not a survey tolerance or
// a bound on degeneracy/topology changes in arbitrary Boolean operations.
export const COMPUTATIONAL_MARGIN_MM = 32;

export function polygonToMm(polygon: XYPolygon): PolygonMm {
  return { outer: polygon.outer.map(toMm), holes: polygon.holes.map(ring => ring.map(toMm)) };
}

export function toMetricRegion(polygons: readonly PolygonMm[]): XYMultiPolygon {
  return polygons.map(({ outer, holes }) => ({ outer: outer.map(toMetres), holes: holes.map(hole => hole.map(toMetres)) }));
}

function flatten(polygons: readonly PolygonMm[]): Paths64 {
  return polygons.flatMap(({ outer, holes }) => [outer, ...holes]);
}

function isSimple(ring: Path64): boolean {
  return ring.length >= 3 && signedArea2(ring) !== 0n && !hasSelfIntersection(ring);
}

export interface ClippedRegion {
  readonly polygons: PolygonMm[];
  readonly discarded: boolean;
}

export function clipRegion(
  type: ClipType.Difference | ClipType.Intersection,
  subject: readonly PolygonMm[],
  clip: readonly PolygonMm[],
): ClippedRegion {
  if (subject.length === 0) return { polygons: [], discarded: false };
  if (clip.length === 0) return { polygons: type === ClipType.Difference ? [...subject] : [], discarded: false };
  const kernel = new Clipper64();
  kernel.preserveCollinear = false;
  kernel.addSubject(flatten(subject));
  kernel.addClip(flatten(clip));
  const tree = new PolyTree64();
  if (!kernel.execute(type, FillRule.NonZero, tree)) throw new Error('Integer polygon clipping failed.');

  const polygons: PolygonMm[] = [];
  let discarded = false;
  function visit(shell: PolyPath64): void {
    const outer = shell.poly!;
    const holes: Path64[] = [];
    for (let i = 0; i < shell.count; i++) holes.push(shell.child(i).poly!);
    if (isSimple(outer) && holes.every((hole, i) => isSimple(hole) && strictlyEncloses(outer, hole)
      && holes.slice(0, i).every(other => !ringsOverlap(other, hole)))) {
      polygons.push({ outer: canonicalRing(outer, true), holes: holes.map(hole => canonicalRing(hole, false)).sort(compareRing) });
    } else {
      // Keep the contract's strict hole topology. In particular, never fill
      // an exclusion merely because a snapped intersection produced tangency.
      discarded = true;
    }
    for (let i = 0; i < shell.count; i++) {
      const hole = shell.child(i);
      for (let j = 0; j < hole.count; j++) visit(hole.child(j));
    }
  }
  for (let i = 0; i < tree.count; i++) visit(tree.child(i));
  polygons.sort((a, b) => compareRing(a.outer, b.outer));
  return { polygons, discarded };
}

function convexHull(points: Path64): Path64 {
  const sorted = [...points].sort(comparePoint);
  const half = (ordered: Path64) => {
    const hull: Path64 = [];
    for (const p of ordered) {
      while (hull.length >= 2 && orient(hull[hull.length - 2]!, hull[hull.length - 1]!, p) <= 0) hull.pop();
      hull.push(p);
    }
    hull.pop();
    return hull;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** Padded finite segment exclusion. Convexification can only enlarge the removed region. */
export function finiteCapsule(a: Point64, b: Point64, clearanceMm: number): PolygonMm {
  const radius = Math.ceil(clearanceMm) + COMPUTATIONAL_MARGIN_MM;
  if (comparePoint(a, b) === 0 || !(clearanceMm > 0) || !Number.isSafeInteger(radius)) {
    throw new RangeError('Capsules require distinct grid endpoints and positive finite clearance.');
  }
  const paths = inflatePaths([[a, b]], radius, JoinType.Round, EndType.Round, 2, ARC_TOLERANCE_MM);
  const hull = convexHull(paths.flat());
  // On the convex hull every supporting line must enclose disks around both
  // endpoints. This checks the actual snapped capsule, including short edges.
  const target = clearanceMm + (COMPUTATIONAL_MARGIN_MM - ARC_TOLERANCE_MM - 1);
  if (hull.length < 3 || hull.some((p, i) => {
    const q = hull[(i + 1) % hull.length]!;
    const minimum = target * Math.hypot(q.x - p.x, q.y - p.y);
    return Math.min(orient(p, q, a), orient(p, q, b)) < minimum;
  })) {
    throw new Error('Snapped capsule failed its clearance check.');
  }
  return { outer: hull, holes: [] };
}
