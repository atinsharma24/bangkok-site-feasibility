import type {
  BuildingClassification,
  BuildingMeasures,
  CheckResult,
  CheckSubject,
  CheckStatus,
  RuleMeasures,
  TriggerState,
} from '../contracts/check';
import type { Range } from '../contracts/coords';
import type { EvidenceGrade, Evidenced } from '../contracts/evidence';
import type { RuleId } from '../contracts/ruleIds';
import {
  atLeast,
  atMost,
  gate,
  gateByTrigger,
  maxOf,
  scale,
  triggerAll,
  triggerAny,
  triggerAtLeast,
  triggerOver,
} from './compare';
import { PARAMS, type Fraction } from './matrix';

const SITE: CheckSubject = { kind: 'site' };
const bldg = (buildingId: string): CheckSubject => ({ kind: 'building', buildingId });

// ---------------------------------------------------------------------------
// Three-valued logic for evidence-driven requirements.
// ---------------------------------------------------------------------------
type Tri = 'yes' | 'no' | 'maybe';
const and = (...xs: Tri[]): Tri => (xs.includes('no') ? 'no' : xs.every((x) => x === 'yes') ? 'yes' : 'maybe');
const or = (...xs: Tri[]): Tri => (xs.includes('yes') ? 'yes' : xs.every((x) => x === 'no') ? 'no' : 'maybe');

/** known value >= required (both intervals). */
function triAtLeast(e: Evidenced<Range>, required: Range): Tri {
  if (e.state === 'unknown') return 'maybe';
  if (e.value.min >= required.max) return 'yes';
  if (e.value.max < required.min) return 'no';
  return 'maybe';
}

function grades(...es: Evidenced<unknown>[]): EvidenceGrade[] {
  return es.flatMap((e) => (e.state === 'known' ? [e.grade] : []));
}

function unknownReasons(labelled: Record<string, Evidenced<unknown>>): string[] {
  return Object.entries(labelled).flatMap(([k, e]) => (e.state === 'unknown' ? [`${k} unknown: ${e.reason}`] : []));
}

function triStatus(t: Tri, anyUnknown: boolean): CheckStatus {
  if (t === 'yes') return 'pass';
  if (t === 'no') return 'fail';
  return anyUnknown ? 'unknown' : 'conditional';
}

function evidenceGate<T>(
  ruleId: RuleId,
  subject: CheckSubject,
  e: Evidenced<T>,
  map: (v: T) => { status: CheckStatus; reason: string },
): CheckResult {
  if (e.state === 'unknown') return gate(ruleId, subject, 'unknown', [], [e.reason]);
  const { status, reason } = map(e.value);
  return gate(ruleId, subject, status, [e.grade], [reason]);
}

