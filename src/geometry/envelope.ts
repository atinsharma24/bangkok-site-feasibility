import { ClipType } from 'clipper2-ts';
import type { Envelope, EnvelopeSlice, RuleExclusion, UnsupportedCondition } from '../contracts/concept';
import type { Range } from '../contracts/coords';
import type { Evidenced } from '../contracts/evidence';
import type { RuleId } from '../contracts/ruleIds';
import type { NormalizedSite } from '../contracts/site';
import {
  bmaClearRingWidthM, bmaRoadSetback, mr55RoadHeightDatumZ, mr55RoadSetback, type SetbackRequirement,
} from '../rules/evaluate';
import { PARAMS } from '../rules/matrix';
import { normalizationWarnings } from './normalize';
import { GEOMETRY_QUANTUM_M, matchesProjectedSegment, MM_PER_M } from './projection';
import { clipRegion, COMPUTATIONAL_MARGIN_MM, finiteCapsule, polygonToMm, toMetricRegion } from './regions';
import { finiteHalfPlane, frontagePieces, hasDocumentedFrontage, roadFrame, ROAD_ALIGNMENT_KEYS, type RoadFrame } from './road';
import { areaM2, type PolygonMm } from './topology';

export const MIN_STOREY_HEIGHT_M = 3;
const HEIGHT_CAP_M = PARAMS.mr33.highRiseRoofDeckAtLeastM - 1;
const BAND_HEIGHT_M = 2;
// Leave headroom for the independent checker's measurement intervals.
export const COUNTED_AREA_CAP_M2 = PARAMS.mr33.extraLargeAreaAtLeastM2 - 5;

export function landOpenFraction(site: NormalizedSite): number {
  const f = site.input.use === 'condo' ? PARAMS.bma.openLandResidential : PARAMS.bma.openLandNonResidential;
  return f.num / f.den;
}

type AddUnsupported = (ruleId: RuleId, reason: string) => void;

function recordEvidenceGaps(site: NormalizedSite, add: AddUnsupported): void {
  const { input } = site;
  const status = <T>(ruleId: RuleId, evidence: Evidenced<T>, unresolved: (value: T) => boolean, reason: string) => {
    if (evidence.state === 'unknown') add(ruleId, evidence.reason);
    else if (unresolved(evidence.value)) add(ruleId, reason);
    else if (evidence.grade !== 'primary') add(ruleId, `The declared status is graded ${evidence.grade}.`);
  };
  const zone = input.zoneMembership;
  if (zone.state === 'unknown') add('site.zone-membership', zone.reason);
  else if (zone.grade !== 'primary' || zone.value !== 'inside') {
    add('site.zone-membership', `C-5-6 membership is declared ${zone.value} with ${zone.grade} evidence. No zoning polygon was supplied.`);
  }
  if (input.deedAreaM2.state === 'unknown') add('site.area-reconciliation', input.deedAreaM2.reason);
  else if (input.deedAreaM2.grade !== 'primary') add('site.area-reconciliation', `Deed area is graded ${input.deedAreaM2.grade}.`);
  if (input.parcelProvenance !== 'surveyed') add('site.area-reconciliation', `Parcel provenance is ${input.parcelProvenance}.`);
  for (const warning of normalizationWarnings(site)) {
    if (warning.code === 'deed-area-discrepancy') add('site.area-reconciliation', warning.message);
  }
  const additional = input.additionalRoadFrontage;
  if (additional.state === 'unknown' || additional.value === 'present') {
    add('site.additional-frontage', additional.state === 'unknown' ? additional.reason : 'A second frontage is outside the one-road model.');
    add('bma.corner-chamfer', 'Corner geometry requires separate frontage evidence and checks.');
  } else if (additional.grade !== 'primary') {
    add('site.additional-frontage', `The single-frontage declaration is graded ${additional.grade}.`);
  }
  const { transportReservation, naradhiwasCorridor, caatMaxHeightM, eiaScreening, priorSubdivisionAggregate } = input.overlays;
  status('plan.transport-reservation', transportReservation, value => value === 'overlaps',
    'Transport reservation overlaps the site. Its boundary is unavailable.');
  status('overlay.naradhiwas', naradhiwasCorridor, value => value === 'inside',
    'Restrictions within the Naradhiwas corridor are outside this model.');
  status('regime.eia-screening', eiaScreening, value => value === 'required', 'EIA outcome requires separate review.');
  status('c5.aggregate-after-subdivision', priorSubdivisionAggregate, value => value === 'subject',
    'Original-site aggregate figures are unavailable.');
  if (caatMaxHeightM.state === 'unknown') add('overlay.caat-height', caatMaxHeightM.reason);
  else if (caatMaxHeightM.grade === 'unverified') add('overlay.caat-height', 'The supplied CAAT height cap is unverified.');
  else if (caatMaxHeightM.grade !== 'primary' || caatMaxHeightM.value.min !== caatMaxHeightM.value.max) {
    add('overlay.caat-height', `Height screening uses ${caatMaxHeightM.grade} evidence and the adverse end of any supplied interval.`);
  }
  if (input.use === 'office') {
    const area = input.officeOperatingAreaM2;
    status('c5.office-large-operating-area-access', area, value => value.max > PARAMS.c5.officeOperatingAreaThresholdM2,
      'The operating-area trigger may apply. Public ROW and the transit exception need separate evaluation.');
    add('bma.rear-walkway', 'Rear walkway classification, usable width and continuity need separate evaluation.');
  }
  add('bma.roadside-access', 'Façade or access width, continuity and connection to the public way need separate evaluation.');
  add('bma.private-side-openings', 'The model reserves 3 m at private edges without assuming an opening layout or low-building relief.');
}

