import type { GeoRing, XYPolygon, XYRing } from './coords';
import type { Concept } from './concept';
import type { SiteInput } from './site';

/**
 * Input validation reporting (frozen).
 *
 * Validation never repairs silently. Every problem becomes a `ValidationIssue`;
 * any 'error' issue means the worker returns `invalid-input` and no envelope/concepts.
 *
 * This module implements STRUCTURAL checks only (finiteness, ranges, vertex counts,
 * open-ring convention, metric orientation, enums, revision). Topological checks
 * (self-intersection, hole containment/overlap, zone containment) are reported with
 * the codes below by the geometry normalizer and independently by the checker; they
 * are deliberately not implemented here so neither depends on shared topology code.
 */
export type ValidationCode =
  | 'revision-invalid'
  | 'unsupported-zone'
  | 'unsupported-use'
  | 'non-finite-coordinate'
  | 'lnglat-out-of-range'
  | 'too-few-vertices'
  | 'ring-closed-duplicate-vertex'
  | 'duplicate-consecutive-vertex'
  | 'zero-area-ring'
  | 'wrong-orientation'
  | 'self-intersection'
  | 'hole-outside-outer'
  | 'holes-overlap'
  | 'outside-supported-zone'
  | 'crosses-zone-boundary'
  | 'deed-area-discrepancy'
  | 'road-alignment-unsupported'
  | 'slab-height-invalid'
  | 'duplicate-id'
  | 'duplicate-level';

export type Severity = 'error' | 'warning';

export interface ValidationIssue {
  readonly code: ValidationCode;
  readonly severity: Severity;
  /** JSON-pointer-like path, e.g. "parcel.holes[0][3]". */
  readonly path: string;
  readonly message: string;
}

export function hasErrors(issues: readonly ValidationIssue[]): boolean {
  return issues.some((i) => i.severity === 'error');
}

function issue(code: ValidationCode, path: string, message: string, severity: Severity = 'error'): ValidationIssue {
  return { code, severity, path, message };
}

/** Private: signed area used only to check orientation/degeneracy, not exported. */
function signedArea2(pts: readonly { x: number; y: number }[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    s += p.x * q.y - q.x * p.y;
  }
  return s;
}

function ringStructure(
  pts: readonly { x: number; y: number }[],
  path: string,
  out: ValidationIssue[],
): boolean {
  let ok = true;
  pts.forEach((p, i) => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      out.push(issue('non-finite-coordinate', `${path}[${i}]`, 'Coordinate is not a finite number.'));
      ok = false;
    }
  });
  if (!ok) return false;
  if (pts.length < 3) {
    out.push(issue('too-few-vertices', path, `Ring has ${pts.length} vertices; at least 3 required.`));
    return false;
  }
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (first.x === last.x && first.y === last.y) {
    out.push(issue('ring-closed-duplicate-vertex', path, 'Rings are open: do not repeat the first vertex at the end.'));
    ok = false;
  }
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (a.x === b.x && a.y === b.y) {
      out.push(issue('duplicate-consecutive-vertex', `${path}[${i}]`, 'Consecutive duplicate vertex.'));
      ok = false;
    }
  }
  if (ok && signedArea2(pts) === 0) {
    out.push(issue('zero-area-ring', path, 'Ring has zero area.'));
    ok = false;
  }
  return ok;
}

export function validateGeoRing(ring: GeoRing, path: string): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  ring.forEach(([lng, lat], i) => {
    if (Number.isFinite(lng) && Number.isFinite(lat) && (lng < -180 || lng > 180 || lat < -90 || lat > 90)) {
      out.push(issue('lnglat-out-of-range', `${path}[${i}]`, 'Longitude/latitude out of WGS84 range (check [lng, lat] order).'));
    }
  });
  ringStructure(
    ring.map(([x, y]) => ({ x, y })),
    path,
    out,
  );
  return out;
}

/** Metric ring: structure plus orientation (outer CCW, hole CW). */
export function validateXYRing(ring: XYRing, role: 'outer' | 'hole', path: string): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  if (ringStructure(ring, path, out)) {
    const s = signedArea2(ring);
    if ((role === 'outer' && s < 0) || (role === 'hole' && s > 0)) {
      out.push(issue('wrong-orientation', path, role === 'outer' ? 'Outer ring must be counter-clockwise.' : 'Hole ring must be clockwise.'));
    }
  }
  return out;
}

export function validateXYPolygon(p: XYPolygon, path: string): ValidationIssue[] {
  return [
    ...validateXYRing(p.outer, 'outer', `${path}.outer`),
    ...p.holes.flatMap((h, i) => validateXYRing(h, 'hole', `${path}.holes[${i}]`)),
  ];
}

export function validateSiteInput(input: SiteInput): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  if (!Number.isInteger(input.revision) || input.revision < 0) {
    out.push(issue('revision-invalid', 'revision', 'Revision must be a non-negative integer.'));
  }
  if ((input.zone as string) !== 'C-5-6') {
    out.push(issue('unsupported-zone', 'zone', 'Only zone C-5-6 is supported.'));
  }
  if ((input.use as string) !== 'condo' && (input.use as string) !== 'office') {
    out.push(issue('unsupported-use', 'use', 'Use must be condo or office.'));
  }
  out.push(...validateGeoRing(input.parcel.outer, 'parcel.outer'));
  input.parcel.holes.forEach((h, i) => out.push(...validateGeoRing(h, `parcel.holes[${i}]`)));
  if (input.zoneMembership.state === 'known') {
    if (input.zoneMembership.value === 'outside') {
      out.push(issue('outside-supported-zone', 'zoneMembership', 'Parcel is outside the supported zone.'));
    } else if (input.zoneMembership.value === 'crosses-boundary') {
      out.push(issue('crosses-zone-boundary', 'zoneMembership', 'Parcel crosses the zone boundary; result will be conditional.', 'warning'));
    }
  }
  return out;
}

/** Structural concept checks (ids, levels, slab heights). Area/topology is the checker's job. */
export function validateConceptStructure(c: Concept): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const ids = new Set<string>();
  const seen = (id: string, path: string) => {
    if (ids.has(id)) out.push(issue('duplicate-id', path, `Duplicate id "${id}".`));
    ids.add(id);
  };
  c.buildings.forEach((b, bi) => {
    const bp = `buildings[${bi}]`;
    seen(b.id, bp);
    const levels = new Set<number>();
    b.floors.forEach((f, fi) => {
      const fp = `${bp}.floors[${fi}]`;
      seen(f.id, fp);
      if (levels.has(f.level)) out.push(issue('duplicate-level', fp, `Duplicate level ${f.level} (double-counted floor).`));
      levels.add(f.level);
      if (!Number.isFinite(f.floorZ)) out.push(issue('slab-height-invalid', fp, 'floorZ must be finite.'));
      f.outline.forEach((p, pi) => out.push(...validateXYPolygon(p, `${fp}.outline[${pi}]`)));
    });
    b.masses.forEach((m, mi) => {
      const mp = `${bp}.masses[${mi}]`;
      seen(m.id, mp);
      if (!Number.isFinite(m.baseZ) || !Number.isFinite(m.topZ) || !(m.topZ > m.baseZ)) {
        out.push(issue('slab-height-invalid', mp, 'Mass requires finite baseZ < topZ.'));
      }
      m.footprint.forEach((p, pi) => out.push(...validateXYPolygon(p, `${mp}.footprint[${pi}]`)));
    });
  });
  return out;
}
