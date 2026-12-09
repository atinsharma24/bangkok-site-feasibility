import { describe, expect, it } from 'vitest';
import { checkConcept } from '../../src/checker';
import {
  CONTRACT_VERSION, exact, known, range, unknown, type CheckReport, type Concept, type NormalizedSite, type RuleId, type XYSegment,
} from '../../src/contracts';
import { box, documentedFixture, geoRing, missing, normalized, segment } from '../geometry/fixtures';
import {
  concaveCrossingSite, exclusion, expected, illustrative, line, makeConcept, makeSite, nestedBuilding, rectangle,
  singleStorey, swallowedHoleSite,
} from './fixtures';

function result(report: CheckReport, id: RuleId, buildingId?: string) {
  const match = report.results.find((r) => r.ruleId === id &&
    (buildingId === undefined || (r.subject.kind === 'building' && r.subject.buildingId === buildingId)));
  if (!match) throw new Error(`Missing ${id} for ${buildingId ?? 'site'}`);
  return match;
}

function expectInvalid(site: NormalizedSite, concept: Concept, id: RuleId, reason: RegExp) {
  const report = checkConcept(site, concept);
  expect(report.overall).toMatchObject({ status: 'fail', modeledChecksPass: false, failing: [id] });
  expect(report.results.find((r) => r.ruleId === id && r.status === 'fail')?.reasons.join(' ')).toMatch(reason);
  return report;
}

function relocateFront(site: NormalizedSite, front: number): Concept {
  const c = makeConcept(site);
  return { ...c, buildings: [nestedBuilding(front)], ground: { ...c.ground, hardscape: [] } };
}

function lowBuilding(site: NormalizedSite, front: number, height: number): Concept {
  const c = makeConcept(site);
  return {
    ...c,
    buildings: [singleStorey(rectangle(15, front, 35, front + 20), height)],
    ground: { ...c.ground, hardscape: [] },
    producerSummary: { ...c.producerSummary, countedAreaM2: 400 },
  };
}