type RoadFrames = Record<typeof ROAD_ALIGNMENT_KEYS[number], ReturnType<typeof roadFrame>>;

function documentedNearFrame(site: NormalizedSite, parcel: PolygonMm): RoadFrames['nearBoundary'] {
  const { publicStatus, nearBoundary: raw } = site.input.frontageRoad;
  const projected = site.road.nearBoundary;
  if (raw.state === 'unknown') return { reason: raw.reason };
  if (projected.state === 'unknown') return { reason: projected.reason };
  if (raw.grade !== projected.grade || !matchesProjectedSegment(raw.value, projected.value)) {
    return { reason: 'Declared and projected near ROW boundary evidence disagree.' };
  }
  if (raw.grade !== 'primary') return { reason: `The near ROW boundary grade (${raw.grade}) does not authenticate frontage.` };
  const additional = site.input.additionalRoadFrontage;
  if (publicStatus.state === 'unknown') return { reason: publicStatus.reason };
  if (additional.state === 'unknown') return { reason: additional.reason };
  if (publicStatus.value !== 'public' || additional.value !== 'none') {
    return { reason: 'Nearest-road geometry requires one evidenced public frontage.' };
  }
  if (site.quantumM !== GEOMETRY_QUANTUM_M || site.parcel.outer.some(({ x, y }, i) =>
    parcel.outer[i]!.x / MM_PER_M !== x || parcel.outer[i]!.y / MM_PER_M !== y)) {
    return { reason: 'Documented frontage needs a normalized millimetre grid.' };
  }
  if (!hasDocumentedFrontage(parcel.outer, projected.value)) {
    return { reason: 'Documented frontage must have positive-length contact with the parcel outer boundary.' };
  }
  return roadFrame(projected, parcel.outer, site.input.scenario, true);
}

function prepareRoad(site: NormalizedSite, parcel: PolygonMm): RoadFrames {
  const publicStatus = site.input.frontageRoad.publicStatus;
  const buildFrame = (key: typeof ROAD_ALIGNMENT_KEYS[number]) =>
    publicStatus.state === 'known' && publicStatus.value === 'private'
      ? { reason: 'The declared road is private. The model uses a single public frontage.' }
      : roadFrame(site.road[key], parcel.outer, site.input.scenario);
  const documented = site.input.scenario === 'documented-site';
  const nearBoundary = documented ? documentedNearFrame(site, parcel) : buildFrame('nearBoundary');
  if (documented && 'reason' in nearBoundary) return { nearBoundary, farBoundary: nearBoundary, centreline: nearBoundary };
  let farBoundary = buildFrame('farBoundary');
  let centreline = buildFrame('centreline');

  // A centreline/far alignment on the parcel side of the near alignment
  // contradicts the reference definitions. Never derive an offset from ROW width.
  if ('frame' in nearBoundary) {
    const near = nearBoundary.frame;
    const inconsistent = (other: RoadFrame) => other.nx * near.nx + other.ny * near.ny <= 0
      || near.inward(other.a) > near.marginMm
      || near.inward({ x: other.a.x + other.ux * other.length, y: other.a.y + other.uy * other.length }) > near.marginMm;
    if ('frame' in farBoundary && inconsistent(farBoundary.frame)) {
      farBoundary = { reason: 'The far legal boundary disagrees with the site-side boundary.' };
    }
    if ('frame' in centreline && inconsistent(centreline.frame)) {
      centreline = { reason: 'The legal centreline disagrees with the site-side boundary.' };
    }
  }
  return { nearBoundary, farBoundary, centreline };
}

