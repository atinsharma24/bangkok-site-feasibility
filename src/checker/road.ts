import { exact, unknown, type CheckResult, type EvidenceGrade, type Evidenced, type NormalizedSite, type Range, type XY } from '../contracts';
import { matchesProjectedSegment } from '../geometry/projection';
import {
  atLeast, atMost, bma50Qualifies, bmaRoadHeightCheck, bmaRoadSetback, gate, mr55RoadHeightCheck, mr55RoadHeightDatumZ,
  mr55RoadSetback, mr55Section41Qualifies, PARAMS,
} from '../rules';
import { SQUARE_METRE, delta, distanceBounds, dot, exactScale, exactSum, finiteRange, orientation, type Point } from './exact';
import { footWithin, GeometryError, hasCommonSpan, lineSquaredDistance, readSegment, type Edge, type Polygon } from './geometry';
import { buildingSubject, InvalidProposal, SITE, type BuildingGeometry } from './model';

interface Alignment {
  readonly edge: Edge;
  readonly siteSide: 1 | -1;
  readonly grade: EvidenceGrade;
}

type AlignmentEvidence = { readonly alignment: Alignment; readonly contactLengthUpperM?: number } | { readonly reason: string };
type AlignmentKey = 'nearBoundary' | 'farBoundary' | 'centreline';

export interface RoadGeometry {
  readonly near: AlignmentEvidence;
  readonly far: AlignmentEvidence;
  readonly centre: AlignmentEvidence;
  readonly width: Evidenced<Range>;
  readonly datum: Evidenced<Range>;
  readonly grades: readonly EvidenceGrade[];
}

function numericRoadEvidence(site: NormalizedSite, key: 'rowWidthM' | 'roadDatumZ'): Evidenced<Range> {
  const raw = site.input.frontageRoad[key];
  const projected = site.road[key];
  if (raw.state === 'unknown') return raw;
  if (projected.state === 'unknown') return projected;
  const lowerBound = key === 'rowWidthM' ? Number.MIN_VALUE : -Infinity;
  if (!finiteRange(raw.value, lowerBound) || !finiteRange(projected.value, lowerBound)) {
    return unknown(`Invalid frontage road interval for ${key}.`);
  }
  if (raw.value.min !== projected.value.min || raw.value.max !== projected.value.max || raw.grade !== projected.grade) {
    return unknown(`Declared and normalized road evidence disagree for ${key}.`);
  }
  return raw;
}

function side(edge: Edge, p: Point): number {
  const value = orientation(edge.a, edge.b, p);
  return value === 0n ? 0 : value > 0n ? 1 : -1;
}

function alignment(site: NormalizedSite, parcel: Polygon, key: AlignmentKey): AlignmentEvidence {
  const original = site.input.frontageRoad[key];
  const projected = site.road[key];
  if (original.state === 'unknown') return { reason: original.reason };
  if (projected.state === 'unknown') return { reason: projected.reason };
  if (original.grade !== projected.grade) return { reason: `Declared and projected ${key} grades disagree.` };
  if (site.input.scenario === 'documented-site' &&
      ['assumption', 'unverified', 'illustrative'].includes(original.grade)) {
    return { reason: `The supplied ${key} grade does not authenticate the legal alignment extent.` };
  }
  let edge: Edge;
  try {
    edge = readSegment(projected.value, key);
  } catch (error) {
    if (error instanceof GeometryError) throw new InvalidProposal('site.additional-frontage', SITE, error.message);
    throw error;
  }
  const signs = new Set(parcel.outer.map((p) => side(edge, p)).filter((s) => s !== 0));
  if (signs.size !== 1) return { reason: `The ${key} does not establish one signed parcel side.` };
  const siteSide = signs.has(1) ? 1 : -1;
  return { alignment: { edge, siteSide, grade: original.grade } };
}

function gridPoint({ x, y }: XY): Point | null {
  const mx = Math.round(x * 1000);
  const my = Math.round(y * 1000);
  if (!Number.isSafeInteger(mx) || !Number.isSafeInteger(my) || mx / 1000 !== x || my / 1000 !== y) return null;
  return { x: BigInt(mx), y: BigInt(my) };
}