describe('checker report and independent areas', () => {
  it('passes each modeled check on the nonempty stepped fixture and keeps the overall outcome conditional', () => {
    const site = makeSite();
    const c = makeConcept(site);
    const r = checkConcept(site, c);
    expect(r).toMatchObject({ contractVersion: CONTRACT_VERSION, revision: 7, inputHash: site.inputHash, conceptId: c.id });
    expect(r.overall).toMatchObject({ status: 'conditional', modeledChecksPass: true, failing: [] });
    expect(r.overall.open).toEqual(expect.arrayContaining(['site.area-reconciliation']));
    // MR55 §§41/44/33 are now evaluated by the checker. Hand derivations:
    //  §41: 3 storeys qualify; ROW 12 -> 12/10 = 1.2 m from near boundary y=0; front at y=6.
    //  §44: min(road -1, ground 0) = -1; parapet front y=9, far y=-12 -> -1 + 2 × 21 = 41.
    //  §33: largest floor 20 × 20 = 400; condo 30/100 -> 120; open 2575.
    expect(r.overall.open).not.toContain('mr55.road-height');
    expect(r.overall.open).not.toContain('mr55.road-setback');
    expect(r.overall.open).not.toContain('mr55.open-space-largest-floor');
    expect(result(r, 'mr55.road-setback')).toMatchObject({ status: 'pass', actual: exact(6), producedBy: 'independent-checker' });
    expect(result(r, 'mr55.road-setback').limit?.max).toBeCloseTo(1.2, 12);
    expect(result(r, 'mr55.road-height')).toMatchObject({ status: 'pass', actual: exact(13), limit: exact(41), margin: 28 });
    const mr55Open = result(r, 'mr55.open-space-largest-floor');
    expect(mr55Open).toMatchObject({ status: 'pass', actual: exact(expected.open), limit: exact(120), producedBy: 'independent-checker' });
    expect(r.classifications).toMatchObject([{ buildingId: 'A', mr33: 'not-triggered', bmaLarge: 'not-triggered' }]);

    expect(result(r, 'c5.far')).toMatchObject({ status: 'pass', actual: exact(expected.counted), limit: exact(expected.farLimit) });
    const osr = result(r, 'c5.osr');
    expect(osr).toMatchObject({ status: 'pass', actual: exact(expected.open) });
    expect(osr.limit?.min).toBeCloseTo(expected.osrLimit, 12);
    expect(osr.limit?.max).toBeCloseTo(expected.osrLimit, 12);
    expect(result(r, 'c5.planting')).toMatchObject({ status: 'pass', actual: exact(expected.planting), limit: exact(expected.plantingLimit) });
    expect(result(r, 'bma.open-space-land')).toMatchObject({ status: 'pass', actual: exact(expected.open), limit: exact(expected.bmaOpenLimit) });
    expect(result(r, 'bma.road-height')).toMatchObject({
      status: 'pass', actual: exact(13), limit: exact(expected.roadHeightLimit), margin: expected.roadHeightMargin,
      producedBy: 'independent-checker',
    });
    expect(result(r, 'bma.road-setback')).toMatchObject({ status: 'pass', actual: exact(expected.roadSetback) });
    expect(result(r, 'bma.clear-ring')).toMatchObject({ status: 'pass', actual: exact(expected.clearRing), limit: exact(1) });
    const sides = result(r, 'bma.private-side-openings');
    expect(sides).toMatchObject({ status: 'pass', limit: exact(3) });
    expect(sides.actual?.min).toBeCloseTo(expected.privateClearance, 12);
    expect(sides.actual?.max).toBeCloseTo(expected.privateClearance, 12);
    expect(result(r, 'bma.roadside-access').status).toBe('pass');
    expect(r.results.every((check) => check.producedBy !== 'placeholder')).toBe(true);
  });

  it('rejects fabricated summaries and still reports the independently measured quantities', () => {
    const site = makeSite();
    const concept = makeConcept(site);
    const r = expectInvalid(site, {
      ...concept, producerSummary: { countedAreaM2: 600, roofedProjectionM2: 850, plantingM2: 2000 },
    }, 'site.area-reconciliation', /counted floor area.*roofed projection.*planting area/);
    expect(result(r, 'c5.far').actual).toEqual(exact(852));
    expect(result(r, 'c5.osr').actual).toEqual(exact(2575));
    expect(result(r, 'c5.planting').actual).toEqual(exact(1420));
  });

  it('reconciles the deed interval with its own trace and applies the adverse bound to each denominator', () => {
    const fixture = makeSite();
    const site = {
      ...fixture,
      input: { ...fixture.input, deedAreaM2: illustrative(range(2800, 3100)) },
      siteAreaM2: range(2800, 3100),
    };
    const report = checkConcept(site, makeConcept(site));
    expect(result(report, 'c5.far')).toMatchObject({ status: 'pass', limit: range(28_000, 31_000), margin: 27_148 });
    expect(result(report, 'bma.open-space-land')).toMatchObject({ limit: range(840, 930), margin: 1645 });
    expectInvalid({ ...site, siteAreaM2: exact(2975) }, makeConcept(site), 'site.area-reconciliation', /independently measured parcel/);
  });

  it('fails planting using the measured uncovered-land denominator', () => {
    const site = makeSite();
    const c = makeConcept(site);
    // Only the west strip remains: 14 × 50 = 700, below half of 2575 = 1287.5.
    const r = checkConcept(site, {
      ...c, ground: { ...c.ground, planting: [c.ground.planting[0]!] },
      producerSummary: { ...c.producerSummary, plantingM2: 700 },
    });
    expect(r.overall.failing).toEqual(['c5.planting']);
    expect(result(r, 'c5.planting')).toMatchObject({ status: 'fail', actual: exact(700), limit: exact(1287.5), margin: -587.5 });
  });

  it('keeps open-land rules unknown for a non-nested overlapping roof union', () => {
    const site = makeSite(rectangle(0, 0, 60, 50), 3000);
    const c = makeConcept(site);
    const base = nestedBuilding();
    const shifted = rectangle(25, 6, 45, 26);
    const building = {
      ...base,
      floors: base.floors.map((f, i) => i === 1 ? { ...f, outline: [shifted] } : f),
      masses: base.masses.map((m, i) => i === 1 ? { ...m, footprint: [shifted] } : m),
    };
    // Ground and shifted band cover [15,45] × [6,26] together (600 m²).
    // Upper and parapet lie within that union. GFA is 400 + 400 + 196.
    const report = checkConcept(site, {
      ...c,
      buildings: [building],
      ground: { ...c.ground, planting: [rectangle(0, 0, 14, 50), rectangle(46, 0, 60, 50)] },
      producerSummary: { countedAreaM2: 996, roofedProjectionM2: 600, plantingM2: 1400 },
    });
    expect(result(report, 'c5.far').actual).toEqual(exact(996));
    for (const rule of ['c5.osr', 'bma.open-space-land', 'c5.planting'] as const) {
      expect(result(report, rule)).toMatchObject({ status: 'unknown', actual: null });
    }
    expect(report.overall).toMatchObject({ status: 'conditional', modeledChecksPass: false, failing: [] });
  });
});