function getFrame(
  frames: RoadFrames, key: keyof RoadFrames, ruleId: RuleId,
  site: NormalizedSite, add: AddUnsupported,
): RoadFrame | undefined {
  const result = frames[key];
  if ('reason' in result) {
    add(ruleId, result.reason);
    return undefined;
  }
  const { frame } = result;
  if (frame.grade !== 'primary') add(ruleId, `The supplied finite alignment is graded ${frame.grade}.`);
  if (!frame.coversParcel) {
    add(ruleId, 'Part of the parcel is outside the usable perpendicular extent. The modeled envelope is restricted to the supported span.');
  }
  const status = site.input.frontageRoad.publicStatus;
  if (status.state === 'unknown') add(ruleId, status.reason);
  else if (status.grade !== 'primary') add(ruleId, `Public-road status is graded ${status.grade}.`);
  return frame;
}

function edgeExclusions(parcel: PolygonMm, street: RoadFrame | undefined) {
  const privateEdges: PolygonMm[] = [];
  const streetEdges: PolygonMm[] = [];
  // Whole-building clear ring for the highest modeled option, at every level.
  const clear = bmaClearRingWidthM({ min: 0, max: HEIGHT_CAP_M }) * MM_PER_M;
  const privateClear = PARAMS.bma.privateSides.clearanceM * MM_PER_M;
  for (const ring of [parcel.outer, ...parcel.holes]) {
    for (const [i, a] of ring.entries()) {
      const b = ring[(i + 1) % ring.length]!;
      for (const piece of frontagePieces(a, b, ring === parcel.outer ? street : undefined)) {
        (piece.street ? streetEdges : privateEdges).push(
          finiteCapsule(piece.a, piece.b, piece.street ? clear : privateClear),
        );
      }
    }
  }
  return { privateEdges, streetEdges };
}

interface MeasuredSlice extends EnvelopeSlice {
  readonly areaM2: number;
}

function areaUpperBound(site: NormalizedSite, slices: readonly MeasuredSlice[], topZ: number): Range {
  // A counted plate is modeled at the base of each occupied storey. The
  // 3 m minimum pitch bounds the number of such storeys in this envelope.
  const floors = Math.floor(topZ / MIN_STOREY_HEIGHT_M);
  if (floors === 0) return { min: 0, max: 0 };
  let spatial = 0;
  for (let floor = 1; floor <= floors; floor++) {
    spatial += slices.find(slice => slice.topZ >= floor * MIN_STOREY_HEIGHT_M)?.areaM2 ?? 0;
  }
  const { min, max } = site.siteAreaM2;
  const openFraction = landOpenFraction(site);
  const osr = PARAMS.c5.osrOfGfa;
  const openBudget = site.traceAreaM2 / (1 / floors + osr.num / osr.den);
  const budget = (farArea: number, openArea: number) => Math.min(
    spatial, COUNTED_AREA_CAP_M2, PARAMS.c5.farMax * farArea, openBudget,
    floors * Math.max(0, site.traceAreaM2 - openFraction * openArea),
  );
  return { min: budget(min, max), max: budget(max, min) };
}

