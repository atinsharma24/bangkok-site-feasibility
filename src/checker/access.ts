import { exact, type CheckResult, type CheckSubject, type EvidenceGrade, type RuleId } from '../contracts';
import { atLeast, gate, PARAMS } from '../rules';
import { METRE, orientation, rationalBounds, units, type Point } from './exact';
import { footWithin, overlaps, rectangle, rectangularBounds, rectangularRing, within, type Polygon } from './geometry';
import { buildingSubject, type BuildingGeometry, type ConceptGeometry } from './model';
import { frontageEdges, type RoadGeometry } from './road';

interface Extents {
  readonly u0: bigint;
  readonly v0: bigint;
  readonly u1: bigint;
  readonly v1: bigint;
}

interface FrontageFrame {
  readonly along: (p: Point) => bigint;
  readonly pointAt: (u: bigint, v: bigint) => Point;
  readonly extents: (polygon: Polygon) => Extents | null;
  readonly region: (e: Extents) => Polygon;
}

function frameFor(road: RoadGeometry): FrontageFrame | null {
  if ('reason' in road.near) return null;
  const { edge, siteSide } = road.near.alignment;
  const horizontal = edge.a.y === edge.b.y;
  if (!horizontal && edge.a.x !== edge.b.x) return null;
  const origin = horizontal ? edge.a.y : edge.a.x;
  const positive = horizontal ? edge.b.x > edge.a.x : edge.b.y < edge.a.y;
  const sign = BigInt(positive ? siteSide : -siteSide);
  const along = (p: Point) => horizontal ? p.x : p.y;
  const pointAt = (u: bigint, v: bigint): Point => {
    const perpendicular = origin + sign * v;
    return horizontal ? { x: u, y: perpendicular } : { x: perpendicular, y: u };
  };
  const extents = (p: Polygon): Extents | null => {
    const b = rectangularBounds(p);
    if (!b) return null;
    const n0 = ((horizontal ? b.y0 : b.x0) - origin) * sign;
    const n1 = ((horizontal ? b.y1 : b.x1) - origin) * sign;
    return {
      u0: horizontal ? b.x0 : b.y0, u1: horizontal ? b.x1 : b.y1,
      v0: n0 < n1 ? n0 : n1, v1: n0 < n1 ? n1 : n0,
    };
  };
  const region = ({ u0, v0, u1, v1 }: Extents): Polygon => {
    const a = pointAt(u0, v0);
    const b = pointAt(u1, v1);
    return rectangle(a.x < b.x ? a.x : b.x, a.y < b.y ? a.y : b.y, a.x > b.x ? a.x : b.x, a.y > b.y ? a.y : b.y);
  };
  return { along, pointAt, extents, region };
}

function connectsToFrontage(
  u0: bigint, u1: bigint, frame: FrontageFrame, road: RoadGeometry, parcel: Polygon,
): boolean {
  if ('reason' in road.near) return false;
  const near = road.near.alignment.edge;
  if (!footWithin(frame.pointAt(u0, 0n), near) || !footWithin(frame.pointAt(u1, 0n), near)) return false;
  const spans = frontageEdges(parcel, road).map(({ a, b }) => {
    const x = frame.along(a);
    const y = frame.along(b);
    return x < y ? { lo: x, hi: y } : { lo: y, hi: x };
  }).sort((a, b) => a.lo < b.lo ? -1 : a.lo > b.lo ? 1 : 0);
  let reached = u0;
  for (const { lo, hi } of spans) {
    if (lo <= reached && hi > reached) reached = hi;
    if (reached >= u1) return true;
  }
  return false;
}

interface AccessContext {
  readonly geometry: ConceptGeometry;
  readonly subject: CheckSubject;
  readonly grades: readonly EvidenceGrade[];
  readonly parcel: Polygon;
  readonly road: RoadGeometry;
  readonly frame: FrontageFrame | null;
  readonly footprint: Polygon | null;
  readonly face: Extents | null;
}

export function accessContext(
  building: BuildingGeometry, geometry: ConceptGeometry, parcel: Polygon, road: RoadGeometry, grade: EvidenceGrade,
): AccessContext {
  const frame = frameFor(road);
  const ground = building.floors.find(({ floor }) => floor.level === 0)?.region;
  const outline = building.roof?.length === 1 ? building.roof[0]! : null;
  const hasSimpleBuilding = geometry.buildings.length === 1 && building.storeyScope.length === 0 &&
    outline !== null && ground !== undefined && within([outline], ground) && within(ground, [outline]);
  const footprint = hasSimpleBuilding ? outline : null;
  return {
    geometry,
    subject: buildingSubject(building.measures.buildingId),
    grades: [grade, ...road.grades, ...('alignment' in road.near ? [road.near.alignment.grade] : [])],
    parcel,
    road,
    frame,
    footprint,
    face: footprint === null ? null : frame?.extents(footprint) ?? null,
  };
}

function result(a: AccessContext, id: RuleId, status: 'pass' | 'unknown', reason: string): CheckResult {
  return gate(id, a.subject, status, a.grades, [reason], 'independent-checker');
}