describe('malformed and inconsistent proposals', () => {
  it.each([
    ['swallowed exclusion', swallowedHoleSite],
    ['concave edge crossing', concaveCrossingSite],
  ] as const)('fails a %s even though the subject vertices lie on parcel land', (_name, fixture) => {
    const site = fixture();
    expectInvalid(site, makeConcept(site), 'bma.clear-ring', /leaves the parcel or covers land inside an exclusion hole/);
  });

  it('fails stale identity and a declared use mismatch', () => {
    const site = makeSite();
    const c = makeConcept(site);
    expectInvalid(site, { ...c, inputHash: 'stale' }, 'site.area-reconciliation', /identity/);
    expectInvalid(site, { ...c, revision: 8 }, 'site.area-reconciliation', /identity/);
    expectInvalid(site, { ...c, use: 'office' }, 'c5.use-permitted', /use does not match/);
  });

  it('rejects duplicate levels, duplicate elevations and an uncounted floor', () => {
    const site = makeSite();
    const c = makeConcept(site);
    const b = c.buildings[0]!;
    const extra = { ...b.floors[1]!, id: 'distinct-copy' };
    expectInvalid(site, { ...c, buildings: [{ ...b, floors: [...b.floors, extra] }] }, 'c5.far', /duplicate-level/);
    expectInvalid(site, { ...c, buildings: [{ ...b, floors: [...b.floors, { ...extra, level: 3 }] }] }, 'c5.far', /Duplicate finished floor elevation/);
    expectInvalid(site, {
      ...c, buildings: [{ ...b, floors: b.floors.map((f, i) => i === 1 ? { ...f, counted: false } : f) }],
    }, 'c5.far', /Uncounted floor/);
  });

  it('rejects inconsistent height, floor dimensions and unrepresented finished elevations', () => {
    const site = makeSite();
    const c = makeConcept(site);
    const b = c.buildings[0]!;
    expectInvalid(site, { ...c, buildings: [{ ...b, highestZ: 12 }] }, 'c5.far', /highest mass top/);
    expectInvalid(site, { ...c, buildings: [{ ...b, roofDeckZ: 11.5 }] }, 'c5.far', /highest occupied band/);
    expectInvalid(site, { ...c, buildings: [{ ...b, storeys: 2 }] }, 'c5.far', /storey count/);
    expectInvalid(site, {
      ...c, buildings: [{ ...b, floors: b.floors.map((f, i) => i === 1 ? { ...f, floorZ: 5 } : f) }],
    }, 'c5.far', /no corresponding occupied slab boundary/);
    expectInvalid(site, {
      ...c, buildings: [{ ...b, floors: b.floors.map((f, i) => i === 1 ? { ...f, outline: [rectangle(19, 9, 29, 22)] } : f) }],
    }, 'c5.far', /omits part of its corresponding occupied footprint/);
  });

  it('rejects both within-building and between-building positive-volume overlaps', () => {
    const site = makeSite();
    const c = makeConcept(site);
    const b = c.buildings[0]!;
    expectInvalid(site, {
      ...c,
      buildings: [{ ...b, masses: [...b.masses, {
        id: 'overlapping-roof', kind: 'roof-structure', footprint: [rectangle(20, 10, 25, 15)], baseZ: 12.5, topZ: 13,
      }] }],
    }, 'c5.far', /same building.*overlap/);
    expectInvalid(site, {
      ...c, buildings: [b, singleStorey(rectangle(30, 10, 40, 20), 5, 'B')],
    }, 'mr55.building-separation', /different buildings.*overlap/);
  });

  it('rejects an invalid ring and overlapping ground treatments', () => {
    const site = makeSite();
    const c = makeConcept(site);
    const bowTie = [{ x: 0, y: 0 }, { x: 60, y: 50 }, { x: 60, y: 0 }, { x: 0, y: 50 }];
    expectInvalid({ ...site, parcel: { outer: bowTie, holes: [] } }, c, 'site.area-reconciliation', /self-intersection/);
    expectInvalid(site, {
      ...c, ground: { ...c.ground, hardscape: [rectangle(8, 2, 12, 10)] },
    }, 'c5.planting', /overlaps hardscape/);
    expectInvalid(site, {
      ...c, ground: { ...c.ground, planting: [rectangle(18, 10, 20, 12)] },
    }, 'c5.planting', /overlaps the roofed projection/);
    expectInvalid(site, {
      ...c, ground: { ...c.ground, access: [{ ruleId: 'bma.roadside-access', region: [rectangle(18, 10, 20, 12)] }] },
    }, 'bma.roadside-access', /overlaps the roofed projection/);
  });
});

