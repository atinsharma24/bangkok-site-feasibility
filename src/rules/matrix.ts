import type { RuleId } from '../contracts/ruleIds';
import type { SourceId } from './sources';

/**
 * Dated rule matrix. Interpretations are AS REPORTED by the 2026-12-07 research report
 * and are not ratified by the candidate (`ratifiedByCandidate: false`). A stricter
 * numeric value from another instrument is never used to decide applicability: each
 * instrument keeps its own entry, trigger and denominator.
 */
export const RULE_MATRIX_VERSION = 'rules-2026-12-07.2' as const;
export const RULE_MATRIX_AS_OF = '2026-12-07' as const;

export type Authority =
  | 'site-evidence'
  | 'local-zoning'
  | 'local-building'
  | 'national-ministerial'
  | 'overlay'
  | 'separate-regime';

export type RuleKind = 'use-permission' | 'numeric-limit' | 'spatial-limit' | 'trigger' | 'evidence-gate' | 'exception';

/**
 * scalar:           pure function in rules/evaluate.ts on checker measures.
 * checker-geometry: independent checker must produce the result (placeholder until then);
 *                   scalar parameter helpers may exist in rules/evaluate.ts.
 * evidence-gate:    resolved from site/overlay evidence only.
 * not-modeled:      listed so it stays visible; always open when applicable.
 */
export type Implementation = 'scalar' | 'checker-geometry' | 'evidence-gate' | 'not-modeled';

/** as-reported: content taken from research citing the primary page.
 *  inspected-secondary: numbers read by the integration owner from the cited pages of a
 *    professional-secondary consolidation; primary Gazette text NOT independently verified.
 *  declared-assumption: project's conservative reading, must be shown.
 *  content-not-extracted: rule known to exist; numbers not in this matrix. */
export type ContentStatus = 'as-reported' | 'inspected-secondary' | 'declared-assumption' | 'content-not-extracted';

export interface RuleCitation {
  readonly sourceId: SourceId;
  readonly page?: string;
  readonly clause: string;
}

export interface RuleDefinition<K extends RuleId = RuleId> {
  readonly id: K;
  readonly title: string;
  readonly authority: Authority;
  readonly kind: RuleKind;
  readonly implementation: Implementation;
  readonly content: ContentStatus;
  readonly appliesWhen: string;
  readonly requirement: string;
  readonly citations: readonly RuleCitation[];
  readonly ratifiedByCandidate: false;
  readonly notes: readonly string[];
}

/** Exact rational fraction; avoids 0.03 * 4000 float drift. */
export interface Fraction {
  readonly num: number;
  readonly den: number;
}

export const PARAMS = {
  c5: {
    farMax: 10,
    osrOfGfa: { num: 3, den: 100 },
    plantingOfOpen: { num: 1, den: 2 },
    /** Strictly greater than triggers §22(10). */
    officeOperatingAreaThresholdM2: 10_000,
    officeMinRowM: 12,
    stationRadiusM: 500,
  },
  bma: {
    openLandResidential: { num: 30, den: 100 },
    openLandNonResidential: { num: 10, den: 100 },
    roadHeightFactor: 2,
    setback: {
      narrowRoadBelowRowM: 6,
      narrowCentrelineM: 3,
      qualifyingBelowRowM: 10,
      qualifyingCentrelineM: 6,
      midBandMaxRowM: 20,
      midBandDivisor: 10,
      wideNearBoundaryM: 2,
      qualifyingStoreysOver: 2,
      qualifyingHeightOverM: 8,
    },
    clearRing: { upToHeightM: 15, lowM: 1, highM: 2 },
    privateSides: { heightOverM: 9, storeysAtLeast: 3, clearanceM: 3 },
    large: { gfaOverM2: 2_000, roofDeckAtLeastM: 15, areaOverM2: 1_000 },
  },
  mr33: {
    highRiseRoofDeckAtLeastM: 23,
    extraLargeAreaAtLeastM2: 10_000,
    minFrontageM: 12,
    minStripM: 12,
    /** <= this area keeps the 10 m branch; above it 18 m. */
    rowBranchAreaM2: 30_000,
    rowLowM: 10,
    rowHighM: 18,
    trafficLoopM: 6,
    clearanceM: 6,
    farMax: 10,
  },
  /**
   * MR55 content read from the ASA consolidation mr43-55-upd68.pdf, printed pp. 7, 9, 10
   * (PDF indices 6, 8, 9), inspected 2026-12-07 by the integration owner. Kept separate
   * from PARAMS.bma even where the numbers coincide: each instrument keeps its own
   * trigger, datum and denominator.
   */
  mr55: {
    /** §33: exterior open space >= fraction x LARGEST FLOOR of the building (not site area, not GFA). */
    openSpaceResidential: { num: 30, den: 100 },
    openSpaceNonResidential: { num: 10, den: 100 },
    /** §44: height at a point <= 2 x horizontal perpendicular distance to the opposite boundary of the nearest public road. */
    roadHeightFactor: 2,
    /** §41 setback from public road. */
    setback: {
      narrowRoadBelowRowM: 6,
      narrowCentrelineM: 3,
      qualifyingBelowRowM: 10,
      qualifyingCentrelineM: 6,
      midBandMaxRowM: 20,
      midBandDivisor: 10,
      wideNearBoundaryM: 2,
      qualifyingStoreysOver: 2,
      qualifyingHeightOverM: 8,
    },
  },
} as const;

