import { describe, expect, it } from 'vitest';
import { exact, range } from '../../src/contracts/coords';
import { evaluateScalarRules } from '../../src/rules/evaluate';
import { find, measures } from './fixtures';

// Hand derivations (synthetic values):
//   A = 1000, G = 4000, O = 250, T = 110 (m2)
//   FAR limit 10 A = 10000            -> pass, margin 6000
//   OSR limit 3/100 * 4000 = 120      -> pass, margin 130
//   planting limit 1/2 * 250 = 125    -> fail, margin -15
//   BMA land condo 30/100 * 1000 = 300 -> fail, margin -50
//   BMA land office 10/100 * 1000 = 100 -> pass, margin 150

describe('golden area case A=1000 G=4000 O=250 T=110', () => {
  it('condo: FAR and OSR pass, BMA land open space fails at 300, planting fails at 125', () => {
    const { results } = evaluateScalarRules(measures({ use: 'condo' }));
    expect(find(results, 'c5.far')).toMatchObject({ status: 'pass', limit: exact(10000), margin: 6000 });
    expect(find(results, 'c5.osr')).toMatchObject({ status: 'pass', limit: exact(120), margin: 130 });
    expect(find(results, 'c5.planting')).toMatchObject({ status: 'fail', limit: exact(125), margin: -15 });
    expect(find(results, 'bma.open-space-land')).toMatchObject({ status: 'fail', limit: exact(300), margin: -50 });
  });

  it('office: BMA land open space passes at 100; planting still fails', () => {
    const { results } = evaluateScalarRules(measures({ use: 'office' }));
    expect(find(results, 'bma.open-space-land')).toMatchObject({ status: 'pass', limit: exact(100), margin: 150 });
    expect(find(results, 'c5.osr').status).toBe('pass');
    expect(find(results, 'c5.planting').status).toBe('fail');
  });
});

describe('threshold equality is inclusive', () => {
  it('FAR: G = 10 A passes, G just above fails', () => {
    expect(find(evaluateScalarRules(measures({ totalCountedAreaM2: exact(10000) })).results, 'c5.far')).toMatchObject({ status: 'pass', margin: 0 });
    expect(find(evaluateScalarRules(measures({ totalCountedAreaM2: exact(10000.001) })).results, 'c5.far').status).toBe('fail');
  });

  it('OSR: O = 3% of G passes exactly (rational arithmetic), just below fails', () => {
    const at = evaluateScalarRules(measures({ totalCountedAreaM2: exact(4000), openSpacePlanM2: exact(120), plantingM2: exact(60) }));
    expect(find(at.results, 'c5.osr')).toMatchObject({ status: 'pass', margin: 0 });
    const below = evaluateScalarRules(measures({ openSpacePlanM2: exact(119.999), plantingM2: exact(60) }));
    expect(find(below.results, 'c5.osr').status).toBe('fail');
  });

  it('planting: T = O/2 passes', () => {
    const r = evaluateScalarRules(measures({ openSpacePlanM2: exact(250), plantingM2: exact(125) }));
    expect(find(r.results, 'c5.planting')).toMatchObject({ status: 'pass', margin: 0 });
  });

  it('BMA condo land open space: O = 30% A passes', () => {
    const r = evaluateScalarRules(measures({ openSpaceBmaM2: exact(300) }));
    expect(find(r.results, 'bma.open-space-land')).toMatchObject({ status: 'pass', margin: 0 });
  });
});

describe('intervals take the adverse bound per rule', () => {
  // A in [900, 1000]: FAR limit [9000, 10000] (adverse = 9000); condo land open limit [270, 300] (adverse = 300).
  it('FAR uses the smallest site area', () => {
    const base = { siteAreaM2: range(900, 1000) };
    expect(find(evaluateScalarRules(measures({ ...base, totalCountedAreaM2: exact(9000) })).results, 'c5.far').status).toBe('pass');
    expect(find(evaluateScalarRules(measures({ ...base, totalCountedAreaM2: exact(9500) })).results, 'c5.far').status).toBe('conditional');
    expect(find(evaluateScalarRules(measures({ ...base, totalCountedAreaM2: exact(10000.5) })).results, 'c5.far').status).toBe('fail');
  });

  it('BMA land open space uses the largest site area', () => {
    const base = { siteAreaM2: range(900, 1000) };
    expect(find(evaluateScalarRules(measures({ ...base, openSpaceBmaM2: exact(280) })).results, 'bma.open-space-land').status).toBe('conditional');
    expect(find(evaluateScalarRules(measures({ ...base, openSpaceBmaM2: exact(300) })).results, 'bma.open-space-land').status).toBe('pass');
    expect(find(evaluateScalarRules(measures({ ...base, openSpaceBmaM2: exact(269) })).results, 'bma.open-space-land').status).toBe('fail');
  });

  it('measurement error straddling the FAR limit is conditional, not pass', () => {
    const r = evaluateScalarRules(measures({ totalCountedAreaM2: range(9999.5, 10000.5) }));
    const far = find(r.results, 'c5.far');
    expect(far.status).toBe('conditional');
    expect(far.margin).toBe(-0.5);
  });
});
