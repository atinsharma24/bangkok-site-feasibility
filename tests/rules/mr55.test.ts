import { describe, expect, it } from 'vitest';
import { exact, range } from '../../src/contracts/coords';
import {
  bmaRoadHeightCheck,
  bmaRoadSetback,
  mr55OpenSpaceCheck,
  mr55RoadHeightCheck,
  mr55RoadHeightDatumZ,
  mr55RoadSetback,
  mr55Section41Qualifies,
} from '../../src/rules/evaluate';
import { RULE_MATRIX } from '../../src/rules/matrix';
import { SOURCES } from '../../src/rules/sources';

// Synthetic values only. Expected numbers are hand-derived from the inspected
// MR55 text as recorded in the matrix (§33 30/100 or 10/100 of the largest floor;
// §44 2:1 to the opposite ROW boundary; §41 branch table).
const S = { kind: 'building', buildingId: 'b1' } as const;
const G = ['illustrative'] as const;

describe('MR55 §33 open space against the LARGEST FLOOR', () => {
  it('condo: 30/100 of the largest floor, inclusive at equality', () => {
    expect(mr55OpenSpaceCheck(S, 'condo', exact(300), exact(1000), G)).toMatchObject({ status: 'pass', limit: exact(300), margin: 0 });
    expect(mr55OpenSpaceCheck(S, 'condo', exact(299.999), exact(1000), G).status).toBe('fail');
  });
  it('office: 10/100 of the largest floor', () => {
    expect(mr55OpenSpaceCheck(S, 'office', exact(100), exact(1000), G)).toMatchObject({ status: 'pass', limit: exact(100), margin: 0 });
    expect(mr55OpenSpaceCheck(S, 'office', exact(99.99), exact(1000), G).status).toBe('fail');
  });
  it('uses the adverse (largest) floor bound when the floor area is uncertain', () => {
    expect(mr55OpenSpaceCheck(S, 'condo', exact(300), range(990, 1010), G).status).toBe('conditional');
    expect(mr55OpenSpaceCheck(S, 'condo', exact(303), range(990, 1010), G).status).toBe('pass');
  });
});

describe('MR55 §44 road height uses the more restrictive datum', () => {
  it('datum is min(road level, constructed ground 0)', () => {
    expect(mr55RoadHeightDatumZ(exact(-0.5))).toEqual(exact(-0.5));
    expect(mr55RoadHeightDatumZ(exact(3))).toEqual(exact(0));
    expect(mr55RoadHeightDatumZ(range(-1, 2))).toEqual(range(-1, 0));
  });
  it('a road above ground: BMA §49 limit 23, MR55 §44 limit 20 (distance 10, road +3)', () => {
    expect(bmaRoadHeightCheck(S, exact(21), exact(3), exact(10), G)).toMatchObject({ status: 'pass', limit: exact(23) });
    expect(mr55RoadHeightCheck(S, exact(20), exact(3), exact(10), G)).toMatchObject({ ruleId: 'mr55.road-height', status: 'pass', limit: exact(20), margin: 0 });
    expect(mr55RoadHeightCheck(S, exact(21), exact(3), exact(10), G)).toMatchObject({ status: 'fail', margin: -1 });
  });
});

describe('MR55 §41 qualification and branches', () => {
  it('qualifies above two storeys or above 8 m; otherwise indeterminate, never not-triggered', () => {
    expect(mr55Section41Qualifies(3, exact(7))).toBe('triggered');
    expect(mr55Section41Qualifies(2, exact(8.01))).toBe('triggered');
    expect(mr55Section41Qualifies(2, exact(8))).toBe('indeterminate');
    expect(mr55Section41Qualifies(1, exact(3))).toBe('indeterminate');
    expect(mr55Section41Qualifies(2, range(7, 9))).toBe('indeterminate');
  });
  it.each([
    [5.99, 'qualifying-lt10', 'centreline', 6],
    [9.99, 'qualifying-lt10', 'centreline', 6],
    [10, 'qualifying-10-20', 'near-boundary', 1],
    [20, 'qualifying-10-20', 'near-boundary', 2],
    [20.01, 'qualifying-gt20', 'near-boundary', 2],
  ] as const)('qualifying, ROW %s m -> %s, %s %s m', (w, branch, reference, d) => {
    expect(mr55RoadSetback(exact(w), 'triggered')).toEqual({ state: 'determined', requirement: { branch, reference, distanceM: exact(d) } });
  });
  it('ROW < 6 m general branch is 3 m from centreline; non-qualifying on ROW >= 6 m asserts no distance', () => {
    expect(mr55RoadSetback(exact(5.99), 'not-triggered')).toEqual({
      state: 'determined', requirement: { branch: 'narrow-lt6', reference: 'centreline', distanceM: exact(3) },
    });
    expect(mr55RoadSetback(exact(6), 'not-triggered').state).toBe('not-extracted');
  });
  it('indeterminate qualification stays conditional and names MR55 §41', () => {
    const r = mr55RoadSetback(exact(8), 'indeterminate');
    expect(r.state).toBe('conditional');
    if (r.state === 'conditional') expect(r.reason).toMatch(/MR55 §41/);
  });
});

describe('§50 / §41 interval sampling includes interior branches', () => {
  it('[9, 21] qualifying lists all three qualifying branches with the full mid-band distance hull', () => {
    for (const f of [bmaRoadSetback, mr55RoadSetback]) {
      const r = f(range(9, 21), 'triggered');
      expect(r.state).toBe('conditional');
      if (r.state !== 'conditional') continue;
      expect(r.branches.map((b) => b.branch).sort()).toEqual(['qualifying-10-20', 'qualifying-gt20', 'qualifying-lt10']);
      expect(r.branches.find((b) => b.branch === 'qualifying-10-20')?.distanceM).toEqual(range(1, 2));
    }
  });
  it('[15, 25] keeps the mid-band adverse distance at 20 m (2 m), not only 1.5 m', () => {
    const r = bmaRoadSetback(range(15, 25), 'triggered');
    expect(r.state).toBe('conditional');
    if (r.state === 'conditional') expect(r.branches.find((b) => b.branch === 'qualifying-10-20')?.distanceM).toEqual(range(1.5, 2));
  });
  it('[5, 11] with indeterminate qualification lists narrow, lt10, 10-20 and the non-qualifying gap', () => {
    const r = bmaRoadSetback(range(5, 11), 'indeterminate');
    expect(r.state).toBe('conditional');
    if (r.state === 'conditional') {
      expect(r.branches.map((b) => b.branch).sort()).toEqual(['narrow-lt6', 'qualifying-10-20', 'qualifying-lt10']);
      expect(r.reason).toMatch(/none/);
    }
  });
});

describe('MR55 provenance stays professional-secondary and unratified', () => {
  it('records the inspected source without claiming primary verification', () => {
    expect(SOURCES.mr55.kind).toBe('professional-secondary');
    expect(SOURCES.mr55.openedByTeam).toBe(false);
    expect(SOURCES.mr55.notes.join(' ')).toMatch(/pp\. 7, 9, 10/);
    for (const id of ['mr55.road-setback', 'mr55.road-height', 'mr55.open-space-largest-floor'] as const) {
      expect(RULE_MATRIX[id]).toMatchObject({ content: 'inspected-secondary', implementation: 'checker-geometry', ratifiedByCandidate: false });
      expect(RULE_MATRIX[id].notes.join(' ')).toMatch(/not independently verified/);
    }
  });
});
