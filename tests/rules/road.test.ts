import { describe, expect, it } from 'vitest';
import { exact, range } from '../../src/contracts/coords';
import {
  bma50Qualifies,
  bmaClearRingWidthM,
  bmaRoadHeightCheck,
  bmaRoadSetback,
  privateSideClearance,
} from '../../src/rules/evaluate';

const S = { kind: 'site' } as const;

describe('BMA §49 road height plane (synthetic)', () => {
  // Far ROW line y = -8, point at y = 2 -> perpendicular distance 10 m -> limit = datum + 20.
  it('datum 0: top 21 fails, top 20 passes (equality inclusive)', () => {
    expect(bmaRoadHeightCheck(S, exact(21), exact(0), exact(10), ['illustrative'])).toMatchObject({ status: 'fail', limit: exact(20), margin: -1 });
    expect(bmaRoadHeightCheck(S, exact(20), exact(0), exact(10), ['illustrative'])).toMatchObject({ status: 'pass', margin: 0 });
  });
  it('road datum -0.5: even a 20 m top fails (limit 19.5)', () => {
    const r = bmaRoadHeightCheck(S, exact(20), exact(-0.5), exact(10), ['illustrative']);
    expect(r).toMatchObject({ status: 'fail', limit: exact(19.5), margin: -0.5 });
  });
  it('uncertain road datum straddling the top is conditional', () => {
    expect(bmaRoadHeightCheck(S, exact(20), range(-0.5, 0.5), exact(10), ['illustrative']).status).toBe('conditional');
  });
});

describe('BMA §50 setback branches at width edges', () => {
  const q = (w: number) => bmaRoadSetback(exact(w), 'triggered');
  it.each([
    [6, 'qualifying-lt10', 'centreline', 6],
    [9.99, 'qualifying-lt10', 'centreline', 6],
    [10, 'qualifying-10-20', 'near-boundary', 1],
    [18, 'qualifying-10-20', 'near-boundary', 1.8],
    [20, 'qualifying-10-20', 'near-boundary', 2],
    [20.01, 'qualifying-gt20', 'near-boundary', 2],
    [34, 'qualifying-gt20', 'near-boundary', 2],
  ] as const)('qualifying, ROW %s m -> %s, %s %s m', (w, branch, reference, d) => {
    expect(q(w)).toEqual({ state: 'determined', requirement: { branch, reference, distanceM: exact(d) } });
  });

  it('non-qualifying: ROW < 6 m -> 3 m from centreline; ROW = 6 m -> not extracted', () => {
    expect(bmaRoadSetback(exact(5.99), 'not-triggered')).toEqual({
      state: 'determined',
      requirement: { branch: 'narrow-lt6', reference: 'centreline', distanceM: exact(3) },
    });
    expect(bmaRoadSetback(exact(6), 'not-triggered').state).toBe('not-extracted');
  });

  it('width interval spanning branches is conditional (non-monotone rule)', () => {
    const r = bmaRoadSetback(range(9, 11), 'triggered');
    expect(r.state).toBe('conditional');
    if (r.state === 'conditional') expect(r.branches.map((b) => b.branch).sort()).toEqual(['qualifying-10-20', 'qualifying-lt10']);
  });

  it('width interval within the 10-20 band gives distance interval with adverse max', () => {
    expect(bmaRoadSetback(range(12, 18), 'triggered')).toEqual({
      state: 'determined',
      requirement: { branch: 'qualifying-10-20', reference: 'near-boundary', distanceM: range(1.2, 1.8) },
    });
  });

  it('indeterminate qualification is conditional at a single width', () => {
    expect(bmaRoadSetback(exact(5), 'indeterminate').state).toBe('conditional');
  });
});

describe('BMA §50 qualification, §55 ring, private sides', () => {
  it('qualifies when > 2 storeys or > 8 m; exactly 8 m with 2 storeys is indeterminate', () => {
    expect(bma50Qualifies(3, exact(7))).toBe('triggered');
    expect(bma50Qualifies(2, exact(8.01))).toBe('triggered');
    expect(bma50Qualifies(2, exact(8))).toBe('indeterminate');
    expect(bma50Qualifies(2, exact(7.9))).toBe('not-triggered');
  });
  it('§55 ring: 1 m through 15 m, 2 m above; straddle takes adverse 2 m', () => {
    expect(bmaClearRingWidthM(exact(15))).toBe(1);
    expect(bmaClearRingWidthM(exact(15.01))).toBe(2);
    expect(bmaClearRingWidthM(range(14, 16))).toBe(2);
  });
  it('private sides: 3 m when > 9 m or >= 3 storeys; otherwise not extracted', () => {
    expect(privateSideClearance(exact(9), 2)).toEqual({ state: 'not-extracted' });
    expect(privateSideClearance(exact(9.01), 2)).toEqual({ state: 'applies', clearanceM: 3 });
    expect(privateSideClearance(exact(6), 3)).toEqual({ state: 'applies', clearanceM: 3 });
    expect(privateSideClearance(range(8, 10), 2)).toEqual({ state: 'indeterminate', clearanceM: 3 });
  });
});