export function buildEnvelope(site: NormalizedSite): Envelope {
  const unsupportedByRule = new Map<RuleId, Set<string>>();
  const add: AddUnsupported = (ruleId, reason) => {
    const reasons = unsupportedByRule.get(ruleId) ?? new Set<string>();
    reasons.add(reason);
    unsupportedByRule.set(ruleId, reasons);
  };
  recordEvidenceGaps(site, add);

  const parcel = polygonToMm(site.parcel);
  const frames = prepareRoad(site, parcel);
  if (site.input.scenario === 'documented-site' && 'reason' in frames.nearBoundary) {
    for (const ruleId of ['bma.road-height', 'mr55.road-height', 'bma.road-setback', 'mr55.road-setback',
      'bma.roadside-access', 'mr33.frontage-and-route'] as const) {
      add(ruleId, frames.nearBoundary.reason);
    }
  }
  const additional = site.input.additionalRoadFrontage;
  const modelMr55Road = additional.state === 'unknown' || additional.value === 'none';
  if (additional.state === 'unknown' || additional.value === 'present') {
    add('mr55.road-height', 'MR55 §44 screening assumes one public frontage. MR55 §§45–46 for two roads and corners require separate review.');
    add('mr55.road-setback', 'MR55 §41 screening needs the legal alignment of each applicable frontage.');
  }
  const caat = site.input.overlays.caatMaxHeightM;
  const capZ = caat.state === 'known' && caat.grade !== 'unverified'
    ? Math.min(HEIGHT_CAP_M, caat.value.min) : HEIGHT_CAP_M;
  const exclusions: RuleExclusion[] = [];
  let maximumMarginMm = COMPUTATIONAL_MARGIN_MM;

  const clippingIssue = (ruleId: RuleId) => add(ruleId, 'A component with grid-degenerate topology was omitted.');
  function applyCut(
    allowed: PolygonMm[], mask: PolygonMm[], ruleId: RuleId, baseZ: number, kind: 'exclude' | 'retain',
  ): PolygonMm[] {
    if (!allowed.length || (!mask.length && kind === 'exclude')) return allowed;
    const difference = clipRegion(ClipType.Difference, allowed, mask);
    const intersection = clipRegion(ClipType.Intersection, allowed, mask);
    if (difference.discarded || intersection.discarded) clippingIssue(ruleId);
    const removed = kind === 'exclude' ? intersection.polygons : difference.polygons;
    if (removed.length) exclusions.push({ ruleId, region: toMetricRegion(removed), baseZ, topZ: capZ });
    return kind === 'exclude' ? difference.polygons : intersection.polygons;
  }

  let allowed = [parcel];
  const slices: MeasuredSlice[] = [];
  if (capZ < HEIGHT_CAP_M) {
    exclusions.push({ ruleId: 'overlay.caat-height', region: [site.parcel], baseZ: capZ, topZ: HEIGHT_CAP_M });
  }
  if (capZ > 0) {
    const near = 'frame' in frames.nearBoundary ? frames.nearBoundary.frame : undefined;
    const { privateEdges, streetEdges } = edgeExclusions(parcel, near);
    allowed = applyCut(allowed, privateEdges, 'bma.private-side-openings', 0, 'exclude');
    allowed = applyCut(allowed, streetEdges, 'bma.clear-ring', 0, 'exclude');

    function applyRoad(allowed: PolygonMm[], frame: RoadFrame, distanceM: number, rule: RuleId, baseZ: number): PolygonMm[] {
      maximumMarginMm = Math.max(maximumMarginMm, frame.marginMm);
      const distanceMm = Math.max(0, distanceM * MM_PER_M);
      const fits = (polygon: PolygonMm, pad: number) => polygon.outer.every(p => (
        frame.inward(p) >= distanceMm + pad && frame.along(p) >= pad
        && frame.along(p) <= frame.length - pad
      ));
      if (allowed.every(polygon => fits(polygon, frame.marginMm + 1))) return allowed;
      const clipped = applyCut(allowed, finiteHalfPlane(frame, distanceMm), rule, baseZ, 'retain');
      // A finite slab is convex. Checking all exterior vertices also checks
      // all its edges and interior against the three linear restrictions.
      const safe = clipped.filter(polygon => fits(polygon, frame.marginMm - 4));
      if (safe.length < clipped.length) clippingIssue(rule);
      return safe;
    }

    function applySetback(
      region: PolygonMm[], ruleId: RuleId, requirement: (width: Range) => SetbackRequirement,
    ): PolygonMm[] {
      const row = site.road.rowWidthM;
      if (row.state === 'unknown') {
        add(ruleId, row.reason);
        return region;
      }
      if (row.grade === 'unverified') {
        add(ruleId, 'The legal ROW width is unverified.');
        return region;
      }
      if (row.grade !== 'primary') add(ruleId, `Legal ROW width is graded ${row.grade}.`);
      const setback = requirement(row.value);
      const branches = setback.state === 'determined' ? [setback.requirement]
        : setback.state === 'conditional' ? setback.branches : [];
      if (setback.state !== 'determined') add(ruleId, setback.reason);
      const distances = new Map<'nearBoundary' | 'centreline', number>();
      for (const branch of branches) {
        const key = branch.reference === 'near-boundary' ? 'nearBoundary' : 'centreline';
        distances.set(key, Math.max(distances.get(key) ?? 0, branch.distanceM.max));
      }
      let remaining = region;
      for (const [key, distance] of distances) {
        const frame = getFrame(frames, key, ruleId, site, add);
        if (frame) remaining = applyRoad(remaining, frame, distance, ruleId, 0);
      }
      return remaining;
    }

    allowed = applySetback(allowed, 'bma.road-setback', width => bmaRoadSetback(width, 'triggered'));
    if (modelMr55Road) {
      // The envelope has no building classification. Reserve the adverse distance for each possible reference.
      allowed = applySetback(allowed, 'mr55.road-setback', width => mr55RoadSetback(width, 'indeterminate'));
    }

    const far = getFrame(frames, 'farBoundary', 'bma.road-height', site, add);
    const datum = site.road.roadDatumZ;
    const datumIssue = datum.state === 'unknown' ? datum.reason
      : datum.grade !== 'primary' ? `Road datum is graded ${datum.grade}.` : undefined;
    if (datumIssue !== undefined) add('bma.road-height', datumIssue);
    if (modelMr55Road) {
      // Both height rules use the same finite opposite boundary and evidence conditions.
      getFrame(frames, 'farBoundary', 'mr55.road-height', site, add);
      if (datumIssue !== undefined) add('mr55.road-height', datumIssue);
    }
    const stepped = far !== undefined && datum.state === 'known' && datum.grade !== 'unverified';
    const mr55DatumZ = stepped && modelMr55Road ? mr55RoadHeightDatumZ(datum.value).min : undefined;
    const step = stepped ? BAND_HEIGHT_M : capZ;
    let measured: { polygons: PolygonMm[]; region: EnvelopeSlice['allowed']; area: number } | undefined;
    for (let baseZ = 0; baseZ < capZ; baseZ += step) {
      const topZ = Math.min(baseZ + step, capZ);
      if (stepped) {
        const bmaDistance = (topZ - datum.value.min) / PARAMS.bma.roadHeightFactor;
        const mr55Distance = mr55DatumZ === undefined ? bmaDistance : (topZ - mr55DatumZ) / PARAMS.mr55.roadHeightFactor;
        const ruleId = mr55Distance > bmaDistance ? 'mr55.road-height' : 'bma.road-height';
        allowed = applyRoad(allowed, far, Math.max(bmaDistance, mr55Distance), ruleId, baseZ);
      }
      if (measured?.polygons !== allowed) {
        measured = { polygons: allowed, region: toMetricRegion(allowed), area: areaM2(allowed) };
      }
      slices.push({ baseZ, topZ, allowed: measured.region, areaM2: measured.area });
    }
  } else {
    add('bma.road-height', 'Height envelope is empty under the supplied height cap.');
    add('bma.road-setback', 'Height envelope is empty under the supplied height cap.');
  }

  const unsupported: UnsupportedCondition[] = [...unsupportedByRule].map(([ruleId, reasons]) => ({
    ruleId, reason: [...reasons].join(' '),
  }));
  return {
    revision: site.revision, inputHash: site.inputHash,
    slices: slices.map(({ areaM2: _area, ...slice }) => slice), exclusions, unsupported,
    computationalMarginM: maximumMarginMm / MM_PER_M,
    areaUpperBoundM2: areaUpperBound(site, slices, capZ),
  };
}