function placeholder(ruleId: RuleId, subject: CheckSubject, reason = 'Awaiting independent checker geometry result.'): CheckResult {
  return gate(ruleId, subject, 'unknown', [], [reason], 'placeholder');
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------
export function classifyBuilding(b: BuildingMeasures): BuildingClassification {
  const p = PARAMS.mr33;
  const mr33HighRise = triggerAtLeast(b.roofDeckHeightM, p.highRiseRoofDeckAtLeastM);
  const mr33ExtraLarge = triggerAtLeast(b.countedAreaM2, p.extraLargeAreaAtLeastM2);
  const branch = triggerOver(b.countedAreaM2, p.rowBranchAreaM2);
  const mr33RequiredRowM: Range =
    branch === 'triggered'
      ? { min: p.rowHighM, max: p.rowHighM }
      : branch === 'not-triggered'
        ? { min: p.rowLowM, max: p.rowLowM }
        : { min: p.rowLowM, max: p.rowHighM };
  const L = PARAMS.bma.large;
  const bmaLarge = triggerAny(
    triggerOver(b.countedAreaM2, L.gfaOverM2),
    triggerAll(triggerAtLeast(b.roofDeckHeightM, L.roofDeckAtLeastM), triggerOver(b.countedAreaM2, L.areaOverM2)),
  );
  return {
    buildingId: b.buildingId,
    mr33HighRise,
    mr33ExtraLarge,
    mr33: triggerAny(mr33HighRise, mr33ExtraLarge),
    mr33RequiredRowM,
    bmaLarge,
  };
}

// ---------------------------------------------------------------------------
// Scalar parameter helpers for the checker (geometry rules). Pure, no geometry.
// ---------------------------------------------------------------------------

/** BMA §49: maximum permitted elevation (site datum) at a point. */
export function bmaRoadHeightLimitZ(roadDatumZ: Range, distanceToFarBoundaryM: Range): Range {
  const f = PARAMS.bma.roadHeightFactor;
  return { min: roadDatumZ.min + f * distanceToFarBoundaryM.min, max: roadDatumZ.max + f * distanceToFarBoundaryM.max };
}

/** BMA §49 check of one point/vertex top elevation. Checker supplies the distance. */
export function bmaRoadHeightCheck(
  subject: CheckSubject,
  topZ: Range,
  roadDatumZ: Range,
  distanceToFarBoundaryM: Range,
  inputGrades: readonly EvidenceGrade[],
): CheckResult {
  return atMost({
    ruleId: 'bma.road-height',
    subject,
    actual: topZ,
    limit: bmaRoadHeightLimitZ(roadDatumZ, distanceToFarBoundaryM),
    units: 'm',
    inputGrades,
    reasons: ['Elevation compared with roadDatumZ + 2 x distance to far legal ROW boundary.'],
  });
}

/** BMA §50 qualifying building: > 2 storeys or > 8 m. Exactly 8 m with <= 2 storeys is indeterminate. */
export function bma50Qualifies(storeys: number, heightM: Range): TriggerState {
  const s = PARAMS.bma.setback;
  if (storeys > s.qualifyingStoreysOver) return 'triggered';
  const t = triggerOver(heightM, s.qualifyingHeightOverM);
  if (t === 'not-triggered' && heightM.max === s.qualifyingHeightOverM) return 'indeterminate';
  return t;
}

/**
 * MR55 §41 qualification: higher than two storeys or > 8 m, OR one of the listed
 * categories (commercial/public/etc.). Category membership of condo/office is not
 * modeled, so a building that does not qualify by storeys/height is indeterminate,
 * never 'not-triggered'.
 */
export function mr55Section41Qualifies(storeys: number, heightM: Range): TriggerState {
  const s = PARAMS.mr55.setback;
  if (storeys > s.qualifyingStoreysOver) return 'triggered';
  if (triggerOver(heightM, s.qualifyingHeightOverM) === 'triggered') return 'triggered';
  return 'indeterminate';
}

export type SetbackBranchId = 'narrow-lt6' | 'qualifying-lt10' | 'qualifying-10-20' | 'qualifying-gt20';

interface SetbackParams {
  readonly narrowRoadBelowRowM: number;
  readonly narrowCentrelineM: number;
  readonly qualifyingBelowRowM: number;
  readonly qualifyingCentrelineM: number;
  readonly midBandMaxRowM: number;
  readonly midBandDivisor: number;
  readonly wideNearBoundaryM: number;
}

export interface SetbackBranch {
  readonly branch: SetbackBranchId;
  readonly reference: 'centreline' | 'near-boundary';
  /** Adverse value = max. */
  readonly distanceM: Range;
}

export type SetbackRequirement =
  | { readonly state: 'determined'; readonly requirement: SetbackBranch }
  | { readonly state: 'conditional'; readonly branches: readonly SetbackBranch[]; readonly reason: string }
  | { readonly state: 'not-extracted'; readonly reason: string };

function setbackBranchAt(w: number, qualifying: boolean, s: SetbackParams): SetbackBranch | null {
  if (qualifying) {
    if (w < s.qualifyingBelowRowM) return { branch: 'qualifying-lt10', reference: 'centreline', distanceM: { min: s.qualifyingCentrelineM, max: s.qualifyingCentrelineM } };
    if (w <= s.midBandMaxRowM) {
      const d = w / s.midBandDivisor;
      return { branch: 'qualifying-10-20', reference: 'near-boundary', distanceM: { min: d, max: d } };
    }
    return { branch: 'qualifying-gt20', reference: 'near-boundary', distanceM: { min: s.wideNearBoundaryM, max: s.wideNearBoundaryM } };
  }
  if (w < s.narrowRoadBelowRowM) return { branch: 'narrow-lt6', reference: 'centreline', distanceM: { min: s.narrowCentrelineM, max: s.narrowCentrelineM } };
  return null;
}

/**
 * Setback for a ROW width interval. The rule is non-monotone across branches, so an
 * interval that spans branches (or an indeterminate qualification) is conditional with
 * every candidate branch listed. The interval is sampled at both ends AND at every
 * branch breakpoint inside it, so an interior branch (e.g. 10–20 m inside [9, 21]) is
 * never skipped. Within one branch the distance is the hull of the branch formula over
 * the samples (adverse = max; the formula is monotone within a branch).
 */
function roadSetbackRequirement(
  rowWidthM: Range, qualifying: TriggerState, s: SetbackParams, label: string, notExtracted: string,
): SetbackRequirement {
  const flags = qualifying === 'triggered' ? [true] : qualifying === 'not-triggered' ? [false] : [true, false];
  const breakpoints = [s.narrowRoadBelowRowM, s.qualifyingBelowRowM, s.midBandMaxRowM]
    .filter((b) => rowWidthM.min < b && b <= rowWidthM.max);
  const widths = [rowWidthM.min, ...breakpoints, rowWidthM.max];
  const byBranch = new Map<string, SetbackBranch | null>();
  for (const q of flags) {
    for (const w of widths) {
      const c = setbackBranchAt(w, q, s);
      const key = c === null ? 'none' : c.branch;
      const prev = byBranch.get(key);
      if (prev === undefined || prev === null || c === null) {
        byBranch.set(key, prev ?? c);
      } else {
        byBranch.set(key, {
          ...prev,
          distanceM: { min: Math.min(prev.distanceM.min, c.distanceM.min), max: Math.max(prev.distanceM.max, c.distanceM.max) },
        });
      }
    }
  }
  if (byBranch.size === 1) {
    const only = [...byBranch.values()][0];
    if (only === null || only === undefined) return { state: 'not-extracted', reason: notExtracted };
    return { state: 'determined', requirement: only };
  }
  const branches = [...byBranch.values()].filter((c): c is SetbackBranch => c !== null);
  return {
    state: 'conditional',
    branches,
    reason: `ROW interval [${rowWidthM.min}, ${rowWidthM.max}] m or qualification spans ${label} branches (${[...byBranch.keys()].join(', ')}).`,
  };
}

/** BMA §50 setback for a ROW width interval. */
export function bmaRoadSetback(rowWidthM: Range, qualifying: TriggerState): SetbackRequirement {
  return roadSetbackRequirement(
    rowWidthM, qualifying, PARAMS.bma.setback, '§50',
    'Non-qualifying building on ROW >= 6 m: setback content not extracted.',
  );
}

/** MR55 §41 setback for a ROW width interval (separate parameters from BMA §50). */
export function mr55RoadSetback(rowWidthM: Range, qualifying: TriggerState): SetbackRequirement {
  return roadSetbackRequirement(
    rowWidthM, qualifying, PARAMS.mr55.setback, 'MR55 §41',
    'Non-qualifying building on ROW >= 6 m: no MR55 §41 distance asserted from the inspected text.',
  );
}

/**
 * MR55 §44 vertical datum: road level or constructed ground (site datum 0). Where it
 * is ambiguous the LOWER (more restrictive) datum is used.
 */
export function mr55RoadHeightDatumZ(roadDatumZ: Range): Range {
  return { min: Math.min(roadDatumZ.min, 0), max: Math.min(roadDatumZ.max, 0) };
}

/** MR55 §44 check of one point top elevation. Checker supplies the distance to the opposite ROW boundary. */
export function mr55RoadHeightCheck(
  subject: CheckSubject,
  topZ: Range,
  roadDatumZ: Range,
  distanceToFarBoundaryM: Range,
  inputGrades: readonly EvidenceGrade[],
): CheckResult {
  const datum = mr55RoadHeightDatumZ(roadDatumZ);
  const f = PARAMS.mr55.roadHeightFactor;
  return atMost({
    ruleId: 'mr55.road-height',
    subject,
    actual: topZ,
    limit: { min: datum.min + f * distanceToFarBoundaryM.min, max: datum.max + f * distanceToFarBoundaryM.max },
    units: 'm',
    inputGrades,
    reasons: ['MR55 §44: elevation compared with min(road level, constructed ground) + 2 x distance to opposite ROW boundary.'],
  });
}

/** MR55 §33 fraction by use: collective residential 30/100, non-residential 10/100. */
export function mr55OpenSpaceFraction(use: RuleMeasures['use']): Fraction {
  return use === 'condo' ? PARAMS.mr55.openSpaceResidential : PARAMS.mr55.openSpaceNonResidential;
}

/** MR55 §33: exterior open space >= fraction x LARGEST FLOOR of the building. */
export function mr55OpenSpaceCheck(
  subject: CheckSubject,
  use: RuleMeasures['use'],
  openSpaceM2: Range,
  largestFloorM2: Range,
  inputGrades: readonly EvidenceGrade[],
): CheckResult {
  const rho = mr55OpenSpaceFraction(use);
  return atLeast({
    ruleId: 'mr55.open-space-largest-floor',
    subject,
    actual: openSpaceM2,
    limit: scale(largestFloorM2, rho),
    units: 'm2',
    inputGrades,
    reasons: [`MR55 §33: open space >= ${rho.num}% of the building's largest floor (${use === 'condo' ? 'collective residential' : 'non-residential'}).`],
  });
}

/** BMA §55 clear ring width; whole-building height applies to every level. Adverse branch if straddling. */
export function bmaClearRingWidthM(buildingHeightM: Range): number {
  const c = PARAMS.bma.clearRing;
  return buildingHeightM.max > c.upToHeightM ? c.highM : c.lowM;
}

/** Private-side clearance (BMA §54 + MR55 §50, conservative). */
export function privateSideClearance(
  heightM: Range,
  storeys: number,
): { readonly state: 'applies' | 'indeterminate'; readonly clearanceM: number } | { readonly state: 'not-extracted' } {
  const p = PARAMS.bma.privateSides;
  const t = triggerAny(storeys >= p.storeysAtLeast ? 'triggered' : 'not-triggered', triggerOver(heightM, p.heightOverM));
  if (t === 'triggered') return { state: 'applies', clearanceM: p.clearanceM };
  if (t === 'indeterminate') return { state: 'indeterminate', clearanceM: p.clearanceM };
  return { state: 'not-extracted' };
}

// ---------------------------------------------------------------------------
// Scalar evaluation of one checked concept.
// ---------------------------------------------------------------------------
export interface ScalarEvaluation {
  readonly classifications: readonly BuildingClassification[];
  readonly results: readonly CheckResult[];
}

export function evaluateScalarRules(m: RuleMeasures): ScalarEvaluation {
  const out: CheckResult[] = [];
  const g = m.geometryGrade;
  const classifications = m.buildings.map(classifyBuilding);

  // --- site evidence gates -------------------------------------------------
  out.push(
    evidenceGate('site.zone-membership', SITE, m.zoneMembership, (v) =>
      v === 'inside'
        ? { status: 'pass', reason: 'Evidence places parcel inside C-5-6.' }
        : v === 'outside'
          ? { status: 'fail', reason: 'Parcel outside supported zone.' }
          : { status: 'conditional', reason: 'Parcel crosses zone boundary.' },
    ),
  );
  out.push(areaReconciliation(m));
  out.push(
    evidenceGate('site.additional-frontage', SITE, m.additionalRoadFrontage, (v) =>
      v === 'none'
        ? { status: 'pass', reason: 'Single frontage, within modeled scope.' }
        : { status: 'unknown', reason: 'Second road frontage present: outside v0.1 scope (corner rules not modeled).' },
    ),
  );
  out.push(
    evidenceGate('bma.corner-chamfer', SITE, m.additionalRoadFrontage, (v) =>
      v === 'none'
        ? { status: 'not-applicable', reason: 'No second road frontage per evidence.' }
        : { status: 'unknown', reason: 'Corner chamfer not modeled.' },
    ),
  );

  // --- C-5 use and office access ------------------------------------------
  out.push(
    gate('c5.use-permitted', SITE, 'pass', [], [
      `${m.use === 'condo' ? 'Collective residential (condo)' : 'Office'} is absent from the §22 prohibition list (as reported, unratified).`,
    ]),
  );
  out.push(officeAccess(m));

  // --- area rules ----------------------------------------------------------
  const A = m.siteAreaM2;
  const G = m.totalCountedAreaM2;
  out.push(
    atMost({ ruleId: 'c5.far', subject: SITE, actual: G, limit: scale(A, PARAMS.c5.farMax), units: 'm2', inputGrades: [g], reasons: ['G <= 10 A (all floors, all buildings).'] }),
  );
  out.push(
    atLeast({ ruleId: 'c5.osr', subject: SITE, actual: m.openSpacePlanM2, limit: scale(G, PARAMS.c5.osrOfGfa), units: 'm2', inputGrades: [g], reasons: ['O_plan >= 3% of G.'] }),
  );
  out.push(
    atLeast({ ruleId: 'c5.planting', subject: SITE, actual: m.plantingM2, limit: scale(m.openSpacePlanM2, PARAMS.c5.plantingOfOpen), units: 'm2', inputGrades: [g], reasons: ['T >= 50% of O_plan.'] }),
  );
  const rho = m.use === 'condo' ? PARAMS.bma.openLandResidential : PARAMS.bma.openLandNonResidential;
  out.push(
    atLeast({
      ruleId: 'bma.open-space-land',
      subject: SITE,
      actual: m.openSpaceBmaM2,
      limit: scale(A, rho),
      units: 'm2',
      inputGrades: [g],
      reasons: [`O_bma >= ${rho.num}% of land (${m.use === 'condo' ? 'residential' : 'standalone nonresidential'}).`],
    }),
  );
  out.push(
    evidenceGate('c5.aggregate-after-subdivision', SITE, m.overlays.priorSubdivisionAggregate, (v) =>
      v === 'not-subject'
        ? { status: 'not-applicable', reason: 'No prior subdivision/transfer aggregate per evidence.' }
        : { status: 'unknown', reason: 'Aggregate limits across original site not modeled.' },
    ),
  );

  // --- overlays and separate regimes --------------------------------------
  out.push(
    evidenceGate('plan.transport-reservation', SITE, m.overlays.transportReservation, (v) =>
      v === 'clear'
        ? { status: 'pass', reason: 'No designated project ROW overlap per evidence.' }
        : { status: 'conditional', reason: 'Parcel overlaps reserved project ROW; reservation not modeled geometrically.' },
    ),
  );
  out.push(
    evidenceGate('overlay.naradhiwas', SITE, m.overlays.naradhiwasCorridor, (v) =>
      v === 'outside'
        ? { status: 'not-applicable', reason: 'Outside Naradhiwas corridor per evidence.' }
        : { status: 'unknown', reason: 'Inside Naradhiwas corridor: restrictions not modeled.' },
    ),
  );
  const tallest = maxOf(m.buildings.map((b) => b.highestPointM));
  const caat = m.overlays.caatMaxHeightM;
  if (caat.state === 'unknown') {
    out.push(gate('overlay.caat-height', SITE, 'unknown', [], [caat.reason]));
  } else if (tallest === null) {
    out.push(gate('overlay.caat-height', SITE, 'not-applicable', [caat.grade], ['No buildings.']));
  } else {
    out.push(atMost({ ruleId: 'overlay.caat-height', subject: SITE, actual: tallest, limit: caat.value, units: 'm', inputGrades: [g, caat.grade] }));
  }
  out.push(
    evidenceGate('regime.eia-screening', SITE, m.overlays.eiaScreening, (v) =>
      v === 'not-required'
        ? { status: 'not-applicable', reason: 'EIA not required per screening evidence.' }
        : { status: 'conditional', reason: 'EIA required: separate regime, outcome outside this tool.' },
    ),
  );

  // --- national rules ------------------------------------------------------
  out.push(
    m.buildings.length <= 1
      ? gate('mr55.building-separation', SITE, 'not-applicable', [g], ['Single building on site.'])
      : placeholder('mr55.building-separation', SITE),
  );

  // --- per building geometry placeholders ---------------------------------
  for (const b of m.buildings) {
    const s = bldg(b.buildingId);
    out.push(placeholder('bma.road-height', s));
    out.push(placeholder('bma.road-setback', s));
    out.push(placeholder('bma.roadside-access', s));
    out.push(placeholder('bma.clear-ring', s));
    // MR55 §41, §44 and §33 are checked separately from BMA §50/§49/§52 by the checker.
    out.push(placeholder('mr55.road-height', s));
    out.push(placeholder('mr55.road-setback', s));
    out.push(placeholder('mr55.open-space-largest-floor', s));
    const ps = privateSideClearance(b.highestPointM, b.storeys);
    out.push(
      ps.state === 'not-extracted'
        ? gate('bma.private-side-openings', s, 'unknown', [], ['Lower-building side clearance content not extracted.'])
        : placeholder('bma.private-side-openings', s),
    );
    out.push(
      m.use === 'office'
        ? placeholder('bma.rear-walkway', s)
        : gate('bma.rear-walkway', s, 'not-applicable', [], ['Declared assumption: §52(7) walkway reserved for office classification.']),
    );
  }

  // --- MR33 ----------------------------------------------------------------
  const mr33Any = triggerAny(...classifications.map((c) => c.mr33));
  out.push(
    gateByTrigger(
      mr33Any,
      atMost({ ruleId: 'mr33.far', subject: SITE, actual: G, limit: scale(A, PARAMS.mr33.farMax), units: 'm2', inputGrades: [g] }),
      'MR33',
    ),
  );
  for (const c of classifications) {
    const s = bldg(c.buildingId);
    out.push(gateByTrigger(c.mr33, mr33FrontageAndRoute(m, c, s), 'MR33'));
    for (const id of ['mr33.site-access-strip', 'mr33.traffic-loop', 'mr33.clearance-6m'] as const) {
      out.push(gateByTrigger(c.mr33, placeholder(id, s), 'MR33'));
    }
    out.push(gateByTrigger(c.mr33, gate('mr33.open-space', s, 'unknown', [], ['MR33 §6 percentage not extracted.']), 'MR33'));
    out.push(gateByTrigger(c.mr33, gate('mr69.emergency-systems', s, 'unknown', [], ['MR69 provisions not modeled.']), 'MR33'));
  }

  return { classifications, results: out };
}

function areaReconciliation(m: RuleMeasures): CheckResult {
  const id: RuleId = 'site.area-reconciliation';
  if (m.scenario === 'illustrative') {
    return gate(id, SITE, 'conditional', ['illustrative'], ['Illustrative scenario: parcel is not site evidence.']);
  }
  if (m.deedAreaM2.state === 'unknown') {
    return gate(id, SITE, 'unknown', [m.geometryGrade], [`Deed area unknown: ${m.deedAreaM2.reason}`]);
  }
  const d = m.deedAreaM2.value;
  const agrees = d.min <= m.traceAreaM2 && m.traceAreaM2 <= d.max;
  if (m.parcelProvenance !== 'surveyed') {
    return gate(id, SITE, 'conditional', [m.geometryGrade, m.deedAreaM2.grade], [
      `Parcel provenance '${m.parcelProvenance}' is not a survey; parcel-level conclusion blocked.`,
      agrees ? 'Trace area lies within deed interval.' : `Trace area ${m.traceAreaM2} m2 outside deed interval [${d.min}, ${d.max}] m2.`,
    ]);
  }
  return agrees
    ? gate(id, SITE, 'pass', [m.geometryGrade, m.deedAreaM2.grade], ['Surveyed trace area lies within deed interval.'])
    : gate(id, SITE, 'conditional', [m.geometryGrade, m.deedAreaM2.grade], [`Surveyed trace ${m.traceAreaM2} m2 vs deed [${d.min}, ${d.max}] m2: reconcile before parcel-level conclusion.`]);
}

function officeAccess(m: RuleMeasures): CheckResult {
  const id: RuleId = 'c5.office-large-operating-area-access';
  if (m.use === 'condo') return gate(id, SITE, 'not-applicable', [], ['Condo use.']);
  const op = m.officeOperatingAreaM2;
  if (op.state === 'unknown') return gate(id, SITE, 'unknown', [], [`Office operating area unknown: ${op.reason}`]);
  const trig = triggerOver(op.value, PARAMS.c5.officeOperatingAreaThresholdM2);
  if (trig === 'not-triggered') {
    return gate(id, SITE, 'not-applicable', [op.grade], ['Operating area <= 10,000 m2.']);
  }
  const road = m.frontageRoad;
  const rowOk = triAtLeast(road.rowWidthM, { min: PARAMS.c5.officeMinRowM, max: PARAMS.c5.officeMinRowM });
  const pub: Tri = road.publicStatus.state === 'unknown' ? 'maybe' : road.publicStatus.value === 'public' ? 'yes' : 'no';
  const st = m.overlays.massTransitStation500m;
  const station: Tri = st.state === 'unknown' ? 'maybe' : st.value === 'within' ? 'yes' : 'no';
  const t = or(and(rowOk, pub), station);
  const unk = unknownReasons({ 'ROW width': road.rowWidthM, 'public status': road.publicStatus, 'station proximity': st });
  const r = gate(id, SITE, triStatus(t, unk.length > 0), [op.grade, ...grades(road.rowWidthM, road.publicStatus, st)], [
    'Requires public ROW >= 12 m or within 500 m of mass-transit station surroundings.',
    ...unk,
  ]);
  return gateByTrigger(trig, r, 'Office operating area > 10,000 m2');
}

function mr33FrontageAndRoute(m: RuleMeasures, c: BuildingClassification, s: CheckSubject): CheckResult {
  const road = m.frontageRoad;
  const req = c.mr33RequiredRowM;
  const frontage = triAtLeast(m.frontageLengthM, { min: PARAMS.mr33.minFrontageM, max: PARAMS.mr33.minFrontageM });
  const row = triAtLeast(road.rowWidthM, req);
  const pub: Tri = road.publicStatus.state === 'unknown' ? 'maybe' : road.publicStatus.value === 'public' ? 'yes' : 'no';
  const route: Evidenced<Range> =
    road.connectingRoute.state === 'unknown'
      ? road.connectingRoute
      : { ...road.connectingRoute, value: { min: road.connectingRoute.value.minContinuousRowM, max: road.connectingRoute.value.minContinuousRowM } };
  const cont = triAtLeast(route, req);
  const unk = unknownReasons({
    'frontage length': m.frontageLengthM,
    'ROW width': road.rowWidthM,
    'public status': road.publicStatus,
    'connecting route': road.connectingRoute,
  });
  return gate(
    'mr33.frontage-and-route',
    s,
    triStatus(and(frontage, row, pub, cont), unk.length > 0),
    grades(m.frontageLengthM, road.rowWidthM, road.publicStatus, road.connectingRoute),
    [`Frontage >= 12 m on public ROW >= [${req.min}, ${req.max}] m continuing to a connecting road of that width.`, ...unk],
  );
}
