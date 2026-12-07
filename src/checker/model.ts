import type {
  Building, BuildingMeasures, CheckSubject, Concept, EvidenceGrade, FloorPlate, Mass,
  NormalizedSite, Range, RuleId,
} from '../contracts';
import { exact } from '../contracts';
import { areaBounds, finiteRange } from './exact';
import { area2, GeometryError, nestedUnion, overlaps, readRegion, within, type Polygon, type Region } from './geometry';

export const SITE: CheckSubject = { kind: 'site' };
export const buildingSubject = (buildingId: string): CheckSubject => ({ kind: 'building', buildingId });

export class InvalidProposal extends Error {
  constructor(readonly ruleId: RuleId, readonly subject: CheckSubject, reason: string) {
    super(reason);
  }
}

interface FloorGeometry {
  readonly floor: FloorPlate;
  readonly region: Region;
}

interface MassGeometry {
  readonly mass: Mass;
  readonly region: Region;
}

export interface BuildingGeometry {
  readonly measures: BuildingMeasures;
  readonly floors: readonly FloorGeometry[];
  readonly masses: readonly MassGeometry[];
  readonly countedArea2: bigint;
  readonly roof: Region | null;
  readonly storeyScope: readonly string[];
}

export interface SiteGeometry {
  readonly parcel: Polygon;
  readonly trace: Range;
  readonly siteArea: Range;
  readonly grade: EvidenceGrade;
}

export interface ConceptGeometry {
  readonly buildings: readonly BuildingGeometry[];
  readonly roof: Region | null;
  readonly planting: Region;
  readonly hardscape: Region;
  readonly access: ReadonlyMap<RuleId, Region>;
  readonly mixedUse: boolean;
}

function requireModel(
  condition: unknown, ruleId: RuleId, subject: CheckSubject, reason: string,
): asserts condition {
  if (!condition) throw new InvalidProposal(ruleId, subject, reason);
}

const hasId = (value: string) => typeof value === 'string' && value.trim().length > 0;
const positiveArea = (r: Range) => finiteRange(r, 0) && r.min > 0;

/** A small binary64 roundoff allowance for echoed claims only. */
export function agreesWithClaim(claim: number, measured: Range): boolean {
  if (!Number.isFinite(claim) || claim < 0) return false;
  const roundoff = 32 * Number.EPSILON * Math.max(Math.abs(measured.min), Math.abs(measured.max));
  return claim >= measured.min - roundoff && claim <= measured.max + roundoff;
}

function checkedRegion(
  input: Parameters<typeof readRegion>[0], path: string, required: boolean,
  ruleId: RuleId, subject: CheckSubject,
): Region {
  try {
    return readRegion(input, path, required);
  } catch (error) {
    if (error instanceof GeometryError) throw new InvalidProposal(ruleId, subject, error.message);
    throw error;
  }
}

export function validateIdentity(site: NormalizedSite, concept: Concept): void {
  requireModel(
    site?.input?.frontageRoad && site.input.overlays && site.road && site.projection && concept,
    'site.area-reconciliation', SITE, 'Missing normalized site or concept identity fields.',
  );
  requireModel(
    Number.isSafeInteger(site.revision) && site.revision >= 0 &&
      site.revision === site.input.revision && concept.revision === site.revision &&
      hasId(site.inputHash) && concept.inputHash === site.inputHash && hasId(concept.id),
    'site.area-reconciliation', SITE, 'Concept identity does not match the normalized site revision and input hash.',
  );
  requireModel(
    site.input.zone === 'C-5-6',
    'site.zone-membership', SITE, 'Only the C-5-6 zone is supported.',
  );
  requireModel(
    (site.input.use === 'condo' || site.input.use === 'office') && concept.use === site.input.use,
    'c5.use-permitted', SITE, 'Concept use does not match the normalized site use.',
  );
  requireModel(
    concept.kind === 'broad-lower-block' || concept.kind === 'stepped-block' || concept.kind === 'tower',
    'site.area-reconciliation', SITE, 'Unrecognized concept kind.',
  );
  requireModel(
    hasId(site.road.id) && site.road.id === site.input.frontageRoad.id,
    'site.additional-frontage', SITE, 'Projected road identity does not match the declared frontage road.',
  );
  requireModel(
    Number.isFinite(site.quantumM) && site.quantumM > 0 &&
      site.projection.kind === 'tmerc' && site.projection.ellipsoid === 'WGS84' && hasId(site.projection.id) &&
      Number.isFinite(site.projection.lon0Deg) && Number.isFinite(site.projection.lat0Deg) &&
      Number.isFinite(site.projection.k0) && site.projection.k0 > 0 &&
      Number.isFinite(site.projection.falseEastingM) && Number.isFinite(site.projection.falseNorthingM),
    'site.area-reconciliation', SITE, 'Invalid normalized metric projection or quantum.',
  );
}