/** Find the longest contiguous contact span in dot-product units on the millimetre grid. */
function contactSpan(outer: readonly Point[], near: Edge, lengthSquared: bigint): bigint {
  const direction = delta(near.b, near.a);
  const positions = outer.map(p => {
    const cross = orientation(near.a, near.b, p);
    return cross * cross <= 4n * lengthSquared ? dot(delta(p, near.a), direction) : null;
  });
  const intervals = positions.flatMap((a, i) => {
    const b = positions[(i + 1) % positions.length]!;
    if (a === null || b === null) return [];
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const start = lo < 0n ? 0n : lo;
    const end = hi > lengthSquared ? lengthSquared : hi;
    return end > start ? [{ start, end }] : [];
  }).sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0);

  let start = 0n;
  let end = 0n;
  let longest = 0n;
  for (const interval of intervals) {
    if (interval.start > end) start = interval.start;
    if (interval.end > end) end = interval.end;
    if (end - start > longest) longest = end - start;
  }
  return longest;
}

function documentedNear(site: NormalizedSite): AlignmentEvidence {
  const raw = site.input.frontageRoad.nearBoundary;
  const projected = site.road.nearBoundary;
  if (raw.state === 'unknown') return { reason: raw.reason };
  if (projected.state === 'unknown') return { reason: projected.reason };
  if (raw.grade !== projected.grade || !matchesProjectedSegment(raw.value, projected.value)) {
    return { reason: 'Declared and projected near ROW boundary evidence disagree.' };
  }
  if (raw.grade !== 'primary') return { reason: `The near ROW boundary grade (${raw.grade}) does not authenticate frontage.` };

  // The normalizer serializes integer millimetres as binary64 metres. Recover
  // that grid for frontage only. Building geometry retains exact binary64 semantics.
  const a = gridPoint(projected.value.a);
  const b = gridPoint(projected.value.b);
  const outer = site.parcel.outer.map(gridPoint);
  if (site.quantumM !== 0.001 || !a || !b || outer.some(p => p === null)) {
    return { reason: 'Documented frontage needs a normalized millimetre grid.' };
  }
  const direction = delta(b, a);
  const lengthSquared = dot(direction, direction);
  if (lengthSquared === 0n) return { reason: 'The near ROW boundary has coincident endpoints.' };
  const points = outer.filter(p => p !== null);
  const span = contactSpan(points, { a, b }, lengthSquared);
  if (span === 0n) {
    throw new InvalidProposal('bma.roadside-access', SITE,
      'Documented frontage must have positive-length contact with the parcel outer boundary.');
  }

  const offsets = points.map(p => orientation(a, b, p));
  const origin = a.x < b.x || (a.x === b.x && a.y < b.y) ? a : b;
  const maxDistanceSquared = points.reduce((max, p) => {
    const d = delta(p, origin);
    const squared = dot(d, d);
    return squared > max ? squared : max;
  }, 0n);
  // Apply the endpoint allowance about the same geometric end in either direction.
  const axisErrorMm = BigInt(Math.ceil(4 * Math.sqrt(Number(maxDistanceSquared) / Number(lengthSquared))));
  const sideLimitSquared = (axisErrorMm + 2n) ** 2n * lengthSquared;
  const positive = offsets.every(c => c >= 0n) && offsets.some(c => c * c > sideLimitSquared);
  const negative = offsets.every(c => c <= 0n) && offsets.some(c => c * c > sideLimitSquared);
  if (!positive && !negative) return { reason: 'The near ROW boundary does not establish one signed parcel side.' };

  // The 32 mm computational margin also bounds the envelope's usable span.
  const minimumLengthMm = 2n * (32n + axisErrorMm) + 2n;
  if (lengthSquared < minimumLengthMm ** 2n) {
    return { reason: 'The finite near ROW boundary is too short for the grid and endpoint allowance.' };
  }
  return {
    alignment: { edge: readSegment(projected.value, 'nearBoundary'), siteSide: positive ? 1 : -1, grade: raw.grade },
    contactLengthUpperM: distanceBounds({ numerator: span ** 2n * SQUARE_METRE, denominator: lengthSquared * 1000000n }).max,
  };
}

