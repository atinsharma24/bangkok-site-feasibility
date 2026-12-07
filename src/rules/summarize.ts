import type { CheckReport, CheckResult, CheckSubject, OverallAssessment, RuleMeasures } from '../contracts/check';
import type { RuleId } from '../contracts/ruleIds';
import { CONTRACT_VERSION } from '../contracts/version';
import { evaluateScalarRules } from './evaluate';
import { RULE_MATRIX, RULE_MATRIX_VERSION } from './matrix';

function subjectKey(s: CheckSubject): string {
  return s.kind === 'site' ? 'site' : `building:${s.buildingId}`;
}

function resultKey(r: CheckResult): string {
  return `${r.ruleId}|${subjectKey(r.subject)}`;
}

/**
 * Replace scalar/placeholder results with independent-checker results for the same
 * rule and subject. Checker results without a matching entry are appended. Several
 * checker results for one key (e.g. one per vertex) are all kept.
 */
export function mergeResults(base: readonly CheckResult[], checker: readonly CheckResult[]): CheckResult[] {
  const replaced = new Set(checker.map(resultKey));
  return [...base.filter((r) => !replaced.has(resultKey(r))), ...checker];
}

function unique(ids: readonly RuleId[]): RuleId[] {
  return [...new Set(ids)];
}

/**
 * Overall assessment. Never returns a pass: the best outcome is 'conditional' with
 * `modeledChecksPass: true`, because interpretations are unratified and site evidence
 * gates remain.
 */
export function summarize(results: readonly CheckResult[], scenario: RuleMeasures['scenario']): OverallAssessment {
  const failing = unique(results.filter((r) => r.status === 'fail').map((r) => r.ruleId));
  const open = unique(results.filter((r) => r.status === 'conditional' || r.status === 'unknown').map((r) => r.ruleId));
  const unratifiedRules = unique(
    results.filter((r) => r.status !== 'not-applicable' && !RULE_MATRIX[r.ruleId].ratifiedByCandidate).map((r) => r.ruleId),
  );
  const modeled = results.filter((r) => {
    const impl = RULE_MATRIX[r.ruleId].implementation;
    return impl === 'scalar' || impl === 'checker-geometry';
  });
  const modeledChecksPass =
    failing.length === 0 && modeled.length > 0 && modeled.every((r) => r.status === 'pass' || r.status === 'not-applicable');

  const parts: string[] = [];
  if (failing.length > 0) parts.push(`Fails ${failing.length} rule(s): ${failing.join(', ')}.`);
  else parts.push(modeledChecksPass ? 'All modeled checks pass.' : 'Some modeled checks are not resolved.');
  parts.push(`${open.length} open (conditional/unknown) rule(s); ${unratifiedRules.length} interpretation(s) not ratified.`);
  if (scenario === 'illustrative') parts.push('Illustrative scenario: not a site finding.');
  parts.push('Not all applicable regulations are covered; legal verification is incomplete.');
  parts.push('Concept-stage screening only; not a compliance determination.');

  return {
    status: failing.length > 0 ? 'fail' : 'conditional',
    modeledChecksPass,
    failing,
    open,
    unratifiedRules,
    statement: parts.join(' '),
  };
}

export interface BuildReportArgs {
  readonly revision: number;
  readonly inputHash: string;
  readonly conceptId: string;
  readonly measures: RuleMeasures;
  /** Results computed by the independent checker (geometry rules). */
  readonly checkerResults: readonly CheckResult[];
}

export function buildReport(a: BuildReportArgs): CheckReport {
  const scalar = evaluateScalarRules(a.measures);
  const results = mergeResults(scalar.results, a.checkerResults);
  return {
    contractVersion: CONTRACT_VERSION,
    ruleMatrixVersion: RULE_MATRIX_VERSION,
    revision: a.revision,
    inputHash: a.inputHash,
    conceptId: a.conceptId,
    classifications: scalar.classifications,
    results,
    overall: summarize(results, a.measures.scenario),
  };
}