export function readSite(site: NormalizedSite): SiteGeometry {
  const parcel = checkedRegion([site.parcel], 'parcel', true, 'site.area-reconciliation', SITE)[0]!;
  const trace = areaBounds(parcel.area2);
  const deed = site.input.deedAreaM2;
  requireModel(
    positiveArea(trace) && deed != null &&
      (deed.state === 'unknown' || positiveArea(deed.value)) && positiveArea(site.siteAreaM2),
    'site.area-reconciliation', SITE, 'Trace, normalized site area and any known deed area must be positive finite intervals.',
  );
  const siteArea = deed.state === 'known' ? {
    min: Math.min(trace.min, deed.value.min),
    max: Math.max(trace.max, deed.value.max),
  } : trace;
  requireModel(
    agreesWithClaim(site.traceAreaM2, trace) &&
      agreesWithClaim(site.siteAreaM2.min, exact(siteArea.min)) &&
      agreesWithClaim(site.siteAreaM2.max, exact(siteArea.max)),
    'site.area-reconciliation', SITE, 'Normalized trace or deed/trace interval disagrees with the independently measured parcel.',
  );
  const provenance = site.input.parcelProvenance;
  const grade = site.input.scenario === 'illustrative' || provenance === 'synthetic-fixture' ? 'illustrative'
    : provenance === 'surveyed' ? 'primary'
    : provenance === 'approximate-trace' ? 'secondary' : 'unverified';
  return { parcel, trace, siteArea, grade };
}

function validateFloorBands(
  building: Building, floors: readonly FloorGeometry[], masses: readonly MassGeometry[],
): readonly string[] {
  const subject = buildingSubject(building.id);
  const occupied = masses.filter(({ mass }) => mass.kind === 'occupied');
  requireModel(occupied.length > 0, 'c5.far', subject, 'Building has floors but no occupied mass.');
  const occupiedTop = occupied.reduce((height, { mass }) => Math.max(height, mass.topZ), -Infinity);
  requireModel(
    building.roofDeckZ === occupiedTop,
    'c5.far', subject, 'Claimed roof deck differs from the top of the highest occupied band.',
  );
  const reasons = new Set<string>();
  for (const [i, { floor, region }] of floors.entries()) {
    const nextZ = floors[i + 1]?.floor.floorZ ?? occupiedTop;
    const afterFloor = occupied.filter(({ mass }) => mass.baseZ === floor.floorZ && mass.topZ === nextZ);
    // The declared finished-floor elevation must be a slice boundary of a
    // corresponding occupied volume. A plate alone cannot create another storey.
    const adjacent = occupied.filter(({ mass, region: footprint }) =>
      (mass.baseZ === floor.floorZ || mass.topZ === floor.floorZ) && overlaps(region, footprint),
    );
    requireModel(
      adjacent.length > 0,
      'c5.far', subject, `Floor "${floor.id}" has no corresponding occupied slab boundary.`,
    );
    if (afterFloor.length > 0) {
      const footprint = afterFloor.flatMap((band) => band.region);
      requireModel(
        within(footprint, region),
        'c5.far', subject, `Floor "${floor.id}" omits part of its corresponding occupied footprint.`,
      );
      if (area2(footprint) < area2(region)) {
        reasons.add('Floor outlines extend beyond their occupied bands. The contract does not identify terraces or balconies separately.');
      }
    } else {
      reasons.add('The occupied mass does not map one-to-one onto consecutive finished floor elevations.');
    }
    if (i > 0 && !within(region, floors[i - 1]!.region)) {
      reasons.add('Non-nested floor outlines require an additional floor and occupancy interpretation.');
    }
  }
  for (const { mass, region } of occupied) {
    const associated = floors.some(({ floor, region: outline }) =>
      (floor.floorZ === mass.baseZ || floor.floorZ === mass.topZ) && overlaps(outline, region),
    );
    requireModel(associated, 'c5.far', subject, `Occupied mass "${mass.id}" has no corresponding floor outline.`);
  }
  if (floors.some(({ floor }) => floor.level < 0)) {
    reasons.add('Below-grade plates are present. The contract does not define how basement storeys affect legal storey triggers.');
  }
  return [...reasons];
}

