import type { CheckResult, CheckSubject, CheckUnits, TriggerState } from '../contracts/check';
import type { Range } from '../contracts/coords';
import type { EvidenceGrade } from '../contracts/evidence';
import type { RuleId } from '../contracts/ruleIds';
import type { Fraction } from './matrix';

/**
 * Interval comparison. Thresholds are inclusive as the rule states (<= / >=).
 * - '<=': pass iff actual.max <= limit.min; fail iff actual.min > limit.max.
 * - '>=': pass iff actual.min >= limit.max; fail iff actual.max < limit.min.
 * Anything else straddles the limit -> 'conditional' (indeterminate near threshold).
 * This takes the adverse bound per rule automatically when site area or a width is
 * uncertain: e.g. FAR uses the smallest area, land open space the largest.
 */
export function scale(r: Range, f: Fraction | number): Range {
  if (typeof f === 'number') {
    return f >= 0 ? { min: r.min * f, max: r.max * f } : { min: r.max * f, max: r.min * f };
  }
  // Multiply first, divide second: exact for integer-valued inputs.
  return { min: (r.min * f.num) / f.den, max: (r.max * f.num) / f.den };
}

export function add(a: Range, b: Range): Range {
  return { min: a.min + b.min, max: a.max + b.max };
}

export function hull(rs: readonly Range[]): Range | null {
  if (rs.length === 0) return null;
  return { min: Math.min(...rs.map((r) => r.min)), max: Math.max(...rs.map((r) => r.max)) };
}

/** Upper envelope of several quantities (e.g. tallest of several buildings). */
export function maxOf(rs: readonly Range[]): Range | null {
  if (rs.length === 0) return null;
  return { min: Math.max(...rs.map((r) => r.min)), max: Math.max(...rs.map((r) => r.max)) };
}

export interface CompareArgs {
  readonly ruleId: RuleId;
  readonly subject: CheckSubject;
  readonly actual: Range;
  readonly limit: Range;
  readonly units: CheckUnits;
  readonly inputGrades: readonly EvidenceGrade[];
  readonly reasons?: readonly string[];
}

const STRADDLE = 'Indeterminate: measurement or evidence interval straddles the limit.';

export function atMost(a: CompareArgs): CheckResult {
  const status = a.actual.max <= a.limit.min ? 'pass' : a.actual.min > a.limit.max ? 'fail' : 'conditional';
  return {
    ruleId: a.ruleId,
    subject: a.subject,
    status,
    comparator: '<=',
    actual: a.actual,
    limit: a.limit,
    units: a.units,
    margin: a.limit.min - a.actual.max,
    inputGrades: a.inputGrades,
    reasons: status === 'conditional' ? [...(a.reasons ?? []), STRADDLE] : [...(a.reasons ?? [])],
    producedBy: 'rules-scalar',
  };
}

export function atLeast(a: CompareArgs): CheckResult {
  const status = a.actual.min >= a.limit.max ? 'pass' : a.actual.max < a.limit.min ? 'fail' : 'conditional';
  return {
    ruleId: a.ruleId,
    subject: a.subject,
    status,
    comparator: '>=',
    actual: a.actual,
    limit: a.limit,
    units: a.units,
    margin: a.actual.min - a.limit.max,
    inputGrades: a.inputGrades,
    reasons: status === 'conditional' ? [...(a.reasons ?? []), STRADDLE] : [...(a.reasons ?? [])],
    producedBy: 'rules-scalar',
  };
}

export function gate(
  ruleId: RuleId,
  subject: CheckSubject,
  status: CheckResult['status'],
  inputGrades: readonly EvidenceGrade[],
  reasons: readonly string[],
  producedBy: CheckResult['producedBy'] = 'rules-scalar',
): CheckResult {
  return {
    ruleId,
    subject,
    status,
    comparator: 'gate',
    actual: null,
    limit: null,
    units: 'none',
    margin: null,
    inputGrades,
    reasons,
    producedBy,
  };
}

/** value >= threshold */
export function triggerAtLeast(r: Range, threshold: number): TriggerState {
  if (r.min >= threshold) return 'triggered';
  if (r.max < threshold) return 'not-triggered';
  return 'indeterminate';
}

/** value > threshold (strict) */
export function triggerOver(r: Range, threshold: number): TriggerState {
  if (r.min > threshold) return 'triggered';
  if (r.max <= threshold) return 'not-triggered';
  return 'indeterminate';
}

export function triggerAny(...ts: readonly TriggerState[]): TriggerState {
  if (ts.includes('triggered')) return 'triggered';
  if (ts.every((t) => t === 'not-triggered')) return 'not-triggered';
  return 'indeterminate';
}

export function triggerAll(...ts: readonly TriggerState[]): TriggerState {
  if (ts.includes('not-triggered')) return 'not-triggered';
  if (ts.every((t) => t === 'triggered')) return 'triggered';
  return 'indeterminate';
}

/**
 * Applies a trigger to an evaluated requirement. If the trigger is indeterminate,
 * a pass stays pass (holds either way); anything else becomes conditional.
 */
export function gateByTrigger(trigger: TriggerState, r: CheckResult, ruleLabel: string): CheckResult {
  if (trigger === 'triggered') return r;
  if (trigger === 'not-triggered') {
    return gate(r.ruleId, r.subject, 'not-applicable', r.inputGrades, [`${ruleLabel} not triggered.`]);
  }
  if (r.status === 'pass' || r.status === 'not-applicable') {
    return { ...r, reasons: [...r.reasons, `${ruleLabel} trigger indeterminate; requirement met either way.`] };
  }
  return {
    ...r,
    status: r.status === 'unknown' ? 'unknown' : 'conditional',
    reasons: [...r.reasons, `${ruleLabel} trigger indeterminate; outcome depends on applicability.`],
  };
}
