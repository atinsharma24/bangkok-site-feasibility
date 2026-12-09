import type { Path64, Point64 } from 'clipper2-ts';
import type { GeoRing, GeoSegment, LngLat, Range, XYSegment } from '../contracts/coords';
import type { Evidenced } from '../contracts/evidence';
import type { NormalizedRoad, NormalizedSite, SiteInput } from '../contracts/site';
import { hasErrors, validateSiteInput, type ValidationCode, type ValidationIssue } from '../contracts/validation';
import { BANGKOK_PROJECTION, GEOMETRY_QUANTUM_M, projectMetres, toMetres, toMm } from './projection';
import {
  areaM2, canonicalRing, comparePoint, compareRing, hasSelfIntersection, orient, ringsOverlap, signedArea2, strictlyEncloses,
} from './topology';

export type NormalizeSiteResult =
  | { ok: true; site: NormalizedSite }
  | { ok: false; issues: ValidationIssue[] };

const alignments = ['nearBoundary', 'farBoundary', 'centreline'] as const;
const evidenceGrades = ['primary', 'secondary', 'assumption', 'unverified', 'illustrative'];

function error(code: ValidationCode, path: string, message: string): ValidationIssue {
  return { code, severity: 'error', path, message };
}

function isLngLat(point: unknown): point is LngLat {
  return Array.isArray(point) && point.length === 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]);
}

function hasEvidenceShape(evidence: Evidenced<unknown> | undefined): boolean {
  if (!evidence || !Array.isArray(evidence.citations)) return false;
  if (evidence.state === 'unknown') return typeof evidence.reason === 'string';
  return evidence.state === 'known' && evidenceGrades.includes(evidence.grade);
}

function checkChoice(
  evidence: Evidenced<string> | undefined, values: readonly string[], code: ValidationCode, path: string, issues: ValidationIssue[],
): void {
  if (!hasEvidenceShape(evidence) || (evidence?.state === 'known' && !values.includes(evidence.value))) {
    issues.push(error(code, path, 'Expected a supported evidence value or explicit unknown evidence.'));
  }
}

function projectRing(ring: GeoRing, path: string, issues: ValidationIssue[]): Path64 | null {
  const snapped: Path64 = [];
  for (const [i, point] of ring.entries()) {
    try {
      snapped.push(toMm(projectMetres(point)));
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      issues.push(error('lnglat-out-of-range', `${path}[${i}]`, e.message));
      return null;
    }
  }

  for (let i = 0; i < snapped.length; i++) {
    if (comparePoint(snapped[i]!, snapped[(i + 1) % snapped.length]!) === 0) {
      issues.push(error('duplicate-consecutive-vertex', path, 'Adjacent vertices coincide on the millimetre grid.'));
      return null;
    }
  }
  if (snapped.every(point => orient(snapped[0]!, snapped[1]!, point) === 0)) {
    issues.push(error('zero-area-ring', path, 'All ring vertices are collinear on the millimetre grid.'));
    return null;
  }
  if (hasSelfIntersection(snapped)) {
    issues.push(error('self-intersection', path, 'Ring crosses or touches itself on the millimetre grid.'));
    return null;
  }
  if (signedArea2(snapped) === 0n) {
    issues.push(error('zero-area-ring', path, 'Ring has no area on the millimetre grid.'));
    return null;
  }
  return canonicalRing(snapped, path === 'parcel.outer');
}

function projectAlignment(
  evidence: Evidenced<GeoSegment>, path: string, issues: ValidationIssue[],
): Evidenced<XYSegment> | null {
  if (hasEvidenceShape(evidence) && evidence.state === 'unknown') return evidence;
  if (!hasEvidenceShape(evidence) || evidence.state !== 'known' || !isLngLat(evidence.value?.a) || !isLngLat(evidence.value?.b)) {
    issues.push(error('road-alignment-unsupported', path, 'Expected two finite WGS84 endpoints or explicit unknown evidence.'));
    return null;
  }
  let a: Point64;
  let b: Point64;
  try {
    a = toMm(projectMetres(evidence.value.a));
    b = toMm(projectMetres(evidence.value.b));
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    issues.push(error('road-alignment-unsupported', path, e.message));
    return null;
  }
  if (comparePoint(a, b) === 0) {
    issues.push(error('road-alignment-unsupported', path, 'Alignment endpoints coincide on the millimetre grid.'));
    return null;
  }
  return { ...evidence, value: { a: toMetres(a), b: toMetres(b) } };
}

/**
 * Require a positive-length overlap between the finite near ROW and an outer
 * parcel edge. Allow the same 2 mm grid allowance as frontagePieces; this is
 * computational tolerance, not a cadastral/survey tolerance.
 */
