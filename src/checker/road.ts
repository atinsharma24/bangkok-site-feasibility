import { exact, unknown, type CheckResult, type EvidenceGrade, type Evidenced, type NormalizedSite, type Range } from '../contracts';
import {
  atLeast, atMost, bma50Qualifies, bmaRoadHeightCheck, bmaRoadSetback, gate, PARAMS,
} from '../rules';
import { distanceBounds, exactScale, exactSum, finiteRange, orientation, type Point } from './exact';
import { footWithin, GeometryError, hasCommonSpan, lineSquaredDistance, readSegment, type Edge, type Polygon } from './geometry';
import { buildingSubject, InvalidProposal, SITE, type BuildingGeometry } from './model';

interface Alignment {
  readonly edge: Edge;
  readonly siteSide: 1 | -1;
  readonly grade: EvidenceGrade;
}

type AlignmentEvidence = { readonly alignment: Alignment } | { readonly reason: string };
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

export function readRoad(site: NormalizedSite, parcel: Polygon): RoadGeometry {
  const publicStatus = site.input.frontageRoad.publicStatus;
  const second = site.input.additionalRoadFrontage;
  const width = numericRoadEvidence(site, 'rowWidthM');
  const datum = numericRoadEvidence(site, 'roadDatumZ');
  const grades = [publicStatus, second].flatMap((e) => e.state === 'known' ? [e.grade] : []);
  if (publicStatus.state !== 'known' || publicStatus.value !== 'public' ||
      second.state !== 'known' || second.value !== 'none') {
    const reasons = ['Nearest-road geometry requires one evidenced public frontage.'];
    if (publicStatus.state === 'unknown') reasons.push(publicStatus.reason);
    if (second.state === 'unknown') reasons.push(second.reason);
    const missing = { reason: reasons.join(' ') };
    return { near: missing, far: missing, centre: missing, width, datum, grades };
  }
  const near = alignment(site, parcel, 'nearBoundary');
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

export function roadHeight(building: BuildingGeometry, road: RoadGeometry, grade: EvidenceGrade): CheckResult {
  const subject = buildingSubject(building.measures.buildingId);
  const ruleId = 'bma.road-height';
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
      const scalar = bmaRoadHeightCheck(subject, exact(z), road.datum.value, distance, grades);
      const limit = exactSum(road.datum.value, distance, BigInt(PARAMS.bma.roadHeightFactor));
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

export function roadSetback(building: BuildingGeometry, road: RoadGeometry, grade: EvidenceGrade): CheckResult {
  const subject = buildingSubject(building.measures.buildingId);
  const ruleId = 'bma.road-setback';
  if (road.width.state === 'unknown') {
    return gate(ruleId, subject, 'unknown', [grade, ...road.grades], [road.width.reason], 'independent-checker');
  }
  const width = road.width.value;
  const b = building.measures;
  const height = { min: b.roofDeckHeightM.min, max: b.highestPointM.max };
  const qualifies = bma50Qualifies(b.storeys, height);
  const requirement = bmaRoadSetback(width, qualifies);
  const grades = [grade, ...road.grades, road.width.grade];
  if (requirement.state !== 'determined') {
    const reasons = [requirement.reason];
    const limits = PARAMS.bma.setback;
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
    ? exactScale(width, 1, PARAMS.bma.setback.midBandDivisor)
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
    reasons: [`BMA §50 ${branch.branch}: signed perpendicular setback from the legal ${branch.reference}.`],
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