function readBuilding(
  b: Building, i: number, parcel: Polygon, identify: (id: string, path: string) => void,
): BuildingGeometry {
  const path = `buildings[${i}]`;
  requireModel(b != null, 'c5.far', SITE, `Missing building at ${path}.`);
  identify(b.id, path);
  const subject = buildingSubject(b.id);
  const floors: FloorGeometry[] = [];
  const masses: MassGeometry[] = [];
  const levels = new Set<number>();
  const elevations = new Set<number>();
  requireModel(Array.isArray(b.floors) && b.floors.length > 0, 'c5.far', subject, 'Building requires at least one floor.');
  requireModel(Array.isArray(b.masses) && b.masses.length > 0, 'c5.far', subject, 'Building requires at least one mass.');
  requireModel(Number.isFinite(b.roofDeckZ) && b.roofDeckZ > 0, 'c5.far', subject, 'Roof deck must have a finite elevation above grade.');
  for (const [j, floor] of b.floors.entries()) {
    const prefix = `${path}.floors[${j}]`;
    requireModel(floor != null, 'c5.far', subject, `Missing floor at ${prefix}.`);
    identify(floor.id, prefix);
    requireModel(Number.isSafeInteger(floor.level), 'c5.far', subject, `Floor level is not an integer at ${prefix}.`);
    requireModel(
      !levels.has(floor.level), 'c5.far', subject,
      `duplicate-level at ${prefix}: level ${floor.level} would be counted twice.`,
    );
    requireModel(
      Number.isFinite(floor.floorZ) && (floor.level < 0 ? floor.floorZ < 0 : floor.floorZ >= 0) && floor.floorZ < b.roofDeckZ,
      'c5.far', subject, `slab-height-invalid at ${prefix}: floor elevation disagrees with its level or roof deck.`,
    );
    requireModel(!elevations.has(floor.floorZ), 'c5.far', subject, `Duplicate finished floor elevation at ${prefix}.`);
    requireModel(floor.counted === true, 'c5.far', subject, `Uncounted floor at ${prefix}: v0.1 applies no exemptions.`);
    requireModel(
      ['condo', 'office', 'lobby', 'parking', 'plant'].includes(floor.use),
      'c5.use-permitted', subject, `Unknown floor use at ${prefix}.`,
    );
    levels.add(floor.level);
    elevations.add(floor.floorZ);
    const region = checkedRegion(floor.outline, `${prefix}.outline`, true, 'c5.far', subject);
    requireModel(
      within(region, [parcel]), 'bma.clear-ring', subject,
      `Floor "${floor.id}" leaves the parcel or covers land inside an exclusion hole.`,
    );
    floors.push({ floor, region });
  }
  floors.sort((a, b) => a.floor.level - b.floor.level);
  requireModel(
    levels.has(0) && floors.every(({ floor }, j) => j === 0 || floors[j - 1]!.floor.floorZ < floor.floorZ),
    'c5.far', subject, 'Floor levels require a ground storey and strictly increasing finished elevations.',
  );
  const storeys = floors.filter(({ floor }) => floor.level >= 0).length;
  requireModel(
    b.storeys === storeys || (storeys < floors.length && b.storeys === floors.length),
    'c5.far', subject, 'Claimed storey count disagrees with the number of distinct floors.',
  );
  for (const [j, mass] of b.masses.entries()) {
    const prefix = `${path}.masses[${j}]`;
    requireModel(mass != null, 'c5.far', subject, `Missing mass at ${prefix}.`);
    identify(mass.id, prefix);
    requireModel(
      Number.isFinite(mass.baseZ) && Number.isFinite(mass.topZ) && mass.baseZ < mass.topZ &&
        ['occupied', 'parapet', 'roof-structure'].includes(mass.kind),
      'c5.far', subject, `slab-height-invalid or unknown mass kind at ${prefix}.`,
    );
    const region = checkedRegion(mass.footprint, `${prefix}.footprint`, true, 'c5.far', subject);
    requireModel(
      within(region, [parcel]), 'bma.clear-ring', subject,
      `Mass "${mass.id}" leaves the parcel or covers land inside an exclusion hole.`,
    );
    masses.push({ mass, region });
  }
  const highest = masses.reduce((height, { mass }) => Math.max(height, mass.topZ), -Infinity);
  requireModel(highest === b.highestZ, 'c5.far', subject, 'Claimed highest point disagrees with the highest mass top.');
  const countedArea2 = floors.reduce((sum, floor) => sum + area2(floor.region), 0n);
  const countedAreaM2 = areaBounds(countedArea2);
  requireModel(positiveArea(countedAreaM2), 'c5.far', subject, 'Counted floor area is outside the supported finite numerical range.');
  return {
    floors,
    masses,
    countedArea2,
    roof: nestedUnion(masses.filter(({ mass }) => mass.topZ > 0).flatMap(({ region }) => region)),
    storeyScope: validateFloorBands(b, floors, masses),
    measures: {
      buildingId: b.id, countedAreaM2, roofDeckHeightM: exact(b.roofDeckZ),
      highestPointM: exact(highest), storeys,
    },
  };
}