describe('signed ROW height, finite extent and setbacks', () => {
  it('fails from the negative road datum with a hand-derived controlling mass', () => {
    // The parapet at (18,9) and z=13 is 21 m from far ROW y=-12.
    // A road datum of -36 makes its limit 6 m and its margin -7 m.
    const site = makeSite(undefined, undefined, exact(12), -12, -5, exact(-36));
    const r = checkConcept(site, makeConcept(site));
    expect(result(r, 'bma.road-height')).toMatchObject({ status: 'fail', actual: exact(13), limit: exact(6), margin: -7 });
    // MR55 §44 uses min(road -36, ground 0) = -36, so it fails independently with the same plane.
    expect(result(r, 'mr55.road-height')).toMatchObject({ status: 'fail', actual: exact(13), limit: exact(6), margin: -7 });
    expect(r.overall.failing).toEqual(['bma.road-height', 'mr55.road-height']);
  });

  it('applies the more restrictive MR55 §44 datum when the road is above constructed ground', () => {
    // Road datum +3: BMA §49 limit at the parapet = 3 + 2 × 21 = 45 (margin 32).
    // MR55 §44 uses min(+3, ground 0) = 0: limit 42, margin 29.
    const site = makeSite(undefined, undefined, exact(12), -12, -5, exact(3));
    const r = checkConcept(site, makeConcept(site));
    expect(result(r, 'bma.road-height')).toMatchObject({ status: 'pass', limit: exact(45), margin: 32 });
    expect(result(r, 'mr55.road-height')).toMatchObject({ status: 'pass', limit: exact(42), margin: 29 });
    // A 43 m single-storey block with its front at y=9 (21 m from far y=-12), road datum +15.5:
    // BMA 15.5 + 2 × 21 = 57.5 passes; MR55 min(15.5, 0) + 42 = 42 fails by 1 m.
    const high = makeSite(undefined, undefined, exact(12), -12, -5, exact(15.5));
    const t = checkConcept(high, lowBuilding(high, 9, 43));
    expect(result(t, 'bma.road-height')).toMatchObject({ status: 'pass', limit: exact(57.5), margin: 14.5 });
    expect(result(t, 'mr55.road-height')).toMatchObject({ status: 'fail', actual: exact(43), limit: exact(42), margin: -1 });
    expect(result(t, 'mr55.road-height').reasons.join(' ')).toMatch(/rooftop-structure exception not claimed/);
  });

  it('keeps a straddling road datum conditional and accepts exact equality', () => {
    const datumStraddle = makeSite(undefined, undefined, exact(12), -12, -5, range(-30, -28));
    const equality = makeSite(undefined, undefined, exact(12), -12, -5, exact(-29));
    expect(result(checkConcept(datumStraddle, makeConcept(datumStraddle)), 'bma.road-height').status).toBe('conditional');
    expect(result(checkConcept(equality, makeConcept(equality)), 'bma.road-height')).toMatchObject({
      status: 'pass', margin: 0, actual: exact(13), limit: exact(13),
    });
  });

  it('encloses a road height limit one small datum increment below a rounded equality', () => {
    // The front is 18 m from the far line. In binary64, 36 - 2^-50 rounds
    // to 36. The exact limit is smaller, so that rounded value cannot prove pass.
    const site = makeSite(undefined, undefined, exact(12), -12, -5, exact(-(2 ** -50)));
    const height = result(checkConcept(site, lowBuilding(site, 6, 36)), 'bma.road-height');
    expect(height).toMatchObject({ status: 'conditional', actual: exact(36) });
    expect(height.limit?.min).toBeLessThan(36);
    expect(height.limit?.max).toBe(36);
  });

  it('does not extrapolate the far or near line when the foot falls outside authenticated extent', () => {
    const base = makeSite();
    const farShort = { ...base, road: { ...base.road, farBoundary: illustrative(line(-12, 16, 34)) } };
    expect(result(checkConcept(farShort, makeConcept(farShort)), 'bma.road-height')).toMatchObject({
      status: 'conditional', reasons: [expect.stringMatching(/outside.*far ROW alignment extent/)],
    });
    const nearShort = { ...base, road: { ...base.road, nearBoundary: illustrative(line(0, 16, 34)) } };
    expect(result(checkConcept(nearShort, makeConcept(nearShort)), 'bma.road-setback')).toMatchObject({
      status: 'conditional', reasons: [expect.stringMatching(/outside.*near-boundary extent/)],
    });
    const endpoint = { ...base, road: { ...base.road, farBoundary: illustrative(line(-12, 15, 35)) } };
    expect(result(checkConcept(endpoint, makeConcept(endpoint)), 'bma.road-height').status).toBe('pass');
  });

  it('does not turn a misplaced far line or unauthenticated public status into positive distance', () => {
    const base = makeSite();
    const wrongSide = { ...base, road: { ...base.road, farBoundary: illustrative(line(60)) } };
    expect(result(checkConcept(wrongSide, makeConcept(wrongSide)), 'bma.road-height')).toMatchObject({
      status: 'unknown', reasons: [expect.stringMatching(/inconsistent signed ordering/)],
    });
    const unknownPublic = {
      ...base, input: { ...base.input, frontageRoad: { ...base.input.frontageRoad, publicStatus: unknown('unverified public status') } },
    };
    expect(result(checkConcept(unknownPublic, makeConcept(unknownPublic)), 'bma.road-height').status).toBe('unknown');
  });

  it('uses a known far boundary and centreline independently of a missing near-boundary alignment', () => {
    const base = makeSite(undefined, undefined, exact(9), -9, -4);
    const nearBoundary = unknown('Near boundary extent is missing.');
    const site = {
      ...base,
      input: { ...base.input, frontageRoad: { ...base.input.frontageRoad, nearBoundary } },
      road: { ...base.road, nearBoundary, farBoundary: illustrative(line(-9, 70, -10)) },
    };
    const report = checkConcept(site, makeConcept(site));
    expect(result(report, 'bma.road-height')).toMatchObject({ status: 'pass', limit: exact(35), margin: 22 });
    expect(result(report, 'bma.road-setback')).toMatchObject({ status: 'pass', actual: exact(10), limit: exact(6) });
    expect(result(report, 'bma.roadside-access').status).toBe('unknown');
    expect(result(report, 'bma.private-side-openings').status).toBe('unknown');
  });

  it('rejects a degenerate supplied legal alignment', () => {
    const base = makeSite();
    const site = { ...base, road: { ...base.road, farBoundary: illustrative(line(-12, 10, 10)) } };
    expectInvalid(site, makeConcept(site), 'site.additional-frontage', /coincident endpoints/);
  });

  it('keeps a second public frontage and the associated road geometry outside the modeled scope', () => {
    const base = makeSite();
    const site = { ...base, input: { ...base.input, additionalRoadFrontage: illustrative('present') } };
    const report = checkConcept(site, makeConcept(site));
    expect(report.overall).toMatchObject({ status: 'conditional', modeledChecksPass: false, failing: [] });
    expect(result(report, 'bma.corner-chamfer').status).toBe('unknown');
    expect(result(report, 'bma.road-height').status).toBe('unknown');
    expect(result(report, 'bma.road-setback').status).toBe('unknown');
  });

  it.each([
    { width: 9.999, front: 1, status: 'fail', limit: 6, reference: 'centreline' },
    { width: 10, front: 1, status: 'pass', limit: 1, reference: 'near-boundary' },
    { width: 19.99, front: 1.9995, status: 'pass', limit: 1.999, reference: 'near-boundary' },
    { width: 20, front: 1.9995, status: 'fail', limit: 2, reference: 'near-boundary' },
    { width: 20, front: 2, status: 'pass', limit: 2, reference: 'near-boundary' },
    { width: 20.001, front: 2, status: 'pass', limit: 2, reference: 'near-boundary' },
  ])('uses the correct qualifying branch at ROW $width and setback $front', ({ width, front, status, limit, reference }) => {
    const site = makeSite(undefined, undefined, exact(width), -width, -4);
    const check = result(checkConcept(site, relocateFront(site, front)), 'bma.road-setback');
    expect(check.status).toBe(status);
    expect(check.limit?.min).toBeCloseTo(limit, 12);
    expect(check.limit?.max).toBeCloseTo(limit, 12);
    expect(check.reasons.join(' ')).toContain(reference);
    // For the narrow road the actual centreline is y=-4, not -W/2.
    expect(check.actual?.min).toBeCloseTo(width < 10 ? front + 4 : front, 12);
  });

  it('handles the 6 m narrow threshold and the unresolved exact 8 m qualification', () => {
    const narrow = makeSite(undefined, undefined, exact(5.999), -5.999, -2);
    const six = makeSite(undefined, undefined, exact(6), -6, -2);
    expect(result(checkConcept(narrow, lowBuilding(narrow, 1, 7)), 'bma.road-setback')).toMatchObject({
      status: 'pass', actual: exact(3), limit: exact(3), margin: 0,
    });
    expect(result(checkConcept(six, lowBuilding(six, 1, 7)), 'bma.road-setback').status).toBe('unknown');
    expect(result(checkConcept(narrow, lowBuilding(narrow, 1, 8)), 'bma.road-setback').status).toBe('conditional');
  });

  it('keeps the full width interval conditional across all qualifying branches', () => {
    const site = makeSite(undefined, undefined, range(9, 21), -12, -4);
    const r = result(checkConcept(site, makeConcept(site)), 'bma.road-setback');
    expect(r.status).toBe('conditional');
    const reasons = r.reasons.join(' ');
    expect(reasons).toMatch(/qualifying-lt10/);
    expect(reasons).toMatch(/qualifying-gt20/);
    expect(reasons).toMatch(/10–20 m/);
  });

  it('uses the inclusive 15 m clear-ring breakpoint and conditional height interpretation where it matters', () => {
    const site = makeSite();
    const below = lowBuilding(site, 1.5, 15);
    const above = lowBuilding(site, 1.5, 15.001);
    expect(result(checkConcept(site, below), 'bma.clear-ring')).toMatchObject({ status: 'pass', actual: exact(1.5), limit: exact(1) });
    expect(result(checkConcept(site, above), 'bma.clear-ring')).toMatchObject({ status: 'fail', actual: exact(1.5), limit: exact(2) });
    const b = below.buildings[0]!;
    const parapet = { ...below, buildings: [{ ...b, highestZ: 16, masses: [...b.masses, {
      id: 'parapet', kind: 'parapet' as const, footprint: b.masses[0]!.footprint, baseZ: 15, topZ: 16,
    }] }] };
    expect(result(checkConcept(site, parapet), 'bma.clear-ring')).toMatchObject({ status: 'conditional', limit: range(1, 2) });
  });

  it('tests the strict 9 m private-side trigger and the inclusive 3 m setback against a private edge', () => {
    const site = makeSite();
    const original = lowBuilding(site, 6, 9);
    const build = (side: number, height: number): Concept => ({
      ...original, buildings: [singleStorey(rectangle(side, 6, side + 20, 26), height)],
      ground: { hardscape: [], planting: [rectangle(26, 0, 60, 32), rectangle(0, 28, 24, 50)], access: [] },
      // 34 × 32 + 24 × 22 = 1616.
      producerSummary: { ...original.producerSummary, plantingM2: 1616 },
    });
    expect(result(checkConcept(site, build(2.5, 9)), 'bma.private-side-openings').status).toBe('unknown');
    expect(result(checkConcept(site, build(2.5, 9.001)), 'bma.private-side-openings')).toMatchObject({
      status: 'fail', actual: exact(2.5), limit: exact(3), margin: -0.5,
    });
    expect(result(checkConcept(site, build(3, 9.001)), 'bma.private-side-openings')).toMatchObject({
      status: 'pass', actual: exact(3), limit: exact(3), margin: 0,
    });
  });
});

