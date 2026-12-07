import { describe, expect, it } from 'vitest';
import { exact, range } from '../../src/contracts/coords';
import { known, unknown } from '../../src/contracts/evidence';
import { classifyBuilding, evaluateScalarRules } from '../../src/rules/evaluate';
import { building, find, measures } from './fixtures';

describe('MR33 §1 triggers (>= thresholds)', () => {
  it('roof deck 22.999 does not trigger, 23.000 triggers high-rise', () => {
    expect(classifyBuilding(building({ roofDeckHeightM: exact(22.999) })).mr33HighRise).toBe('not-triggered');
    expect(classifyBuilding(building({ roofDeckHeightM: exact(23) })).mr33HighRise).toBe('triggered');
  });
  it('counted area 9,999.9 does not trigger, 10,000 triggers extra-large', () => {
    expect(classifyBuilding(building({ countedAreaM2: exact(9999.9) })).mr33ExtraLarge).toBe('not-triggered');
    const c = classifyBuilding(building({ countedAreaM2: exact(10000) }));
    expect(c.mr33ExtraLarge).toBe('triggered');
    expect(c.mr33).toBe('triggered');
  });
  it('route branch: exactly 30,000 m2 stays 10 m; above -> 18 m; straddle -> [10, 18]', () => {
    expect(classifyBuilding(building({ countedAreaM2: exact(30000) })).mr33RequiredRowM).toEqual(exact(10));
    expect(classifyBuilding(building({ countedAreaM2: exact(30000.1) })).mr33RequiredRowM).toEqual(exact(18));
    expect(classifyBuilding(building({ countedAreaM2: range(29000, 31000) })).mr33RequiredRowM).toEqual(range(10, 18));
  });
  it('roof-deck interval across 23 m is indeterminate', () => {
    expect(classifyBuilding(building({ roofDeckHeightM: range(22.9, 23.1) })).mr33).toBe('indeterminate');
  });
});

describe('BMA large-building class', () => {
  it.each([
    [2000, 10, 'not-triggered'],
    [2000.1, 10, 'triggered'],
    [1500, 15, 'triggered'],
    [1500, 14.99, 'not-triggered'],
    [1000, 20, 'not-triggered'],
  ] as const)('area %s m2, roof deck %s m -> %s', (a, h, expected) => {
    expect(classifyBuilding(building({ countedAreaM2: exact(a), roofDeckHeightM: exact(h) })).bmaLarge).toBe(expected);
  });
});

describe('MR33 evaluation (separate applicability from C-5)', () => {
  it('not triggered: all MR33 rules not-applicable', () => {
    const { results } = evaluateScalarRules(measures());
    for (const id of ['mr33.frontage-and-route', 'mr33.site-access-strip', 'mr33.traffic-loop', 'mr33.clearance-6m', 'mr33.open-space', 'mr69.emergency-systems'] as const) {
      expect(find(results, id, 'b1').status).toBe('not-applicable');
    }
    expect(find(results, 'mr33.far').status).toBe('not-applicable');
  });

  const tall = { buildings: [building({ roofDeckHeightM: exact(24), highestPointM: exact(25), storeys: 7 })] };

  it('triggered with frontage 30 m, public ROW 15 m, route 15 m: frontage-and-route passes; geometry awaits checker', () => {
    const { results } = evaluateScalarRules(measures(tall));
    expect(find(results, 'mr33.frontage-and-route', 'b1').status).toBe('pass');
    expect(find(results, 'mr33.traffic-loop', 'b1')).toMatchObject({ status: 'unknown', producedBy: 'placeholder' });
    expect(find(results, 'mr33.open-space', 'b1').status).toBe('unknown');
    expect(find(results, 'mr33.far').status).toBe('pass');
  });

  it('triggered on 9 m ROW fails; unknown route is unknown, not pass', () => {
    const narrow = measures({ ...tall, frontageRoad: { ...measures().frontageRoad, rowWidthM: known(exact(9), 'illustrative') } });
    expect(find(evaluateScalarRules(narrow).results, 'mr33.frontage-and-route', 'b1').status).toBe('fail');
    const noRoute = measures({ ...tall, frontageRoad: { ...measures().frontageRoad, connectingRoute: unknown('not verified') } });
    expect(find(evaluateScalarRules(noRoute).results, 'mr33.frontage-and-route', 'b1').status).toBe('unknown');
  });

  it('frontage exactly 12 m passes; 11.99 m fails', () => {
    const at = measures({ ...tall, frontageLengthM: known(exact(12), 'illustrative') });
    expect(find(evaluateScalarRules(at).results, 'mr33.frontage-and-route', 'b1').status).toBe('pass');
    const below = measures({ ...tall, frontageLengthM: known(exact(11.99), 'illustrative') });
    expect(find(evaluateScalarRules(below).results, 'mr33.frontage-and-route', 'b1').status).toBe('fail');
  });

  it('indeterminate trigger turns a would-be fail into conditional', () => {
    const m = measures({
      buildings: [building({ roofDeckHeightM: range(22.9, 23.1) })],
      frontageRoad: { ...measures().frontageRoad, rowWidthM: known(exact(9), 'illustrative') },
    });
    expect(find(evaluateScalarRules(m).results, 'mr33.frontage-and-route', 'b1').status).toBe('conditional');
  });
});

describe('C-5 §22(10) office operating area (strictly > 10,000 m2, not GFA)', () => {
  const office = (op: number, extra: Parameters<typeof measures>[0] = {}) =>
    find(evaluateScalarRules(measures({ use: 'office', officeOperatingAreaM2: known(exact(op), 'illustrative'), ...extra })).results, 'c5.office-large-operating-area-access');

  it('exactly 10,000 m2 operating area is not-applicable', () => {
    expect(office(10000).status).toBe('not-applicable');
  });
  it('above 10,000 on public 15 m ROW passes', () => {
    expect(office(10000.1).status).toBe('pass');
  });
  it('above 10,000 on 9 m ROW: station unknown -> unknown; outside -> fail; within -> pass', () => {
    const road = { ...measures().frontageRoad, rowWidthM: known(exact(9), 'illustrative' as const) };
    const ov = measures().overlays;
    expect(office(12000, { frontageRoad: road }).status).toBe('unknown');
    expect(office(12000, { frontageRoad: road, overlays: { ...ov, massTransitStation500m: known('outside', 'illustrative') } }).status).toBe('fail');
    expect(office(12000, { frontageRoad: road, overlays: { ...ov, massTransitStation500m: known('within', 'illustrative') } }).status).toBe('pass');
  });
  it('unknown operating area is unknown; condo is not-applicable', () => {
    expect(find(evaluateScalarRules(measures({ use: 'office' })).results, 'c5.office-large-operating-area-access').status).toBe('unknown');
    expect(find(evaluateScalarRules(measures({ use: 'condo' })).results, 'c5.office-large-operating-area-access').status).toBe('not-applicable');
  });
});