function hasDocumentedFrontage(outer: Path64, near: XYSegment): boolean {
  const a = toMm(near.a);
  const b = toMm(near.b);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) return false;
  const along = (p: Point64) => ((p.x - a.x) * dx + (p.y - a.y) * dy) / length;
  const onLine = (p: Point64) => Math.abs(orient(a, b, p)) <= 2 * length;
  return outer.some((p, i) => {
    const q = outer[(i + 1) % outer.length]!;
    if (!onLine(p) || !onLine(q)) return false;
    const t = along(p);
    const u = along(q);
    return Math.min(length, Math.max(t, u)) > Math.max(0, Math.min(t, u));
  });
}

function checkRange(
  evidence: Evidenced<Range> | undefined, lowerBound: number, code: ValidationCode, path: string, issues: ValidationIssue[],
): void {
  if (hasEvidenceShape(evidence) && evidence?.state === 'unknown') return;
  const value = evidence?.state === 'known' ? evidence.value : undefined;
  if (!hasEvidenceShape(evidence) || !value || !Number.isFinite(value.min) || !Number.isFinite(value.max)
    || value.min < lowerBound || value.max < value.min) {
    issues.push(error(code, path, 'Expected finite ordered bounds in the supported range or explicit unknown evidence.'));
  }
}

function checkSiteEvidence(input: SiteInput, issues: ValidationIssue[]): void {
  const road = input.frontageRoad;
  checkRange(input.deedAreaM2, Number.MIN_VALUE, 'deed-area-discrepancy', 'deedAreaM2', issues);
  checkRange(input.officeOperatingAreaM2, 0, 'deed-area-discrepancy', 'officeOperatingAreaM2', issues);
  checkRange(input.frontageLengthM, 0, 'road-alignment-unsupported', 'frontageLengthM', issues);
  checkChoice(input.additionalRoadFrontage, ['none', 'present'], 'road-alignment-unsupported', 'additionalRoadFrontage', issues);
  checkRange(road.rowWidthM, Number.MIN_VALUE, 'road-alignment-unsupported', 'frontageRoad.rowWidthM', issues);
  checkRange(road.carriagewayWidthM, 0, 'road-alignment-unsupported', 'frontageRoad.carriagewayWidthM', issues);
  checkRange(road.roadDatumZ, -Infinity, 'road-alignment-unsupported', 'frontageRoad.roadDatumZ', issues);
  checkChoice(road.publicStatus, ['public', 'private'], 'road-alignment-unsupported', 'frontageRoad.publicStatus', issues);
  const route = road.connectingRoute;
  if (!hasEvidenceShape(route) || (route.state === 'known'
    && (!Number.isFinite(route.value?.minContinuousRowM) || route.value.minContinuousRowM < 0))) {
    issues.push(error('road-alignment-unsupported', 'frontageRoad.connectingRoute', 'Expected a finite non-negative route width or explicit unknown evidence.'));
  }
  const overlays = input.overlays;
  if (!overlays) {
    issues.push(error('unsupported-zone', 'overlays', 'Expected explicit evidence for the applicable overlays.'));
    return;
  }
  checkRange(overlays.caatMaxHeightM, 0, 'slab-height-invalid', 'overlays.caatMaxHeightM', issues);
  const overlayChoices = {
    transportReservation: ['clear', 'overlaps'],
    naradhiwasCorridor: ['outside', 'inside'],
    massTransitStation500m: ['within', 'outside'],
    eiaScreening: ['not-required', 'required'],
    priorSubdivisionAggregate: ['not-subject', 'subject'],
  };
  for (const key of Object.keys(overlayChoices) as (keyof typeof overlayChoices)[]) {
    checkChoice(overlays[key], overlayChoices[key], 'unsupported-zone', `overlays.${key}`, issues);
  }
}