const R = false as const;

export const RULE_MATRIX: { readonly [K in RuleId]: RuleDefinition<K> } = {
  'site.zone-membership': {
    id: 'site.zone-membership',
    title: 'Parcel lies wholly inside C-5-6',
    authority: 'site-evidence',
    kind: 'evidence-gate',
    implementation: 'evidence-gate',
    content: 'as-reported',
    appliesWhen: 'Always.',
    requirement: 'Parcel inside the C-5-6 boundary per district sheet 1007 and boundary schedule; crossing or unknown stays open.',
    citations: [
      { sourceId: 'districtSheet1007', page: '1', clause: 'sheet 1007' },
      { sourceId: 'c56Schedule', page: '68', clause: 'C-5-6 boundary schedule, printed p. 88' },
    ],
    ratifiedByCandidate: R,
    notes: ['BMA GIS licence unspecified; use for verification only.'],
  },
  'site.area-reconciliation': {
    id: 'site.area-reconciliation',
    title: 'Trace area reconciled with deed area',
    authority: 'site-evidence',
    kind: 'evidence-gate',
    implementation: 'evidence-gate',
    content: 'declared-assumption',
    appliesWhen: 'Always.',
    requirement: 'Surveyed boundary and deed area agree. Approximate or drawn traces keep parcel-level conclusions conditional.',
    citations: [{ sourceId: 'appraisal2026', page: '30', clause: 'Table 2' }],
    ratifiedByCandidate: R,
    notes: ['No reconciliation tolerance is asserted; any non-surveyed trace is conditional.'],
  },
  'site.additional-frontage': {
    id: 'site.additional-frontage',
    title: 'Single declared frontage (v0.1 scope)',
    authority: 'site-evidence',
    kind: 'evidence-gate',
    implementation: 'evidence-gate',
    content: 'declared-assumption',
    appliesWhen: 'Always.',
    requirement: 'Only one straight public frontage is modeled; a second road frontage is out of scope.',
    citations: [{ sourceId: 'bma2544', page: '14', clause: '§51 (corner sites)' }],
    ratifiedByCandidate: R,
    notes: [],
  },
  'c5.use-permitted': {
    id: 'c5.use-permitted',
    title: 'C-5 use permission (condo / office)',
    authority: 'local-zoning',
    kind: 'use-permission',
    implementation: 'scalar',
    content: 'as-reported',
    appliesWhen: 'Always.',
    requirement: 'Ordinary collective residential (condo) and office are absent from the §22 prohibition list.',
    citations: [{ sourceId: 'plan2556', page: '48', clause: '§22' }],
    ratifiedByCandidate: R,
    notes: ['2026 amendment §16 changes only the factory item; not relevant to condo/office.'],
  },
  'c5.office-large-operating-area-access': {
    id: 'c5.office-large-operating-area-access',
    title: 'Large office access (§22(10))',
    authority: 'local-zoning',
    kind: 'use-permission',
    implementation: 'scalar',
    content: 'as-reported',
    appliesWhen: 'Office with §4 operating area strictly > 10,000 m2 (operating area, not GFA).',
    requirement: 'Frontage on public road ROW >= 12 m, OR within 500 m of mass-transit station surroundings.',
    citations: [
      { sourceId: 'plan2556', page: '1', clause: '§4 operating area' },
      { sourceId: 'plan2556', page: '49', clause: '§22(10)' },
    ],
    ratifiedByCandidate: R,
    notes: ['Station exception unresolved without defensible station geometry.'],
  },
  'c5.far': {
    id: 'c5.far',
    title: 'C-5 floor area ratio <= 10:1',
    authority: 'local-zoning',
    kind: 'numeric-limit',
    implementation: 'scalar',
    content: 'as-reported',
    appliesWhen: 'Always (site-wide: all floors of all buildings).',
    requirement: 'G <= 10 x A.',
    citations: [
      { sourceId: 'plan2556', page: '2', clause: '§4 total floor area' },
      { sourceId: 'plan2556', page: '50', clause: '§22 FAR' },
    ],
    ratifiedByCandidate: R,
    notes: ['Zoning exclusions for parking/plant/basement NOT verified; v0.1 counts all plates.'],
  },
  'c5.osr': {
    id: 'c5.osr',
    title: 'C-5 open space ratio >= 3% of total floor area',
    authority: 'local-zoning',
    kind: 'numeric-limit',
    implementation: 'scalar',
    content: 'as-reported',
    appliesWhen: 'Always.',
    requirement: 'O_plan >= 3/100 x G.',
    citations: [{ sourceId: 'plan2556', page: '50', clause: '§22 OSR' }],
    ratifiedByCandidate: R,
    notes: [],
  },
  'c5.planting': {
    id: 'c5.planting',
    title: 'C-5 permeable planting >= 50% of open space',
    authority: 'local-zoning',
    kind: 'numeric-limit',
    implementation: 'scalar',
    content: 'as-reported',
    appliesWhen: 'Always.',
    requirement: 'T >= 1/2 x O_plan, T permeable planting inside plan open space.',
    citations: [{ sourceId: 'plan2556', page: '50', clause: '§22 planting' }],
    ratifiedByCandidate: R,
    notes: ['Paving (incl. traffic loop) can be uncovered open space yet reduces planting.'],
  },
  'c5.aggregate-after-subdivision': {
    id: 'c5.aggregate-after-subdivision',
    title: 'Aggregate limits after subdivision / transfer',
    authority: 'local-zoning',
    kind: 'evidence-gate',
    implementation: 'evidence-gate',
    content: 'as-reported',
    appliesWhen: 'Land previously used for a building site and subdivided/transferred.',
    requirement: 'Aggregate FAR/OSR limits apply across the original site.',
    citations: [{ sourceId: 'plan2556', page: '50', clause: '§22' }],
    ratifiedByCandidate: R,
    notes: ['Land history is site evidence; unknown stays open.'],
  },
  'plan.transport-reservation': {
    id: 'plan.transport-reservation',
    title: 'Transport project ROW reservation (ข 56 / ข 57)',
    authority: 'overlay',
    kind: 'evidence-gate',
    implementation: 'evidence-gate',
    content: 'as-reported',
    appliesWhen: 'Parcel overlaps a designated project ROW.',
    requirement: 'Land inside designated project ROW reserved for transport/public benefit.',
    citations: [
      { sourceId: 'plan2556', page: '75', clause: '§§44-45' },
      { sourceId: 'transportAnnex', page: '16', clause: 'ข 56 (Convent 16 m), ข 57 (Decho)' },
    ],
    ratifiedByCandidate: R,
    notes: ['Parcel-level overlap at 313 Silom unverified.'],
  },
  'overlay.naradhiwas': {
    id: 'overlay.naradhiwas',
    title: 'Naradhiwas Rajanagarindra corridor restrictions',
    authority: 'overlay',
    kind: 'evidence-gate',
    implementation: 'not-modeled',
    content: 'as-reported',
    appliesWhen: 'Within 15 m of legal road edge on the specified segment.',
    requirement: 'Named restrictions incl. 12 m height and 1,000 m2 per building.',
    citations: [{ sourceId: 'naradhiwas', page: '115', clause: '§3 and map, PDF pp. 115-116' }],
    ratifiedByCandidate: R,
    notes: [],
  },
  'overlay.caat-height': {
    id: 'overlay.caat-height',
    title: 'CAAT air-navigation height clearance',
    authority: 'overlay',
    kind: 'evidence-gate',
    implementation: 'scalar',
    content: 'as-reported',
    appliesWhen: 'Site within an air-navigation safety zone (screening required).',
    requirement: 'Highest point <= CAAT permitted height.',
    citations: [{ sourceId: 'caat', clause: 'height inspection procedure' }],
    ratifiedByCandidate: R,
    notes: ['Datum conversion (MSL vs site datum) is the evidence provider\'s responsibility.'],
  },
  'regime.eia-screening': {
    id: 'regime.eia-screening',
    title: 'EIA screening (separate regime)',
    authority: 'separate-regime',
    kind: 'evidence-gate',
    implementation: 'evidence-gate',
    content: 'as-reported',
    appliesWhen: 'Collective housing / large buildings per annex thresholds, incl. below MR33 height.',
    requirement: 'Screen separately; EIA requirement is not a zoning pass/fail.',
    citations: [{ sourceId: 'onepEia', page: '1', clause: 'annex items 27, 31' }],
    ratifiedByCandidate: R,
    notes: [],
  },
  'bma.large-building-class': {
    id: 'bma.large-building-class',
    title: 'BMA large-building classification',
    authority: 'local-building',
    kind: 'trigger',
    implementation: 'scalar',
    content: 'as-reported',
    appliesWhen: 'Per building.',
    requirement: 'Large if GFA > 2,000 m2, or roof deck >= 15 m and area > 1,000 m2.',
    citations: [{ sourceId: 'bma2544', page: '1', clause: '§5' }],
    ratifiedByCandidate: R,
    notes: ['Classification only; produces no pass/fail.'],
  },
  'bma.road-height': {
    id: 'bma.road-height',
    title: 'Road-width height plane (2:1 to far ROW boundary)',
    authority: 'local-building',
    kind: 'spatial-limit',
    implementation: 'checker-geometry',
    content: 'as-reported',
    appliesWhen: 'Every point of every building.',
    requirement: 'z - roadDatumZ <= 2 x perpendicular distance to far legal boundary of nearest public road.',
    citations: [
      { sourceId: 'bma2544', page: '1', clause: '§5(4), §5(7) ROW definition' },
      { sourceId: 'bma2544', page: '14', clause: '§49' },
    ],
    ratifiedByCandidate: R,
    notes: ['Perpendicular foot must lie within authenticated alignment extent; otherwise conditional.'],
  },
  'bma.road-height-wide-road-exception': {
    id: 'bma.road-height-wide-road-exception',
    title: 'Wide-road exception to §49',
    authority: 'local-building',
    kind: 'exception',
    implementation: 'not-modeled',
    content: 'as-reported',
    appliesWhen: 'Conditions on 80 m road, 100 m proximity and 12 m access.',
    requirement: 'Relief from §49. Not claimed in v0.1 (base §49 applied).',
    citations: [{ sourceId: 'bma2544', page: '14', clause: '§49 exception' }],
    ratifiedByCandidate: R,
    notes: ['Not applying a relief is conservative; produces no check result.'],
  },
  'bma.road-setback': {
    id: 'bma.road-setback',
    title: 'Road setback by ROW width (§50)',
    authority: 'local-building',
    kind: 'spatial-limit',
    implementation: 'checker-geometry',
    content: 'as-reported',
    appliesWhen: 'Qualifying buildings (incl. > 2 storeys or > 8 m); all buildings for ROW < 6 m.',
    requirement: 'ROW < 6: 3 m from centreline. Qualifying: ROW < 10: 6 m from centreline; 10 <= ROW <= 20: ROW/10 from near boundary; ROW > 20: 2 m from near boundary.',
    citations: [{ sourceId: 'bma2544', page: '15', clause: '§50' }],
    ratifiedByCandidate: R,
    notes: [
      'Non-monotone across branches; uncertain width spanning branches -> conditional.',
      'Use actual centreline; 6 - W/2 shortcut assumes symmetric straight ROW.',
      'Small-residential exception unresolved; stronger qualifying setback used as declared assumption.',
    ],
  },
  'bma.corner-chamfer': {
    id: 'bma.corner-chamfer',
    title: 'Corner chamfer at road intersection (§51)',
    authority: 'local-building',
    kind: 'spatial-limit',
    implementation: 'not-modeled',
    content: 'as-reported',
    appliesWhen: 'Two qualifying roads meeting at an angle (trigger not at exactly 135°).',
    requirement: 'Symmetric 4 m chord; legs 2/sin(θ/2).',
    citations: [{ sourceId: 'bma2544', page: '14', clause: '§51' }],
    ratifiedByCandidate: R,
    notes: ['Out of v0.1 single-frontage scope.'],
  },
  'bma.open-space-land': {
    id: 'bma.open-space-land',
    title: 'BMA open space as % of land (§52)',
    authority: 'local-building',
    kind: 'numeric-limit',
    implementation: 'scalar',
    content: 'as-reported',
    appliesWhen: 'Always; residential/residential-mixed vs standalone nonresidential.',
    requirement: 'O_bma >= 30/100 x A (condo) or 10/100 x A (office).',
    citations: [{ sourceId: 'bma2544', page: '15', clause: '§52' }],
    ratifiedByCandidate: R,
    notes: ['Denominator is LAND, distinct from C-5 OSR (GFA) and MR55 §33 (largest floor).'],
  },
  'bma.roadside-access': {
    id: 'bma.roadside-access',
    title: 'Roadside façade or front clear width (§§52(6), 53)',
    authority: 'local-building',
    kind: 'spatial-limit',
    implementation: 'checker-geometry',
    content: 'as-reported',
    appliesWhen: 'Applicable buildings.',
    requirement: 'Street façade > 1/8 perimeter and <= 20 m from public way; else 6 m (12 m above 3 storeys) front clear width continuous >= 1/6 perimeter with >= 6 m link to public way.',
    citations: [{ sourceId: 'bma2544', page: '15', clause: '§52(6), §53' }],
    ratifiedByCandidate: R,
    notes: [],
  },
  'bma.rear-walkway': {
    id: 'bma.rear-walkway',
    title: '2 m uncovered rear walkway (§52(7))',
    authority: 'local-building',
    kind: 'spatial-limit',
    implementation: 'checker-geometry',
    content: 'declared-assumption',
    appliesWhen: 'Office (conservative classification).',
    requirement: '2 m uncovered rear walkway.',
    citations: [{ sourceId: 'bma2544', page: '15', clause: '§52(7)' }],
    ratifiedByCandidate: R,
    notes: [],
  },
  'bma.private-side-openings': {
    id: 'bma.private-side-openings',
    title: 'Private-side clearance for unplaced openings',
    authority: 'local-building',
    kind: 'spatial-limit',
    implementation: 'checker-geometry',
    content: 'declared-assumption',
    appliesWhen: 'Building height > 9 m or >= 3 storeys.',
    requirement: '3 m from private boundaries on all sides (conservative combination of BMA §54 and MR55 §50).',
    citations: [
      { sourceId: 'bma2544', page: '16', clause: '§54' },
      { sourceId: 'mr55', page: '11', clause: '§50' },
    ],
    ratifiedByCandidate: R,
    notes: ['Lower buildings: content not extracted -> unknown.'],
  },
  'bma.clear-ring': {
    id: 'bma.clear-ring',
    title: 'Clear ring around building (§55)',
    authority: 'local-building',
    kind: 'spatial-limit',
    implementation: 'checker-geometry',
    content: 'as-reported',
    appliesWhen: 'Applicable buildings; whole-building height applied to every level.',
    requirement: '1 m clear through 15 m height; 2 m above 15 m.',
    citations: [{ sourceId: 'bma2544', page: '16', clause: '§55' }],
    ratifiedByCandidate: R,
    notes: [],
  },
  'mr55.road-setback': {
    id: 'mr55.road-setback',
    title: 'MR55 §41 road setback (checked alongside BMA §50)',
    authority: 'national-ministerial',
    kind: 'spatial-limit',
    implementation: 'checker-geometry',
    content: 'inspected-secondary',
    appliesWhen: 'Building adjoining a public road. Applies jointly with BMA §50 per BMA permit form; evaluated separately.',
    requirement:
      'ROW < 6 m: 3 m from road centreline. Qualifying buildings (higher than two storeys or > 8 m, and the listed commercial/public/etc. categories): ROW < 10 m: 6 m from centreline; 10 <= ROW <= 20 m: ROW/10 from the near ROW boundary; ROW > 20 m: 2 m from the near ROW boundary.',
    citations: [
      { sourceId: 'mr55', page: '9-10', clause: '§41 (ASA consolidation, PDF indices 8-9, inspected 2026-12-07)' },
      { sourceId: 'bmaPermitForm', page: '4', clause: 'pp. 4-6' },
    ],
    ratifiedByCandidate: R,
    notes: [
      'Source is a professional-secondary consolidation; primary Gazette text not independently verified.',
      'Category membership (commercial/public/etc.) of condo/office is not modeled: a building not qualifying by storeys/height is treated as indeterminate (conditional), never as non-qualifying.',
      'Non-qualifying building on ROW >= 6 m: no §41 distance asserted; result stays unknown.',
      'Width interval spanning branches -> conditional with every branch listed (rule is non-monotone).',
      'Uses the legal centreline/near boundary alignments independently measured by the checker.',
    ],
  },
  'mr55.road-height': {
    id: 'mr55.road-height',
    title: 'MR55 §44 road-width height (2:1 to opposite boundary of nearest public road)',
    authority: 'national-ministerial',
    kind: 'spatial-limit',
    implementation: 'checker-geometry',
    content: 'inspected-secondary',
    appliesWhen: 'Every point of every building, single declared public frontage only. Applies jointly with BMA §49; evaluated separately.',
    requirement:
      'Height at any point <= 2 x horizontal perpendicular distance from that point to the opposite boundary of the nearest public road. Vertical datum is road level or constructed ground; the lower (more restrictive) is used.',
    citations: [
      { sourceId: 'mr55', page: '9-10', clause: '§44 (ASA consolidation, PDF indices 8-9, inspected 2026-12-07)' },
      { sourceId: 'mr55', page: '9-10', clause: '§§45-46 two-road / corner cases (not modeled)' },
      { sourceId: 'bmaPermitForm', page: '4', clause: 'pp. 4-6' },
    ],
    ratifiedByCandidate: R,
    notes: [
      'Source is a professional-secondary consolidation; primary Gazette text not independently verified.',
      'MR68-inserted exception for separately classified rooftop structures is NOT claimed: every mass, incl. parapets and roof structures, is checked.',
      '§§45-46 (two roads, corners) outside single-frontage scope; no exemption presumed. Unknown/second frontage or missing alignment -> unknown/conditional.',
      'Declared scope assumption: with single-frontage evidence the declared frontage road is taken as the nearest public road.',
      'Perpendicular foot must lie within the authenticated far alignment extent; otherwise conditional.',
    ],
  },
  'mr55.open-space-largest-floor': {
    id: 'mr55.open-space-largest-floor',
    title: 'MR55 §33 exterior open space (largest floor denominator)',
    authority: 'national-ministerial',
    kind: 'numeric-limit',
    implementation: 'checker-geometry',
    content: 'inspected-secondary',
    appliesWhen: 'Per building.',
    requirement:
      'Exterior open space >= 30/100 x largest floor area of the building (residential / collective residential) or 10/100 x largest floor area (non-residential).',
    citations: [{ sourceId: 'mr55', page: '7', clause: '§33 (ASA consolidation, PDF index 6, inspected 2026-12-07)' }],
    ratifiedByCandidate: R,
    notes: [
      'Source is a professional-secondary consolidation; primary Gazette text not independently verified.',
      'Denominator is the LARGEST FLOOR, distinct from BMA §52 (land) and C-5 OSR (total floor area).',
      'Largest floor = largest counted floor outline of the building incl. below-grade plates (conservative); open space = parcel minus roofed projection.',
      'More than one building, or an unsupported roof union -> unknown (allocation of shared open space not modeled).',
    ],
  },
  'mr55.building-separation': {
    id: 'mr55.building-separation',
    title: 'MR55 §48 separation between buildings',
    authority: 'national-ministerial',
    kind: 'spatial-limit',
    implementation: 'checker-geometry',
    content: 'as-reported',
    appliesWhen: 'More than one building on the site.',
    requirement: '4/5/6 m open-façade separation branches (branch selection not extracted).',
    citations: [{ sourceId: 'mr55', page: '10', clause: '§48' }],
    ratifiedByCandidate: R,
    notes: [],
  },
  'mr33.trigger': {
    id: 'mr33.trigger',
    title: 'MR33 high-rise / extra-large trigger',
    authority: 'national-ministerial',
    kind: 'trigger',
    implementation: 'scalar',
    content: 'as-reported',
    appliesWhen: 'Per building.',
    requirement: 'Roof deck >= 23.00 m above construction ground, or counted area >= 10,000 m2 in one building.',
    citations: [
      { sourceId: 'mr33', page: '1', clause: '§1 as amended' },
      { sourceId: 'mr33Original', clause: '§1' },
      { sourceId: 'mr50', page: '2', clause: 'amendments' },
    ],
    ratifiedByCandidate: R,
    notes: ['Classification only; produces no pass/fail.'],
  },
  'mr33.frontage-and-route': {
    id: 'mr33.frontage-and-route',
    title: 'MR33 §2 frontage and public route width',
    authority: 'national-ministerial',
    kind: 'numeric-limit',
    implementation: 'scalar',
    content: 'as-reported',
    appliesWhen: 'MR33 triggered.',
    requirement: '>= 12 m contiguous frontage on public ROW >= 10 m (building <= 30,000 m2) or >= 18 m (> 30,000 m2), continuously to a connecting public road of that width.',
    citations: [{ sourceId: 'mr33', page: '2', clause: '§2' }],
    ratifiedByCandidate: R,
    notes: ['Exactly 30,000 m2 stays in the 10 m branch.'],
  },
  'mr33.site-access-strip': {
    id: 'mr33.site-access-strip',
    title: 'MR33 §2 12 m on-site clear strip to building',
    authority: 'national-ministerial',
    kind: 'spatial-limit',
    implementation: 'checker-geometry',
    content: 'as-reported',
    appliesWhen: 'MR33 triggered.',
    requirement: '>= 12 m clear on-site strip from frontage to the building area.',
    citations: [{ sourceId: 'mr33', page: '2', clause: '§2' }],
    ratifiedByCandidate: R,
    notes: [],
  },
  'mr33.traffic-loop': {
    id: 'mr33.traffic-loop',
    title: 'MR33 §3 6 m uncovered traffic surface around building',
    authority: 'national-ministerial',
    kind: 'spatial-limit',
    implementation: 'checker-geometry',
    content: 'as-reported',
    appliesWhen: 'MR33 triggered.',
    requirement: 'Uncovered 6 m traffic surface around the building.',
    citations: [{ sourceId: 'mr33', page: '2', clause: '§3' }],
    ratifiedByCandidate: R,
    notes: ['Loop is paved; it reduces achievable planting.'],
  },
  'mr33.clearance-6m': {
    id: 'mr33.clearance-6m',
    title: 'MR33 §4 6 m from outermost extent',
    authority: 'national-ministerial',
    kind: 'spatial-limit',
    implementation: 'checker-geometry',
    content: 'as-reported',
    appliesWhen: 'MR33 triggered.',
    requirement: '6 m from outermost extent above and below grade to other land or public road (foundation exception).',
    citations: [{ sourceId: 'mr33', page: '2', clause: '§4' }],
    ratifiedByCandidate: R,
    notes: [],
  },
  'mr33.far': {
    id: 'mr33.far',
    title: 'MR33 §5 site-wide FAR <= 10:1',
    authority: 'national-ministerial',
    kind: 'numeric-limit',
    implementation: 'scalar',
    content: 'as-reported',
    appliesWhen: 'MR33 triggered.',
    requirement: 'G <= 10 x A (separate applicability from C-5 FAR).',
    citations: [{ sourceId: 'mr33', page: '2', clause: '§5' }],
    ratifiedByCandidate: R,
    notes: [],
  },
  'mr33.open-space': {
    id: 'mr33.open-space',
    title: 'MR33 §6 land-based open space',
    authority: 'national-ministerial',
    kind: 'numeric-limit',
    implementation: 'not-modeled',
    content: 'content-not-extracted',
    appliesWhen: 'MR33 triggered.',
    requirement: 'Land-based open-space percentage not extracted into this matrix.',
    citations: [{ sourceId: 'mr33', page: '2', clause: '§6' }],
    ratifiedByCandidate: R,
    notes: [],
  },
  'mr69.emergency-systems': {
    id: 'mr69.emergency-systems',
    title: 'MR69 emergency space and systems',
    authority: 'national-ministerial',
    kind: 'evidence-gate',
    implementation: 'not-modeled',
    content: 'content-not-extracted',
    appliesWhen: 'MR33 triggered.',
    requirement: 'Emergency space and building systems provisions (not modeled).',
    citations: [{ sourceId: 'mr69', clause: 'whole instrument' }],
    ratifiedByCandidate: R,
    notes: [],
  },
};

export function ruleDefinition(id: RuleId): RuleDefinition {
  return RULE_MATRIX[id];
}