describe('MR55 §33 largest-floor open space and §41 qualification (independent checker)', () => {
  // Parcel 26 × top; single-storey 25 × 40 = 1000 m² block at (0.5, 5)–(25.5, 45).
  // Largest floor = 1000. Open = 26·top − 1000. Condo 30/100 -> 300; office 10/100 -> 100.
  function openCase(top: number, use: 'condo' | 'office') {
    const base = makeSite(rectangle(0, 0, 26, top), 26 * top);
    const site: NormalizedSite = use === 'office'
      ? { ...base, input: { ...base.input, use: 'office', officeOperatingAreaM2: illustrative(exact(1000)) } }
      : base;
    const b = singleStorey(rectangle(0.5, 5, 25.5, 45), 7);
    const concept: Concept = {
      ...makeConcept(site), use,
      buildings: [{ ...b, floors: b.floors.map((f) => ({ ...f, use })) }],
      ground: { hardscape: [], planting: [], access: [] },
      producerSummary: { countedAreaM2: 1000, roofedProjectionM2: 1000, plantingM2: 0 },
    };
    return checkConcept(site, concept);
  }

  it('passes at exact equality (open 300 = 30/100 × 1000) and keeps its denominator distinct from land and GFA', () => {
    const r = openCase(50, 'condo');
    expect(result(r, 'mr55.open-space-largest-floor', 'A')).toMatchObject({
      status: 'pass', actual: exact(300), limit: exact(300), margin: 0, producedBy: 'independent-checker',
    });
    // Same open space against BMA §52 land (30/100 × 1300 = 390) fails; C-5 OSR (3/100 × 1000 = 30) passes.
    expect(result(r, 'bma.open-space-land')).toMatchObject({ status: 'fail', limit: exact(390) });
    expect(result(r, 'c5.osr')).toMatchObject({ status: 'pass', limit: exact(30) });
  });

  it('fails just below the condo threshold and passes the office 10/100 fraction on the same geometry', () => {
    // Parcel 26 × 49.5 = 1287 -> open 287.
    expect(result(openCase(49.5, 'condo'), 'mr55.open-space-largest-floor', 'A')).toMatchObject({
      status: 'fail', actual: exact(287), limit: exact(300), margin: -13,
    });
    expect(result(openCase(49.5, 'office'), 'mr55.open-space-largest-floor', 'A')).toMatchObject({
      status: 'pass', actual: exact(287), limit: exact(100), margin: 187,
    });
  });

  it('keeps §33 unknown when several buildings share the open space', () => {
    const site = makeSite();
    const report = checkConcept(site, {
      ...makeConcept(site),
      buildings: [singleStorey(rectangle(15, 6, 35, 26), 7, 'A'), singleStorey(rectangle(38, 6, 44, 12), 7, 'B')],
      ground: { hardscape: [], planting: [], access: [] },
      producerSummary: { countedAreaM2: 436, roofedProjectionM2: 436, plantingM2: 0 },
    });
    expect(result(report, 'mr55.open-space-largest-floor', 'A').status).toBe('unknown');
    expect(result(report, 'mr55.open-space-largest-floor', 'B').status).toBe('unknown');
  });

  it('never treats a low building as non-qualifying under §41 (category list not modeled)', () => {
    // ROW 5.999: BMA §50 non-qualifying 1-storey 7 m block passes 3 m from centreline y=-2.
    // MR55 §41 cannot exclude the listed categories, so 3 m vs 6 m stays conditional.
    const narrow = makeSite(undefined, undefined, exact(5.999), -5.999, -2);
    const low = checkConcept(narrow, lowBuilding(narrow, 1, 7));
    expect(result(low, 'bma.road-setback')).toMatchObject({ status: 'pass', actual: exact(3) });
    const mr55 = result(low, 'mr55.road-setback');
    expect(mr55.status).toBe('conditional');
    expect(mr55.reasons.join(' ')).toMatch(/category membership/);
    // Above 8 m the building qualifies by height: ROW 12 -> 1.2 m from near boundary; front at 6 passes.
    const site = makeSite();
    expect(result(checkConcept(site, lowBuilding(site, 6, 8.001)), 'mr55.road-setback')).toMatchObject({
      status: 'pass', actual: exact(6),
    });
    // ROW 9.999 qualifying: 6 m from actual centreline y=-4; front 1 -> 5 m fails.
    const lt10 = makeSite(undefined, undefined, exact(9.999), -9.999, -4);
    expect(result(checkConcept(lt10, relocateFront(lt10, 1)), 'mr55.road-setback')).toMatchObject({
      status: 'fail', actual: exact(5), limit: exact(6), margin: -1,
    });
  });
});