export function readRoad(site: NormalizedSite, parcel: Polygon): RoadGeometry {
  const publicStatus = site.input.frontageRoad.publicStatus;
  const second = site.input.additionalRoadFrontage;
  const width = numericRoadEvidence(site, 'rowWidthM');
  const datum = numericRoadEvidence(site, 'roadDatumZ');
  const grades = [publicStatus, second].flatMap((e) => e.state === 'known' ? [e.grade] : []);
  const documented = site.input.scenario === 'documented-site';
  const unavailable = (missing: { reason: string }): RoadGeometry => ({
    near: missing, far: missing, centre: missing, width: documented ? unknown(missing.reason, width.citations) : width, datum, grades,
  });
  if (publicStatus.state !== 'known' || publicStatus.value !== 'public' ||
      second.state !== 'known' || second.value !== 'none') {
    const reasons = ['Nearest-road geometry requires one evidenced public frontage.'];
    if (publicStatus.state === 'unknown') reasons.push(publicStatus.reason);
    if (second.state === 'unknown') reasons.push(second.reason);
    return unavailable({ reason: reasons.join(' ') });
  }
  const near = documented ? documentedNear(site) : alignment(site, parcel, 'nearBoundary');
  if (documented && 'reason' in near) return unavailable(near);
  const otherSideOfNear = (candidate: AlignmentEvidence, label: string): AlignmentEvidence => {
    if ('reason' in candidate || 'reason' in near) return candidate;
    const n = near.alignment;
    const c = candidate.alignment;
    if ([c.edge.a, c.edge.b].some((p) => side(n.edge, p) * n.siteSide >= 0) ||
        [n.edge.a, n.edge.b].some((p) => side(c.edge, p) * c.siteSide <= 0)) {
      return { reason: `The ${label} and near ROW boundary have inconsistent signed ordering.` };
    }
    return candidate;
  };
  let far = otherSideOfNear(alignment(site, parcel, 'farBoundary'), 'far ROW boundary');
  let centre = otherSideOfNear(alignment(site, parcel, 'centreline'), 'centreline');
  if ('alignment' in centre && 'alignment' in far) {
    const f = far.alignment;
    const c = centre.alignment;
    if ([c.edge.a, c.edge.b].some((p) => side(f.edge, p) * f.siteSide <= 0) ||
        [f.edge.a, f.edge.b].some((p) => side(c.edge, p) * c.siteSide >= 0)) {
      centre = { reason: 'The centreline and far ROW boundary have inconsistent signed ordering.' };
      if ('reason' in near) far = centre;
    }
  }
  return { near, far, centre, width, datum, grades };
}

export function frontageEdges(parcel: Polygon, road: RoadGeometry): readonly Edge[] {
  if ('reason' in road.near) return [];
  const near = road.near.alignment.edge;
  return parcel.edges.slice(0, parcel.outer.length).filter((edge) => hasCommonSpan(edge, near));
}

export function signedRoadDistance(p: Point, reference: Alignment): Range {
  const sign = side(reference.edge, p) * reference.siteSide;
  return distanceBounds(lineSquaredDistance(p, reference.edge), sign);
}

function elevationBands(building: BuildingGeometry) {
  return [
    ...building.masses.map(({ mass, region }) => ({ region, id: mass.id, z: mass.topZ })),
    ...building.floors.map(({ floor, region }) => ({ region, id: floor.id, z: floor.floorZ })),
  ];
}

const priority: Partial<Record<CheckResult['status'], number>> = { fail: 3, conditional: 2, pass: 1 };

function mostAdverse(a: CheckResult | null, b: CheckResult): CheckResult {
  if (a === null) return b;
  const order = (priority[b.status] ?? 0) - (priority[a.status] ?? 0);
  if (order > 0 || (order === 0 && (b.margin ?? Infinity) < (a.margin ?? Infinity))) return b;
  return a;
}

