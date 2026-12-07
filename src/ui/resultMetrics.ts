import type { CheckReport, Concept, Envelope, Range, ResultResponse, RuleId, SiteInput } from '../contracts';
import { COUNTED_AREA_CAP_M2 } from '../geometry/envelope';
import { PARAMS } from '../rules/matrix';

export type CheckedConcept = { concept: Concept; report: CheckReport };

export const SCREENING_AREA_CAP_M2 = COUNTED_AREA_CAP_M2;
// The producer keeps this cap private. Keep the documented one-metre
// allowance in sync via a test against the production worker's top slice.
export const SCREENING_HEIGHT_CAP_M = PARAMS.mr33.highRiseRoofDeckAtLeastM - 1;

export function nominalFarCeilingM2(traceAreaM2: number): number | undefined {
  return Number.isFinite(traceAreaM2) && traceAreaM2 > 0 ? traceAreaM2 * PARAMS.c5.farMax : undefined;
}

export function roadScreening(site: SiteInput | null, envelope?: Envelope) {
  const road = site?.frontageRoad;
  const missing = road && [road.nearBoundary, road.farBoundary, road.centreline].find((alignment) => alignment.state === 'unknown');
  if (missing?.state === 'unknown') return { status: 'unavailable', reason: missing.reason } as const;

  const hasRoadLimitations = envelope?.unsupported.some(({ ruleId }) =>
    ruleId === 'bma.road-setback' || ruleId === 'bma.road-height'
    || ruleId === 'mr55.road-setback' || ruleId === 'mr55.road-height');
  if (hasRoadLimitations) return {
    status: 'conditional',
    reason: 'Road setback and height depend on alignment, width and level evidence. Review the model limitations for any controls the worker could not apply.',
  } as const;
}

export function candidateOutcome(result: ResultResponse, retained: number) {
  // The frozen protocol has no generated-count field. The production worker
  // emits one concept-scoped warning for each definite checker rejection.
  const rejected = result.warnings.filter(({ code, path, message }) =>
    code === 'unsupported-use' && path.startsWith('concepts.') && message.startsWith('Excluded '));
  const generatedAndChecked = result.concepts.length === retained ? retained + rejected.length : undefined;
  return { generatedAndChecked, rejected, intended: 2 };
}

export function checkedConcepts(result: ResultResponse): CheckedConcept[] {
  const belongs = (entry: { revision: number; inputHash: string }) =>
    entry.revision === result.revision && entry.inputHash === result.inputHash;
  const reports = new Map(result.reports.filter(belongs).map((report) => [report.conceptId, report]));
  return result.concepts.flatMap((concept) => {
    const report = reports.get(concept.id);
    return report && belongs(concept) ? [{ concept, report }] : [];
  });
}

export function conceptMetrics({ concept, report }: CheckedConcept) {
  const row = (ruleId: RuleId) => report.results.find((check) => check.ruleId === ruleId && check.subject.kind === 'site');
  const farCheck = row('c5.far');
  const gfa = farCheck?.actual;
  const gfaLimit = farCheck?.limit;
  // The C-5 matrix reports the 10× site area cap in m². Invert the same denominator
  // to retain the checker's area interval (which may reconcile trace and deed).
  const far: Range | undefined = gfa && gfaLimit && gfaLimit.min > 0
    ? { min: gfa.min * PARAMS.c5.farMax / gfaLimit.max, max: gfa.max * PARAMS.c5.farMax / gfaLimit.min }
    : undefined;
  const maxBuildingValue = (key: 'roofDeckZ' | 'highestZ' | 'storeys') =>
    concept.buildings.length ? Math.max(...concept.buildings.map((building) => building[key])) : undefined;
  return {
    far, gfa, gfaLimit,
    planOpen: row('c5.osr')?.actual,
    landOpen: row('bma.open-space-land')?.actual,
    planting: row('c5.planting')?.actual,
    roof: maxBuildingValue('roofDeckZ'),
    highest: maxBuildingValue('highestZ'),
    storeys: maxBuildingValue('storeys'),
  };
}
