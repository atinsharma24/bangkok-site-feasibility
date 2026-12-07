import type { Range } from './coords';
import type { EvidenceGrade, Evidenced } from './evidence';
import type { RuleId } from './ruleIds';
import type { OverlayEvidence, ParcelProvenance, RoadEvidence, UseType, SiteInput } from './site';

/**
 * Check output contract (frozen).
 *
 * Status semantics:
 *  - pass:           evaluated; requirement met for the whole adverse interval.
 *  - fail:           evaluated; requirement violated for the whole adverse interval.
 *  - conditional:    evaluated, but the outcome depends on an interval straddling the
 *                    limit, an unresolved applicability gate, or a declared assumption.
 *  - unknown:        required evidence or rule content is missing, or the check has
 *                    not been run (e.g. awaiting checker geometry).
 *  - not-applicable: applicability positively resolved as not triggered.
 *
 * No check output can express unconditional parcel-level compliance: the overall
 * status type has no 'pass' member.
 */
export type CheckStatus = 'pass' | 'fail' | 'conditional' | 'unknown' | 'not-applicable';

export type Comparator = '<=' | '>=' | 'gate';

export type CheckUnits = 'm' | 'm2' | 'none';

export type CheckSubject =
  | { readonly kind: 'site' }
  | { readonly kind: 'building'; readonly buildingId: string };

export interface CheckResult {
  readonly ruleId: RuleId;
  readonly subject: CheckSubject;
  readonly status: CheckStatus;
  readonly comparator: Comparator;
  /** Measured/derived value interval, or null for gates. */
  readonly actual: Range | null;
  /** Limit interval, or null for gates. */
  readonly limit: Range | null;
  readonly units: CheckUnits;
  /**
   * Worst-case margin in `units`: '<=' => limit.min - actual.max;
   * '>=' => actual.min - limit.max. Negative = adverse. null for gates.
   */
  readonly margin: number | null;
  /** Grades of the inputs used (site/road evidence), separate from rule provenance. */
  readonly inputGrades: readonly EvidenceGrade[];
  readonly reasons: readonly string[];
  /** Who produced it. Placeholders are replaced by checker results via mergeResults. */
  readonly producedBy: 'rules-scalar' | 'independent-checker' | 'placeholder';
}

export type TriggerState = 'triggered' | 'not-triggered' | 'indeterminate';

export interface BuildingClassification {
  readonly buildingId: string;
  /** MR33 §1: roof deck >= 23.00 m above construction ground. */
  readonly mr33HighRise: TriggerState;
  /** MR33 §1: counted area >= 10,000 m2 in one building. */
  readonly mr33ExtraLarge: TriggerState;
  readonly mr33: TriggerState;
  /** MR33 §2 route branch: <=30,000 m2 -> 10 m, >30,000 m2 -> 18 m. */
  readonly mr33RequiredRowM: Range;
  /** BMA §5 large class: GFA > 2,000 m2, or roof deck >= 15 m and area > 1,000 m2. */
  readonly bmaLarge: TriggerState;
}

/** Per-building measures computed by the independent checker. */
export interface BuildingMeasures {
  readonly buildingId: string;
  readonly countedAreaM2: Range;
  /** Roof deck height above construction ground. */
  readonly roofDeckHeightM: Range;
  /** Highest point incl. parapet above construction ground. */
  readonly highestPointM: Range;
  readonly storeys: number;
}

/**
 * Scalar measures the checker hands to the pure rule functions. Open-space areas are
 * kept per legal definition even if v0.1 geometry computes them identically.
 */
export interface RuleMeasures {
  readonly use: UseType;
  readonly scenario: SiteInput['scenario'];
  readonly parcelProvenance: ParcelProvenance;
  /** Grade applied to geometry-derived measures (from parcel provenance). */
  readonly geometryGrade: EvidenceGrade;
  readonly siteAreaM2: Range;
  readonly deedAreaM2: Evidenced<Range>;
  readonly traceAreaM2: number;
  /** G: counted floor area across all floors of all buildings on the site. */
  readonly totalCountedAreaM2: Range;
  /** O under the C-5 plan open-space definition (uncovered land). */
  readonly openSpacePlanM2: Range;
  /** O under the BMA §52 land open-space definition. */
  readonly openSpaceBmaM2: Range;
  /** T: permeable planting inside plan open space. */
  readonly plantingM2: Range;
  readonly buildings: readonly BuildingMeasures[];
  readonly zoneMembership: SiteInput['zoneMembership'];
  readonly frontageRoad: Pick<RoadEvidence, 'rowWidthM' | 'publicStatus' | 'connectingRoute'>;
  readonly frontageLengthM: Evidenced<Range>;
  readonly additionalRoadFrontage: SiteInput['additionalRoadFrontage'];
  readonly officeOperatingAreaM2: Evidenced<Range>;
  readonly overlays: OverlayEvidence;
}

export type OverallStatus = 'fail' | 'conditional';

export interface OverallAssessment {
  readonly status: OverallStatus;
  /** True iff no modeled (scalar/geometry) check failed or remained open. */
  readonly modeledChecksPass: boolean;
  readonly failing: readonly RuleId[];
  readonly open: readonly RuleId[];
  readonly unratifiedRules: readonly RuleId[];
  readonly statement: string;
}

export interface CheckReport {
  readonly contractVersion: string;
  readonly ruleMatrixVersion: string;
  readonly revision: number;
  readonly inputHash: string;
  readonly conceptId: string;
  readonly classifications: readonly BuildingClassification[];
  readonly results: readonly CheckResult[];
  readonly overall: OverallAssessment;
}