/** Which instrument's road rule to evaluate. Each keeps its own parameters, datum and trigger. */
export type RoadInstrument = 'bma' | 'mr55';

const HEIGHT_RULES = {
  bma: {
    ruleId: 'bma.road-height',
    datum: (d: Range): Range => d,
    factor: PARAMS.bma.roadHeightFactor,
    scalar: bmaRoadHeightCheck,
    notes: [] as readonly string[],
  },
  mr55: {
    ruleId: 'mr55.road-height',
    datum: mr55RoadHeightDatumZ,
    factor: PARAMS.mr55.roadHeightFactor,
    scalar: mr55RoadHeightCheck,
    notes: [
      'MR55 §44 datum: the lower of road level and constructed ground (site datum 0).',
      'MR68 rooftop-structure exception not claimed: every mass, incl. parapets and roof structures, is checked.',
      'MR55 §§45–46 (two roads / corners) not modeled; the single evidenced frontage is taken as the nearest public road.',
    ] as readonly string[],
  },
} as const;

const SETBACK_RULES = {
  bma: {
    ruleId: 'bma.road-setback', label: 'BMA §50', params: PARAMS.bma.setback,
    qualifies: bma50Qualifies, requirement: bmaRoadSetback,
  },
  mr55: {
    ruleId: 'mr55.road-setback', label: 'MR55 §41', params: PARAMS.mr55.setback,
    qualifies: mr55Section41Qualifies, requirement: mr55RoadSetback,
  },
} as const;

export function roadHeight(
  building: BuildingGeometry, road: RoadGeometry, grade: EvidenceGrade, instrument: RoadInstrument = 'bma',
): CheckResult {
  const result = roadHeightRule(building, road, grade, instrument);
  const notes = HEIGHT_RULES[instrument].notes;
  return notes.length === 0 ? result : { ...result, reasons: [...result.reasons, ...notes] };
}

function roadHeightRule(
  building: BuildingGeometry, road: RoadGeometry, grade: EvidenceGrade, instrument: RoadInstrument,
): CheckResult {
  const subject = buildingSubject(building.measures.buildingId);
  const rule = HEIGHT_RULES[instrument];
  const ruleId = rule.ruleId;
  if ('reason' in road.far || road.datum.state === 'unknown') {
    const reasons = [
      ...('reason' in road.far ? [road.far.reason] : []),
      ...(road.datum.state === 'unknown' ? [road.datum.reason] : []),
    ];
    return gate(ruleId, subject, 'unknown', [grade, ...road.grades], reasons, 'independent-checker');
  }
  const reference = road.far.alignment;
  const grades = [grade, ...road.grades, reference.grade, road.datum.grade];
  let worst: CheckResult | null = null;
  let beyondExtent = false;
  for (const { region, z, id } of elevationBands(building)) {
    for (const p of region.flatMap((poly) => poly.outer)) {
      if (!footWithin(p, reference.edge)) {
        beyondExtent = true;
        continue;
      }
      const distance = signedRoadDistance(p, reference);
      if (!finiteRange(distance)) {
        return gate(ruleId, subject, 'unknown', grades, ['The signed road distance exceeds the finite numerical range.'], 'independent-checker');
      }
      const scalar = rule.scalar(subject, exact(z), road.datum.value, distance, grades);
      const limit = exactSum(rule.datum(road.datum.value), distance, BigInt(rule.factor));
      if (!finiteRange(limit)) {
        return gate(ruleId, subject, 'unknown', grades, ['Road height limit exceeds the finite numerical range.'], 'independent-checker');
      }
      const comparison = atMost({
        ...scalar, actual: exact(z), limit, units: 'm',
        reasons: [scalar.reasons[0]!, `Controlling vertex of "${id}" uses the signed perpendicular to the far ROW alignment.`],
      });
      worst = mostAdverse(worst, { ...comparison, producedBy: 'independent-checker' });
    }
  }
  if (beyondExtent) {
    const reason = 'One or more perpendicular feet fall outside the authenticated far ROW alignment extent.';
    if (worst?.status === 'fail') return { ...worst, reasons: [...worst.reasons, reason] };
    return gate(ruleId, subject, 'conditional', grades, [reason], 'independent-checker');
  }
  return worst ?? gate(ruleId, subject, 'unknown', grades, ['No road height measurement is available.'], 'independent-checker');
}