function hashInput(input: SiteInput, parcel: NormalizedSite['parcel'], road: NormalizedRoad): string {
  const normalizedRoad = { ...input.frontageRoad, ...road };
  for (const key of alignments) {
    const evidence = road[key];
    if (evidence.state === 'known' && comparePoint(evidence.value.a, evidence.value.b) > 0) {
      normalizedRoad[key] = { ...evidence, value: { a: evidence.value.b, b: evidence.value.a } };
    }
  }
  // Echo revision separately. Hash spatial content on the grid and retain evidence in the key.
  const { revision: _revision, ...content } = input;
  const serialized = JSON.stringify(
    { ...content, parcel, frontageRoad: normalizedRoad, projection: BANGKOK_PROJECTION, quantumM: GEOMETRY_QUANTUM_M },
    (_key, value: unknown) => value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : value,
  );
  // FNV-1a 64 bit produces a stable, non-cryptographic identity key.
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(serialized)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

export function normalizeSite(input: SiteInput): NormalizeSiteResult {
  if (!input?.parcel || !Array.isArray(input.parcel.outer) || !Array.isArray(input.parcel.holes)) {
    return { ok: false, issues: [error('too-few-vertices', 'parcel', 'Expected an outer ring and an array of hole rings.')] };
  }
  const rings = [input.parcel.outer, ...input.parcel.holes];
  for (const [i, ring] of rings.entries()) {
    const path = i === 0 ? 'parcel.outer' : `parcel.holes[${i - 1}]`;
    if (!Array.isArray(ring)) {
      return { ok: false, issues: [error('too-few-vertices', path, 'Expected an open ring.')] };
    }
    for (const [j, point] of ring.entries()) {
      if (!isLngLat(point)) {
        return { ok: false, issues: [error('non-finite-coordinate', `${path}[${j}]`, 'Expected two finite WGS84 coordinates.')] };
      }
    }
  }
  const evidenceIssues: ValidationIssue[] = [];
  checkChoice(input.zoneMembership, ['inside', 'outside', 'crosses-boundary'], 'unsupported-zone', 'zoneMembership', evidenceIssues);
  if (evidenceIssues.length) return { ok: false, issues: evidenceIssues };

  // The shared degree-space shoelace can cancel for small valid plots, and cannot
  // distinguish a bow-tie from a zero-area ring. Use the exact metric test below.
  const issues = validateSiteInput(input).filter(issue => issue.code !== 'zero-area-ring');
  if (!Number.isSafeInteger(input.revision) && !issues.some(issue => issue.code === 'revision-invalid')) {
    issues.push(error('revision-invalid', 'revision', 'Revision must be a non-negative safe integer.'));
  }
  if (hasErrors(issues)) return { ok: false, issues };

  if (!input.frontageRoad) {
    return { ok: false, issues: [...issues, error('road-alignment-unsupported', 'frontageRoad', 'Expected explicit road evidence.')] };
  }
  checkSiteEvidence(input, issues);
  const nearBoundary = projectAlignment(input.frontageRoad.nearBoundary, 'frontageRoad.nearBoundary', issues);
  const farBoundary = projectAlignment(input.frontageRoad.farBoundary, 'frontageRoad.farBoundary', issues);
  const centreline = projectAlignment(input.frontageRoad.centreline, 'frontageRoad.centreline', issues);
  const outer = projectRing(input.parcel.outer, 'parcel.outer', issues);
  const holes: Path64[] = [];
  for (const [i, ring] of input.parcel.holes.entries()) {
    const path = `parcel.holes[${i}]`;
    const hole = projectRing(ring, path, issues);
    if (!hole || !outer) continue;
    if (!strictlyEncloses(outer, hole)) {
      issues.push(error('hole-outside-outer', path, 'Exclusion must lie strictly inside the outer ring on the millimetre grid.'));
    } else if (holes.some(other => ringsOverlap(other, hole))) {
      issues.push(error('holes-overlap', path, 'Exclusions must be disjoint on the millimetre grid.'));
    }
    holes.push(hole);
  }
  if (hasErrors(issues) || !outer || !nearBoundary || !farBoundary || !centreline) return { ok: false, issues };

  if (input.scenario === 'documented-site' && nearBoundary.state === 'known'
    && !hasDocumentedFrontage(outer, nearBoundary.value)) {
    return { ok: false, issues: [...issues, error(
      'road-alignment-unsupported', 'frontageRoad.nearBoundary',
      'Documented frontage must have positive-length contact with the parcel outer boundary.',
    )] };
  }

  holes.sort(compareRing);
  const parcel = { outer: outer.map(toMetres), holes: holes.map(hole => hole.map(toMetres)) };
  const traceAreaM2 = areaM2([{ outer, holes }]);
  const deed = input.deedAreaM2;
  const siteAreaM2 = deed.state === 'unknown'
    ? { min: traceAreaM2, max: traceAreaM2 }
    : { min: Math.min(traceAreaM2, deed.value.min), max: Math.max(traceAreaM2, deed.value.max) };
  const road = {
    id: input.frontageRoad.id,
    nearBoundary, farBoundary, centreline,
    rowWidthM: input.frontageRoad.rowWidthM,
    roadDatumZ: input.frontageRoad.roadDatumZ,
  };
  return {
    ok: true,
    site: {
      revision: input.revision, inputHash: hashInput(input, parcel, road),
      projection: BANGKOK_PROJECTION, input, parcel, quantumM: GEOMETRY_QUANTUM_M,
      traceAreaM2, siteAreaM2, road,
    },
  };
}

export function normalizationWarnings(site: NormalizedSite): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const zone = site.input.zoneMembership;
  if (zone.state === 'known' && zone.value === 'crosses-boundary') {
    issues.push({
      code: 'crosses-zone-boundary', severity: 'warning', path: 'zoneMembership',
      message: 'Parcel crosses the declared zone boundary. Zone-specific subparcel geometry is unavailable.',
    });
  }
  const deed = site.input.deedAreaM2;
  if (deed.state === 'known' && (site.traceAreaM2 < deed.value.min || site.traceAreaM2 > deed.value.max)) {
    issues.push({
      code: 'deed-area-discrepancy', severity: 'warning', path: 'deedAreaM2',
      message: 'Traced area lies outside the supplied deed interval. Area rules use the span of both.',
    });
  }
  return issues;
}
