import {
  ClipType, Clipper64, EndType, FillRule, JoinType, PolyTree64, inflatePaths,
  type Path64, type Paths64, type Point64, type PolyPath64,
} from 'clipper2-ts';
import type { XYMultiPolygon, XYPolygon } from '../contracts/coords';
import { toMetres, toMm } from './projection';
import {
  canonicalRing, comparePoint, compareRing, locate, orient, segmentsMeet, signedArea2,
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

interface RingEdge {
  readonly a: Point64;
  readonly b: Point64;
  readonly index: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

function sortedEdges(ring: Path64): RingEdge[] {
  return ring.map((a, index) => {
    const b = ring[(index + 1) % ring.length]!;
    return {
      a, b, index,
      minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x),
      minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y),
    };
  }).sort((a, b) => a.minX - b.minX);
}

function edgesMeet(a: RingEdge, b: RingEdge): boolean {
  return a.minY <= b.maxY && b.minY <= a.maxY && segmentsMeet(a.a, a.b, b.a, b.b);
}

function isSimple(ring: Path64, edges: readonly RingEdge[]): boolean {
  if (ring.length < 3 || signedArea2(ring) === 0n) return false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const c = ring[(i + 2) % ring.length]!;
    // On a line, lexicographic direction detects backtracking or a zero edge.
    if (orient(a, b, c) === 0 && comparePoint(a, b) * comparePoint(b, c) <= 0) return false;
  }
  for (const [i, edge] of edges.entries()) {
    for (let j = i + 1; j < edges.length; j++) {
      const other = edges[j]!;
      if (other.minX > edge.maxX) break;
      const separation = Math.abs(edge.index - other.index);
      if (separation !== 1 && separation !== edges.length - 1 && edgesMeet(edge, other)) return false;
    }
  }
  return true;
}

function ringsMeet(a: readonly RingEdge[], b: readonly RingEdge[]): boolean {
  let start = 0;
  for (const edge of a) {
    while (start < b.length && b[start]!.maxX < edge.minX) start++;
    for (let j = start; j < b.length; j++) {
      const other = b[j]!;
      if (other.minX > edge.maxX) break;
      if (other.maxX >= edge.minX && edgesMeet(edge, other)) return true;
    }
  }
  return false;
}

export function hasStrictTopology(outer: Path64, holes: readonly Path64[]): boolean {
  // Use closed integer bounds to reject disjoint edge pairs before the exact
  // segment test. Equal bounds still need checking for touching or overlap.
  const boundary = sortedEdges(outer);
  if (!isSimple(outer, boundary)) return false;
  const accepted: { ring: Path64; edges: RingEdge[] }[] = [];
  for (const ring of holes) {
    const edges = sortedEdges(ring);
    if (!isSimple(ring, edges) || locate(ring[0]!, outer) !== 'inside' || ringsMeet(boundary, edges)) return false;
    if (accepted.some(other => ringsMeet(other.edges, edges) || locate(ring[0]!, other.ring) === 'inside'
      || locate(other.ring[0]!, ring) === 'inside')) return false;
    accepted.push({ ring, edges });
  }
  return true;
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
    if (hasStrictTopology(outer, holes)) {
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