export function roadSetback(
  building: BuildingGeometry, road: RoadGeometry, grade: EvidenceGrade, instrument: RoadInstrument = 'bma',
): CheckResult {
  const subject = buildingSubject(building.measures.buildingId);
  const rule = SETBACK_RULES[instrument];
  const ruleId = rule.ruleId;
  if (road.width.state === 'unknown') {
    return gate(ruleId, subject, 'unknown', [grade, ...road.grades], [road.width.reason], 'independent-checker');
  }
  const width = road.width.value;
  const b = building.measures;
  const height = { min: b.roofDeckHeightM.min, max: b.highestPointM.max };
  const qualifies = rule.qualifies(b.storeys, height);
  const requirement = rule.requirement(width, qualifies);
  const grades = [grade, ...road.grades, road.width.grade];
  if (requirement.state !== 'determined') {
    const reasons = [requirement.reason];
    if (instrument === 'mr55' && qualifies === 'indeterminate') {
      reasons.push('MR55 §41 category membership (commercial/public/etc.) is not modeled; qualification stays indeterminate.');
    }
    const limits = rule.params;
    if (requirement.state === 'conditional' &&
        width.min < limits.qualifyingBelowRowM && width.max > limits.midBandMaxRowM &&
        qualifies !== 'not-triggered') {
      reasons.push('The interval also includes the qualifying 10–20 m near-boundary branch.');
    }
    return gate(ruleId, subject, requirement.state === 'conditional' ? 'conditional' : 'unknown', grades, reasons, 'independent-checker');
  }
  const branch = requirement.requirement;
  const evidence = branch.reference === 'centreline' ? road.centre : road.near;
  if ('reason' in evidence) return gate(ruleId, subject, 'unknown', grades, [evidence.reason], 'independent-checker');
  const reference = evidence.alignment;
  const limit = branch.branch === 'qualifying-10-20'
    ? exactScale(width, 1, rule.params.midBandDivisor)
    : branch.distanceM;
  let minimum: Range | null = null;
  let beyondExtent = false;
  for (const { region, z } of elevationBands(building)) {
    if (z < 0) continue;
    for (const p of region.flatMap((poly) => poly.outer)) {
      if (!footWithin(p, reference.edge)) {
        beyondExtent = true;
        continue;
      }
      const distance = signedRoadDistance(p, reference);
      if (!finiteRange(distance)) {
        return gate(ruleId, subject, 'unknown', grades, ['The signed setback exceeds the finite numerical range.'], 'independent-checker');
      }
      minimum = minimum === null ? distance : {
        min: Math.min(minimum.min, distance.min), max: Math.min(minimum.max, distance.max),
      };
    }
  }
  const measured = minimum === null ? null : atLeast({
    ruleId, subject, actual: minimum, limit, units: 'm', inputGrades: [...grades, reference.grade],
    reasons: [`${rule.label} ${branch.branch}: signed perpendicular setback from the legal ${branch.reference}.`],
  });
  if (beyondExtent) {
    const reason = `One or more perpendicular feet fall outside the authenticated ${branch.reference} extent.`;
    if (measured?.status === 'fail') {
      return { ...measured, producedBy: 'independent-checker', reasons: [...measured.reasons, reason] };
    }
    return gate(ruleId, subject, 'conditional', [...grades, reference.grade], [reason], 'independent-checker');
  }
  return measured === null
    ? gate(ruleId, subject, 'unknown', grades, ['No road setback measurement is available.'], 'independent-checker')
    : { ...measured, producedBy: 'independent-checker' };
}
