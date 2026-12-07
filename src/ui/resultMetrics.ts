import type { CheckReport, Concept, Range, ResultResponse, RuleId } from '../contracts';
import { PARAMS } from '../rules/matrix';

export type CheckedConcept = { concept: Concept; report: CheckReport };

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