function validateMassSeparation(buildings: readonly BuildingGeometry[]): void {
  const groups = buildings.flatMap((b) => b.masses.map((m) => ({ ...m, buildingId: b.measures.buildingId })));
  for (const [i, a] of groups.entries()) {
    for (let j = 0; j < i; j++) {
      const b = groups[j]!;
      if (a.mass.baseZ >= b.mass.topZ || b.mass.baseZ >= a.mass.topZ || !overlaps(a.region, b.region)) continue;
      const same = a.buildingId === b.buildingId;
      throw new InvalidProposal(
        same ? 'c5.far' : 'mr55.building-separation', same ? buildingSubject(a.buildingId) : SITE,
        `Masses "${a.mass.id}" and "${b.mass.id}" in ${same ? 'the same building' : 'different buildings'} overlap in positive area and elevation interval.`,
      );
    }
  }
}

export function readConcept(concept: Concept, parcel: Polygon): ConceptGeometry {
  requireModel(
    Array.isArray(concept.buildings) && concept.buildings.length > 0,
    'c5.far', SITE, 'A concept requires at least one nonempty building.',
  );
  const ids = new Set<string>();
  const identify = (id: string, path: string) => {
    requireModel(hasId(id), 'c5.far', SITE, `Empty identifier at ${path}.`);
    requireModel(!ids.has(id), 'c5.far', SITE, `duplicate-id at ${path}: "${id}".`);
    ids.add(id);
  };
  const buildings = Array.from(concept.buildings, (b, i) => readBuilding(b, i, parcel, identify));
  validateMassSeparation(buildings);
  const aboveGroundMasses = buildings.flatMap((b) =>
    b.masses.filter(({ mass }) => mass.topZ > 0).flatMap(({ region }) => region),
  );
  const roof = buildings.length === 1 ? buildings[0]!.roof : nestedUnion(aboveGroundMasses);
  requireModel(concept.ground != null, 'bma.open-space-land', SITE, 'Missing ground treatment.');
  const readGround = (
    input: Parameters<typeof readRegion>[0], label: string, ruleId: RuleId, required = false,
  ) => {
    const region = checkedRegion(input, `ground.${label}`, required, ruleId, SITE);
    requireModel(
      within(region, [parcel]), ruleId, SITE,
      `Ground ${label} leaves the parcel or covers land inside an exclusion hole.`,
    );
    requireModel(
      !overlaps(region, aboveGroundMasses), ruleId, SITE,
      `Ground ${label} overlaps the roofed projection in positive area.`,
    );
    return region;
  };
  const hardscape = readGround(concept.ground.hardscape, 'hardscape', 'bma.open-space-land');
  const planting = readGround(concept.ground.planting, 'planting', 'c5.planting');
  requireModel(!overlaps(hardscape, planting), 'c5.planting', SITE, 'Planting overlaps hardscape in positive area.');
  requireModel(Array.isArray(concept.ground.access), 'bma.roadside-access', SITE, 'Malformed access declarations.');
  const access = new Map<RuleId, Region>();
  for (const [i, corridor] of concept.ground.access.entries()) {
    requireModel(
      corridor != null && ['mr33.site-access-strip', 'mr33.traffic-loop', 'bma.roadside-access'].includes(corridor.ruleId),
      'bma.roadside-access', SITE, `Unsupported access designation at ground.access[${i}].`,
    );
    const region = readGround(corridor.region, `access[${i}]`, corridor.ruleId, true);
    if (corridor.ruleId === 'mr33.traffic-loop') {
      requireModel(!overlaps(region, planting), corridor.ruleId, SITE, 'Declared traffic surface overlaps permeable planting.');
    }
    access.set(corridor.ruleId, [...(access.get(corridor.ruleId) ?? []), ...region]);
  }
  const mixedUse = buildings.some((b) => b.floors.some(({ floor }) =>
    (floor.use === 'condo' || floor.use === 'office') && floor.use !== concept.use,
  ));
  return { buildings, roof, planting, hardscape, access, mixedUse };
}