export function roadsideAccess(a: AccessContext): CheckResult {
  const id = 'bma.roadside-access';
  const { face, frame, parcel, road } = a;
  if (face === null || frame === null) {
    return result(a, id, 'unknown', 'Roadside façade verification needs a supported single rectangular building and authenticated frontage.');
  }
  const width = face.u1 - face.u0;
  const depth = face.v1 - face.v0;
  const perimeter = 2n * (width + depth);
  // Where the complete street-facing edge has a clear direct connection to the
  // legal frontage, the reported façade alternative can be proved.
  if (8n * width > perimeter && face.v0 >= 0n && face.v0 <= 20n * METRE &&
      connectsToFrontage(face.u0, face.u1, frame, road, parcel) &&
      (face.v0 === 0n || within([frame.region({ ...face, v0: 0n, v1: face.v0 })], [parcel]))) {
    return result(a, id, 'pass', 'The rectangular street façade exceeds one eighth of the perimeter and is within 20 m of the public way.');
  }
  return result(a, id, 'unknown', 'The street façade alternative could not be established. The §53 front clear-width and link alternative needs additional geometry and interpretation.');
}

export function rearWalkway(a: AccessContext): CheckResult {
  const id = 'bma.rear-walkway';
  const { face, frame, geometry, parcel } = a;
  if (face === null || frame === null) {
    return result(a, id, 'unknown', 'The 2 m office rear walkway needs a supported building and an identifiable rear face.');
  }
  const strip = frame.region({ ...face, v0: face.v1, v1: face.v1 + 2n * METRE });
  if (within([strip], [parcel]) && within([strip], geometry.hardscape)) {
    return result(a, id, 'pass', 'A continuous uncovered hardscape strip at least 2 m wide reaches the full rectangular rear face. Office-only applicability is a declared assumption.');
  }
  return result(a, id, 'unknown', 'A continuous uncovered 2 m hardscape walkway along the full rear face was not demonstrated.');
}

export function accessStrip(a: AccessContext): CheckResult {
  const id = 'mr33.site-access-strip';
  const { face, frame, geometry, parcel, road } = a;
  if (face === null || frame === null || face.v0 <= 0n) {
    return result(a, id, 'unknown', 'The MR33 strip verifier needs a supported rectangular building separated from authenticated frontage.');
  }
  let greatestWidth = 0n;
  for (const p of geometry.access.get(id) ?? []) {
    const strip = frame.extents(p);
    if (strip === null || strip.v0 !== 0n || strip.v1 !== face.v0 ||
        strip.u0 < face.u0 || strip.u1 > face.u1 ||
        !connectsToFrontage(strip.u0, strip.u1, frame, road, parcel) ||
        overlaps([p], geometry.planting)) continue;
    const width = strip.u1 - strip.u0;
    if (width > greatestWidth) greatestWidth = width;
  }
  if (greatestWidth === 0n) {
    return result(a, id, 'unknown', 'No single declared rectangular clear strip was shown from legal frontage to the building face.');
  }
  const measurement = atLeast({
    ruleId: id, subject: a.subject, actual: rationalBounds(greatestWidth, METRE),
    limit: exact(PARAMS.mr33.minStripM), units: 'm', inputGrades: a.grades,
    reasons: ['Measured the width of the widest verified direct declared strip.'],
  });
  if (measurement.status === 'fail') {
    return { ...measurement, status: 'unknown', producedBy: 'independent-checker',
      reasons: [...measurement.reasons, 'The measured strip is undersized. Other access layouts are outside this verifier.'] };
  }
  return { ...measurement, producedBy: 'independent-checker' };
}

export function trafficLoop(a: AccessContext): CheckResult {
  const id = 'mr33.traffic-loop';
  const { footprint, geometry, parcel } = a;
  const bounds = footprint && rectangularBounds(footprint);
  if (!bounds) return result(a, id, 'unknown', 'The loop verifier needs a supported single rectangular building.');
  const required = rectangularRing(bounds, units(PARAMS.mr33.trafficLoopM));
  const declarations = geometry.access.get(id) ?? [];
  if (within([required], [parcel]) && within([required], geometry.hardscape) && within([required], declarations)) {
    return result(a, id, 'pass', 'The declared uncovered traffic surface and hardscape contain a complete 6 m rectangular ring, including its corners.');
  }
  return result(a, id, 'unknown', 'A complete uncovered 6 m traffic loop could not be verified from the declared surface and hardscape.');
}

/** Parcel edges on the ROW line may continue beyond its authenticated extent. */
export function privateBoundary(parcel: Polygon, road: RoadGeometry) {
  if ('reason' in road.near) return null;
  const near = road.near.alignment.edge;
  const front = new Set(frontageEdges(parcel, road));
  if (front.size === 0) return null;
  const privateEdges = parcel.edges.filter((edge, i) =>
    i >= parcel.outer.length || orientation(near.a, near.b, edge.a) !== 0n || orientation(near.a, near.b, edge.b) !== 0n,
  );
  const extentIncomplete = privateEdges.length + front.size !== parcel.edges.length ||
    [...front].some(({ a, b }) => !footWithin(a, near) || !footWithin(b, near));
  return { privateEdges, extentIncomplete, grade: road.near.alignment.grade };
}