describe('MR33 and other access', () => {
  it('verifies a 12 m direct strip, a full 6 m loop, and inclusive MR33 clearance at 23 m height', () => {
    const site = makeSite();
    const original = lowBuilding(site, 6, 23);
    const loop = { ...rectangle(9, 0, 41, 32), holes: [exclusion(15, 6, 35, 26)] };
    const c: Concept = {
      ...original,
      ground: {
        hardscape: [loop],
        planting: [rectangle(0, 0, 8, 50), rectangle(42, 0, 60, 34), rectangle(10, 33, 40, 48)],
        access: [
          { ruleId: 'mr33.traffic-loop', region: [loop] },
          { ruleId: 'mr33.site-access-strip', region: [rectangle(18, 0, 30, 6)] },
        ],
      },
      // 8 × 50 + 18 × 34 + 30 × 15 = 1462.
      producerSummary: { ...original.producerSummary, plantingM2: 1462 },
    };
    const report = checkConcept(site, c);
    expect(report.classifications).toMatchObject([{ mr33: 'triggered', mr33HighRise: 'triggered' }]);
    expect(report.overall).toMatchObject({ status: 'conditional', modeledChecksPass: true, failing: [] });
    expect(result(report, 'mr33.site-access-strip')).toMatchObject({ status: 'pass', actual: exact(12), limit: exact(12), margin: 0 });
    expect(result(report, 'mr33.traffic-loop').status).toBe('pass');
    expect(result(report, 'mr33.clearance-6m')).toMatchObject({ status: 'pass', actual: exact(6), limit: exact(6), margin: 0 });
    expect(result(report, 'mr33.open-space').status).toBe('unknown');
    expect(result(report, 'mr69.emergency-systems').status).toBe('unknown');
    const undersized = checkConcept(site, {
      ...c, ground: { ...c.ground, access: [{ ruleId: 'mr33.site-access-strip', region: [rectangle(18, 0, 29, 6)] }] },
    });
    expect(result(undersized, 'mr33.site-access-strip')).toMatchObject({ status: 'unknown', actual: exact(11), limit: exact(12) });
    expect(result(undersized, 'mr33.traffic-loop').status).toBe('unknown');
  });

  it('keeps actual footprint clearance independent of route evidence in the MR33 10 m and 18 m branches', () => {
    const make = (plateWidth: number) => {
      const baseSite = makeSite(rectangle(0, 0, 180, 160), 28_800, exact(10), -10, -4);
      const site: NormalizedSite = {
        ...baseSite,
        input: { ...baseSite.input, frontageLengthM: illustrative(exact(180)) },
        road: {
          ...baseSite.road, nearBoundary: illustrative(line(0, -20, 200)),
          farBoundary: illustrative(line(-10, -20, 200)), centreline: illustrative(line(-4, -20, 200)),
        },
      };
      const q = rectangle(20, 12, 20 + plateWidth, 112);
      const b = nestedBuilding();
      const c: Concept = {
        ...makeConcept(site),
        buildings: [{ ...b, floors: b.floors.map((f) => ({ ...f, outline: [q] })), masses: b.masses.map((m) => ({ ...m, footprint: [q] })) }],
        ground: { planting: [rectangle(0, 0, 20, 160), rectangle(122, 0, 180, 160)], hardscape: [], access: [] },
        // Three identical width × 100 m plates; the two planting strips total 12,480 m².
        producerSummary: { countedAreaM2: 300 * plateWidth, roofedProjectionM2: 100 * plateWidth, plantingM2: 12_480 },
      };
      return checkConcept(site, c);
    };
    const equal = make(100);
    expect(equal.classifications[0]).toMatchObject({ mr33ExtraLarge: 'triggered', mr33RequiredRowM: exact(10) });
    expect(result(equal, 'mr33.frontage-and-route').status).toBe('pass');
    const over = make(101);
    expect(over.classifications[0]).toMatchObject({ mr33RequiredRowM: exact(18) });
    expect(result(over, 'mr33.frontage-and-route').status).toBe('fail');
    expect(result(over, 'mr33.clearance-6m')).toMatchObject({ status: 'pass', actual: exact(12), limit: exact(6) });
  });

  it('proves an office rear strip only where the proposed hardscape covers it', () => {
    const base = makeSite();
    const site: NormalizedSite = { ...base, input: { ...base.input, use: 'office', officeOperatingAreaM2: illustrative(exact(852)) } };
    const c = makeConcept(site);
    const building = c.buildings[0]!;
    const office: Concept = {
      ...c, use: 'office', buildings: [{ ...building, floors: building.floors.map((f) => ({ ...f, use: 'office' })) }],
    };
    expect(result(checkConcept(site, office), 'bma.rear-walkway').status).toBe('unknown');
    const paved = { ...office, ground: { ...office.ground, hardscape: [...office.ground.hardscape, rectangle(15, 26, 35, 28)] } };
    const report = checkConcept(site, paved);
    expect(result(report, 'bma.rear-walkway').status).toBe('pass');
    expect(result(report, 'bma.open-space-land')).toMatchObject({ limit: exact(297.5) });
  });

  it('checks an occupied below-grade projection against MR33 without calling it roofed land', () => {
    const site = makeSite();
    const original = lowBuilding(site, 6, 23);
    const b = original.buildings[0]!;
    const basement = rectangle(15, 3, 35, 26);
    const concept: Concept = {
      ...original, buildings: [{
        ...b,
        floors: [{ id: 'basement-floor', level: -1, floorZ: -3, outline: [basement], counted: true, use: 'parking' }, ...b.floors],
        masses: [{ id: 'basement-volume', kind: 'occupied', baseZ: -3, topZ: 0, footprint: [basement] }, ...b.masses],
      }],
      // 20 × 23 basement + 20 × 20 ground plate. Only the latter is roofed.
      producerSummary: { ...original.producerSummary, countedAreaM2: 860 },
    };
    const report = checkConcept(site, concept);
    expect(result(report, 'mr33.clearance-6m')).toMatchObject({ status: 'fail', actual: exact(3), limit: exact(6) });
    expect(result(report, 'bma.clear-ring')).toMatchObject({ status: 'pass', actual: exact(6), limit: exact(2) });
    expect(result(report, 'c5.osr').actual).toEqual(exact(2575));
  });
});

