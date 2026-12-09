import type { Point64 } from 'clipper2-ts';
import type { Evidenced } from '../contracts/evidence';
import type { XYSegment } from '../contracts/coords';
import type { ScenarioKind } from '../contracts/site';
import { COMPUTATIONAL_MARGIN_MM } from './regions';
import { roundMm, toMm } from './projection';
import { canonicalRing, comparePoint, orient, type PolygonMm } from './topology';

export const ROAD_ALIGNMENT_KEYS = ['nearBoundary', 'farBoundary', 'centreline'] as const;

export interface RoadFrame {
  readonly grade: 'primary' | 'assumption' | 'illustrative';
  readonly a: Point64;
  readonly ux: number;
  readonly uy: number;
  readonly nx: number;
  readonly ny: number;
  readonly length: number;
  readonly marginMm: number;
  readonly maxInward: number;
  readonly coversParcel: boolean;
  readonly along: (point: Point64) => number;
  readonly inward: (point: Point64) => number;
}

type FrameResult = { frame: RoadFrame } | { reason: string };

/** Positive finite outer-edge contact within the computational 2 mm grid allowance. */
export function hasDocumentedFrontage(outer: readonly Point64[], near: XYSegment): boolean {
  const a = toMm(near.a);
  const b = toMm(near.b);
  const dx = BigInt(b.x - a.x);
  const dy = BigInt(b.y - a.y);
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0n) return false;
  const contactPosition = (p: Point64) => {
    const x = BigInt(p.x - a.x);
    const y = BigInt(p.y - a.y);
    const cross = dx * y - dy * x;
    if (cross * cross > 4n * lengthSquared) return null;
    const dot = x * dx + y * dy;
    return dot < 0n ? 0n : dot > lengthSquared ? lengthSquared : dot;
  };
  const positions = outer.map(contactPosition);
  return positions.some((start, i) => {
    const end = positions[(i + 1) % positions.length]!;
    return start !== null && end !== null && start !== end;
  });
}

export function roadFrame(
  alignment: Evidenced<XYSegment>, outer: readonly Point64[], scenario: ScenarioKind, documentedNear = false,
): FrameResult {
  if (alignment.state === 'unknown') return { reason: alignment.reason };
  const { grade } = alignment;
  if (grade !== 'primary' && grade !== 'assumption' && !(grade === 'illustrative' && scenario === 'illustrative')) {
    return { reason: `Alignment evidence is graded ${grade}. A legal alignment or explicit scenario assumption is needed.` };
  }
  const endpoints = [toMm(alignment.value.a), toMm(alignment.value.b)].sort(comparePoint);
  const [a, b] = [endpoints[0]!, endpoints[1]!];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) return { reason: 'The finite alignment has zero length.' };
  const ux = dx / length;
  const uy = dy / length;
  const along = (point: Point64) => (point.x - a.x) * ux + (point.y - a.y) * uy;
  // Endpoint snap is bounded by 1 mm per endpoint. The unit vector changes
  // by at most 4 / length, magnified by the distance to the parcel.
  let axisErrorMm = 0;
  let minSide = Infinity;
  let maxSide = -Infinity;
  let minAlong = Infinity;
  let maxAlong = -Infinity;
  let minCross = Infinity;
  let maxCross = -Infinity;
  let maxDistanceSquared = 0;
  for (const p of outer) {
    const side = (p.x - a.x) * -uy + (p.y - a.y) * ux;
    const t = along(p);
    minSide = Math.min(minSide, side);
    maxSide = Math.max(maxSide, side);
    minAlong = Math.min(minAlong, t);
    maxAlong = Math.max(maxAlong, t);
    if (documentedNear) {
      const cross = orient(a, b, p);
      minCross = Math.min(minCross, cross);
      maxCross = Math.max(maxCross, cross);
      maxDistanceSquared = Math.max(maxDistanceSquared, (p.x - a.x) ** 2 + (p.y - a.y) ** 2);
    } else {
      axisErrorMm = Math.max(axisErrorMm, 4 * Math.hypot(p.x - a.x, p.y - a.y) / length);
    }
  }

  const lengthSquared = dx ** 2 + dy ** 2;
  if (documentedNear) axisErrorMm = 4 * Math.sqrt(maxDistanceSquared / lengthSquared);
  const sideUncertaintyMm = Math.ceil(axisErrorMm) + 2;
  const beyondUncertainty = (cross: number) => BigInt(cross) ** 2n > BigInt(sideUncertaintyMm) ** 2n * BigInt(lengthSquared);
  const positive = documentedNear ? minCross >= 0 && beyondUncertainty(maxCross)
    : minSide >= -sideUncertaintyMm && maxSide > sideUncertaintyMm;
  const negative = documentedNear ? maxCross <= 0 && beyondUncertainty(minCross)
    : maxSide <= sideUncertaintyMm && minSide < -sideUncertaintyMm;
  if (!positive && !negative) return { reason: 'The parcel does not identify a single inward side of the alignment.' };
  const side = positive ? 1 : -1;
  const nx = -uy * side;
  const ny = ux * side;
  const inward = (point: Point64) => (point.x - a.x) * nx + (point.y - a.y) * ny;
  const marginMm = COMPUTATIONAL_MARGIN_MM + Math.ceil(axisErrorMm);
  const minimumLength = 2 * marginMm + 2;
  if (documentedNear ? lengthSquared < minimumLength ** 2 : length - 2 * marginMm < 2) {
    return { reason: 'The finite alignment is too short for the grid and endpoint allowance.' };
  }
  return {
    frame: {
      grade, a, ux, uy, nx, ny, length, marginMm, along, inward,
      maxInward: positive ? maxSide : -minSide,
      coversParcel: minAlong >= marginMm && maxAlong <= length - marginMm,
    },
  };
}

