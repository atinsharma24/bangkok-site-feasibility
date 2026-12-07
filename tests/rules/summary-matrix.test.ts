import { describe, expect, it } from 'vitest';
import type { CheckResult } from '../../src/contracts/check';
import { exact } from '../../src/contracts/coords';
import { known } from '../../src/contracts/evidence';
import { RULE_IDS, type RuleId } from '../../src/contracts/ruleIds';
import { CONTRACT_VERSION } from '../../src/contracts/version';
import { evaluateScalarRules } from '../../src/rules/evaluate';
import { RULE_MATRIX, RULE_MATRIX_AS_OF, RULE_MATRIX_VERSION } from '../../src/rules/matrix';
import { SOURCES } from '../../src/rules/sources';
import { buildReport, mergeResults, summarize } from '../../src/rules/summarize';
import { measures } from './fixtures';

const checkerPass = (ruleId: RuleId, buildingId = 'b1'): CheckResult => ({
  ruleId,
  subject: { kind: 'building', buildingId },
  status: 'pass',
  comparator: 'gate',
  actual: null,
  limit: null,
  units: 'none',
  margin: null,
  inputGrades: ['illustrative'],
  reasons: ['synthetic checker result'],
  producedBy: 'independent-checker',
});

// Passing synthetic condo: A=1000, G=4000, O=350 (>= 300 and >= 120), T=200 (>= 175), CAAT 50 m >= 21 m.
const passing = measures({
  openSpacePlanM2: exact(350),
  openSpaceBmaM2: exact(350),
  plantingM2: exact(200),
  overlays: { ...measures().overlays, caatMaxHeightM: known(exact(50), 'illustrative') },
});
const geometryRules: RuleId[] = [
  'bma.road-height', 'bma.road-setback', 'bma.roadside-access', 'bma.clear-ring', 'bma.private-side-openings',
  'mr55.road-height', 'mr55.road-setback', 'mr55.open-space-largest-floor',
];

describe('overall assessment never claims unconditional compliance', () => {
  it('scalar results alone: placeholders keep modeled checks unresolved', () => {
    const { results } = evaluateScalarRules(passing);
    const o = summarize(results, 'illustrative');
    expect(o.status).toBe('conditional');
    expect(o.modeledChecksPass).toBe(false);
    expect(o.open).toContain('bma.road-height');
    // MR55 §§41/44/33 are checker-geometry rules: per-building placeholders until the checker runs.
    for (const id of ['mr55.road-height', 'mr55.road-setback', 'mr55.open-space-largest-floor'] as const) {
      expect(results.find((r) => r.ruleId === id), id).toMatchObject({
        status: 'unknown', producedBy: 'placeholder', subject: { kind: 'building', buildingId: 'b1' },
      });
    }
  });

  it('a missing MR55 checker result keeps modeled checks unresolved (no silent pass)', () => {
    const partial = geometryRules.filter((id) => id !== 'mr55.open-space-largest-floor');
    const report = buildReport({ revision: 7, inputHash: 'h', conceptId: 'c1', measures: passing, checkerResults: partial.map((id) => checkerPass(id)) });
    expect(report.overall.modeledChecksPass).toBe(false);
    expect(report.overall.open).toContain('mr55.open-space-largest-floor');
  });

  it('all modeled checks pass -> still conditional, with open gates and unratified rules listed', () => {
    const report = buildReport({ revision: 7, inputHash: 'h', conceptId: 'c1', measures: passing, checkerResults: geometryRules.map((id) => checkerPass(id)) });
    expect(report.overall.modeledChecksPass).toBe(true);
    expect(report.overall.status).toBe('conditional');
    expect(report.overall.open).toEqual(expect.arrayContaining(['site.area-reconciliation']));
    expect(report.overall.unratifiedRules).toEqual(expect.arrayContaining(['mr55.road-setback', 'mr55.road-height', 'mr55.open-space-largest-floor']));
    expect(report.overall.statement).toMatch(/not a compliance determination/);
    expect(report.overall.statement).toMatch(/Not all applicable regulations are covered/);
    expect(report.overall.statement).toMatch(/Illustrative scenario/);
    expect(report).toMatchObject({ revision: 7, inputHash: 'h', contractVersion: CONTRACT_VERSION, ruleMatrixVersion: RULE_MATRIX_VERSION });
  });

  it('any failing modeled check -> fail', () => {
    const report = buildReport({ revision: 1, inputHash: 'h', conceptId: 'c1', measures: measures(), checkerResults: [] });
    expect(report.overall.status).toBe('fail');
    expect(report.overall.failing).toEqual(expect.arrayContaining(['c5.planting', 'bma.open-space-land']));
  });

  it('a checker fail on geometry overrides the placeholder and fails the concept', () => {
    const fail: CheckResult = { ...checkerPass('bma.road-height'), status: 'fail' };
    const merged = mergeResults(evaluateScalarRules(passing).results, [fail]);
    expect(merged.filter((r) => r.ruleId === 'bma.road-height')).toEqual([fail]);
    expect(summarize(merged, 'illustrative').status).toBe('fail');
  });
});

describe('rule matrix integrity', () => {
  it('one entry per rule id, keyed consistently', () => {
    for (const id of RULE_IDS) expect(RULE_MATRIX[id].id).toBe(id);
    expect(Object.keys(RULE_MATRIX).sort()).toEqual([...RULE_IDS].sort());
  });

  it('every citation resolves to a registered source; every rule has a citation', () => {
    for (const id of RULE_IDS) {
      const def = RULE_MATRIX[id];
      expect(def.citations.length, id).toBeGreaterThan(0);
      for (const c of def.citations) expect(SOURCES, `${id} -> ${c.sourceId}`).toHaveProperty(c.sourceId);
    }
  });

  it('nothing is marked ratified or opened by the team', () => {
    for (const id of RULE_IDS) expect(RULE_MATRIX[id].ratifiedByCandidate).toBe(false);
    for (const s of Object.values(SOURCES)) expect(s.openedByTeam).toBe(false);
  });

  it('dates are ISO and match reported publication/effective dates', () => {
    expect(RULE_MATRIX_AS_OF).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const s of Object.values(SOURCES)) {
      if ('published' in s) expect(s.published).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if ('effective' in s) expect(s.effective).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(SOURCES.plan2556.published).toBe('2013-05-16');
    expect(SOURCES.plan2556Amend2026.effective).toBe('2026-03-14');
    expect(SOURCES.bma2544.effective).toBe('2001-08-04');
  });

  it('every rule is either emitted as a result or is a classification/exception (nothing silently dropped)', () => {
    const emitted = new Set(evaluateScalarRules(measures()).results.map((r) => r.ruleId));
    const notEmitted = RULE_IDS.filter((id) => !emitted.has(id));
    expect(notEmitted.sort()).toEqual(['bma.large-building-class', 'bma.road-height-wide-road-exception', 'mr33.trigger']);
  });

  it('content-not-extracted rules never pass from scalar evaluation', () => {
    const { results } = evaluateScalarRules(passing);
    for (const r of results) {
      if (RULE_MATRIX[r.ruleId].content === 'content-not-extracted') expect(['unknown', 'not-applicable'], r.ruleId).toContain(r.status);
    }
  });
});