describe('independent documented frontage checks', () => {
  function setNear(site: NormalizedSite, { a, b }: XYSegment) {
    const raw = known(segment(a.x, a.y, b.x, b.y), 'primary');
    return {
      ...site,
      input: { ...site.input, frontageRoad: { ...site.input.frontageRoad, nearBoundary: raw } },
      road: { ...site.road, nearBoundary: known({ a, b }, 'primary') },
    };
  }

  function proposal(site: NormalizedSite, front = 6, height = 23) {
    const concept = lowBuilding(site, front, height);
    return {
      ...concept, ground: { ...concept.ground, planting: [] },
      producerSummary: { ...concept.producerSummary, plantingM2: 0 },
    };
  }

  it('rejects a detached documented ROW instead of granting two height passes', () => {
    const attached = normalized(documentedFixture());
    const attachedReport = checkConcept(attached, proposal(attached, 6, 44));
    // At the building front y=6 and datum -1, far y=-12 permits 35 m.
    for (const id of ['bma.road-height', 'mr55.road-height'] as const) {
      expect(result(attachedReport, id)).toMatchObject({ status: 'fail', actual: exact(44), limit: exact(35) });
    }

    // Matching primary raw and projected evidence. The detached far line at y=-32
    // would raise both limits to 75 m if accepted as the opposite boundary.
    const detached = setNear(normalized(documentedFixture({
      nearBoundary: missing, farBoundary: known(segment(-10, -32, 70, -32), 'primary'),
      centreline: known(segment(-10, -25, 70, -25), 'primary'),
    })), line(-20));
    const report = expectInvalid(detached, proposal(detached, 6, 44), 'bma.roadside-access', /frontage.*contact/i);
    expect(report.results.map(r => r.ruleId)).toEqual(['bma.roadside-access']);
  });

  it.each([false, true])('uses inclusive grid contact at y = 10 m (reversed: %s)', reversed => {
    const base = normalized(documentedFixture({ nearBoundary: missing }, { parcel: { outer: box(0, 10, 60, 60), holes: [] } }));
    const site = (y: number) => setNear(base, line(y, reversed ? 70 : -10, reversed ? -10 : 70));
    const valid = site(9.998);
    const report = checkConcept(valid, proposal(valid, 16));
    expect(result(report, 'bma.road-height').status).toBe('pass');
    expect(result(report, 'mr55.road-height').status).toBe('pass');
    const invalid = site(9.997);
    expectInvalid(invalid, proposal(invalid, 16), 'bma.roadside-access', /frontage.*contact/i);
  });

  it.each([false, true])('rejects a rotated point contact and accepts finite overlap (reversed: %s)', reversed => {
    const outer = geoRing([[1, 1.006], [61, 61.366], [10.7, 111.366], [-49.3, 51.006]]);
    const base = normalized(documentedFixture({
      nearBoundary: missing, farBoundary: known(segment(-10, -30, 70, 50.48), 'primary'),
      centreline: known(segment(-10, -20, 70, 60.48), 'primary'),
    }, { parcel: { outer, holes: [] } }));
    function site(x: number, y: number) {
      const p = { x: 0, y: 0 };
      const q = { x, y };
      return setNear(base, reversed ? { a: q, b: p } : { a: p, b: q });
    }
    const invalid = site(1, 1.006);
    expectInvalid(invalid, proposal(invalid, 40), 'bma.roadside-access', /frontage.*contact/i);
    const valid = site(20, 20.12);
    const report = checkConcept(valid, proposal(valid, 40));
    expect(result(report, 'bma.road-height').status).toBe('pass');
    expect(result(report, 'mr55.road-height').status).toBe('pass');
  });

  it.each([
    [missing, /unavailable/i],
    [known(segment(-10, -20, 70, -20), 'unverified'), /does not authenticate/],
    [known(segment(-10, 0.001, 70, 0.001), 'primary'), /signed parcel side/],
    [known(segment(30, 0, 30.1, 0), 'primary'), /too short/],
  ] as const)('makes both heights, centreline setbacks and MR33 frontage indeterminate (%#)', (nearBoundary, reason) => {
    const input = documentedFixture({ nearBoundary, rowWidthM: known(exact(8), 'primary') });
    // Use a 12 m width for the MR33 case so that independent width evidence
    // cannot decide the frontage-and-route result on its own.
    const site = normalized(input);
    const report = checkConcept(site, proposal(site));
    for (const id of ['bma.road-height', 'mr55.road-height', 'bma.road-setback', 'mr55.road-setback'] as const) {
      expect(result(report, id)).toMatchObject({ status: 'unknown', reasons: expect.arrayContaining([expect.stringMatching(reason)]) });
    }
    const wide = normalized(documentedFixture({ nearBoundary }));
    expect(result(checkConcept(wide, proposal(wide)), 'mr33.frontage-and-route')).toMatchObject({
      status: 'unknown', reasons: expect.arrayContaining([expect.stringMatching(reason)]),
    });
  });

  it('withholds definite road checks when raw and projected near endpoints disagree', () => {
    const base = normalized(documentedFixture());
    const site = { ...base, road: { ...base.road, nearBoundary: known(line(0, 10, 50), 'primary') } };
    const report = checkConcept(site, proposal(site));
    expect(result(report, 'bma.road-height')).toMatchObject({ status: 'unknown', reasons: [expect.stringMatching(/evidence disagree/)] });
    expect(result(report, 'mr33.frontage-and-route').status).toBe('unknown');
  });

  it('requires declared MR33 length to fit one contiguous authenticated contact span', () => {
    const short = normalized(documentedFixture({ nearBoundary: known(segment(30, 0, 31, 0), 'primary') }));
    const shortReport = checkConcept(short, proposal(short));
    expect(result(shortReport, 'bma.road-height').status).toBe('pass');
    expect(result(shortReport, 'mr33.frontage-and-route')).toMatchObject({
      status: 'unknown', reasons: expect.arrayContaining([expect.stringMatching(/longest contiguous contact/)]),
    });

    // A five-metre-deep notch separates two 20 m frontage intervals.
    const outer = geoRing([[0, 0], [20, 0], [20, 5], [40, 5], [40, 0], [60, 0], [60, 50], [0, 50]]);
    for (const [length, status] of [[known(exact(30), 'primary'), 'unknown'], [known(exact(20), 'primary'), 'pass'],
      [known(exact(20), 'unverified'), 'unknown'], [missing, 'unknown']] as const) {
      const site = normalized(documentedFixture({}, {
        parcel: { outer, holes: [] }, frontageLengthM: length,
      }));
      expect(result(checkConcept(site, proposal(site)), 'mr33.frontage-and-route').status).toBe(status);
    }
  });

  it('keeps the independent office transit alternative available when near frontage is missing', () => {
    const input = documentedFixture({ nearBoundary: missing }, {
      use: 'office', officeOperatingAreaM2: known(exact(11_000), 'primary'),
    });
    for (const [proximity, status] of [['outside', 'unknown'], ['within', 'pass']] as const) {
      const site = normalized({ ...input, overlays: { ...input.overlays, massTransitStation500m: known(proximity, 'primary') } });
      const concept = proposal(site);
      const office: Concept = {
        ...concept, use: 'office',
        buildings: concept.buildings.map(b => ({ ...b, floors: b.floors.map(f => ({ ...f, use: 'office' })) })),
      };
      expect(result(checkConcept(site, office), 'c5.office-large-operating-area-access').status).toBe(status);
    }
  });
});