/** The supported part of the inward half-plane, bounded by perpendicular end lines. */
export function finiteHalfPlane(frame: RoadFrame, distanceMm: number): PolygonMm[] {
  const lower = Math.max(0, distanceMm) + frame.marginMm;
  if (lower > frame.maxInward) return [];
  const upper = frame.maxInward + COMPUTATIONAL_MARGIN_MM;
  const start = frame.marginMm;
  const end = frame.length - frame.marginMm;
  const point = (along: number, inward: number): Point64 => ({
    x: roundMm(frame.a.x + along * frame.ux + inward * frame.nx),
    y: roundMm(frame.a.y + along * frame.uy + inward * frame.ny),
  });
  const corners = [point(start, lower), point(end, lower), point(end, upper), point(start, upper)];
  return [{ outer: canonicalRing(corners, true), holes: [] }];
}

/** Split an edge into finite street and private intervals in parcel edge order. */
export function frontagePieces(
  a: Point64, b: Point64, frame: RoadFrame | undefined,
): readonly { a: Point64; b: Point64; street: boolean }[] {
  const privateEdge = [{ a, b, street: false }];
  // Require a collinear parcel edge within the endpoint/parcel snap allowance.
  // An offset, non-collinear, unauthenticated or uncovered edge stays private.
  if (!frame || Math.abs(frame.inward(a)) > 2 || Math.abs(frame.inward(b)) > 2) return privateEdge;
  const ta = frame.along(a);
  const tb = frame.along(b);
  const delta = tb - ta;
  if (Math.abs(delta) < 1) return privateEdge;
  const enters = (0 - ta) / delta;
  const exits = (frame.length - ta) / delta;
  const from = Math.max(0, Math.min(enters, exits));
  const to = Math.min(1, Math.max(enters, exits));
  if (from >= to) return privateEdge;
  const point = (t: number): Point64 => ({ x: roundMm(a.x + (b.x - a.x) * t), y: roundMm(a.y + (b.y - a.y) * t) });
  const start = point(from);
  const stop = point(to);
  if (comparePoint(start, stop) === 0) return privateEdge;
  return [
    { a, b: start, street: false },
    { a: start, b: stop, street: true },
    { a: stop, b, street: false },
  ].filter(piece => comparePoint(piece.a, piece.b) !== 0);
}
