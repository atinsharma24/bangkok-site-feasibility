import { describe, it, expect } from 'vitest';
import { buildEnvelope } from '../../src/geometry';
import { generateConcepts } from '../../src/designs';
import { checkConcept } from '../../src/checker';
import { readRegion, within } from '../../src/checker/geometry';
import { exact, type XYMultiPolygon } from '../../src/contracts/coords';
import { known } from '../../src/contracts/evidence';
import type { CheckReport } from '../../src/contracts/check';
import type { SiteInput } from '../../src/contracts/site';
import { BANGKOK_PROJECTION } from '../../src/geometry/projection';
import { createCoordinates } from '../../src/map/coordinates';
import { buildScenario } from '../../src/ui/scenario';
import { computeFeasibility } from '../../src/worker/computeFeasibility';
import { rectangle, singleStorey } from '../checker/fixtures';
import { fixture, fixtureRoad, normalized, geoRing, box, missing, segment, signedArea } from '../geometry/fixtures';

/**
 * Explicit SYNTHETIC scenario evidence (grade 'illustrative'); none of it is a
 * measurement or is derived from the generated design:
 *  - CAAT height cap 45 m: same synthetic value as tests/checker/fixtures.ts. Without
 *    it overlay.caat-height is (correctly) unknown and modeled checks cannot all pass.
 *  - Office operating area exactly 4,000 m² (plan §4 operating area). A stated
 *    scenario assumption, NOT inferred from GFA. Ignored for condo.
 */
function scenario(over: Partial<SiteInput> = {}): SiteInput {
  const base = fixture(over);
  return {
    ...base,
    overlays: { ...base.overlays, caatMaxHeightM: known(exact(45), 'illustrative') },
    officeOperatingAreaM2: base.use === 'office' ? known(exact(4000), 'illustrative') : missing,
  };
}

const MR55 = ['mr55.road-setback', 'mr55.road-height', 'mr55.open-space-largest-floor'] as const;
// The notch between x=22 and x=42 ends at y=10. Edge 0 is the exterior
// frontage at y=0, while edge 4 is the inside of the notch.
const recessedParcel = {
  outer: geoRing([[0, 0], [64, 0], [64, 44], [42, 44], [42, 10], [22, 10], [22, 44], [0, 44]]),
  holes: [],
};

function expectMr55Evaluated(report: CheckReport) {
  for (const id of MR55) {
    const rs = report.results.filter(r => r.ruleId === id);
    expect(rs.length, id).toBeGreaterThan(0);
    for (const r of rs) expect({ id, status: r.status, producedBy: r.producedBy }).toEqual({ id, status: 'pass', producedBy: 'independent-checker' });
  }
}

describe('producer / independent checker cross-check', () => {
  it.each(['condo', 'office'] as const)('checks both independently generated %s alternatives', use => {
    const site = normalized(scenario({ use }));
    const concepts = generateConcepts(site, buildEnvelope(site));
    expect(concepts).toHaveLength(2);
    for (const concept of concepts) {
      const report = checkConcept(site, concept);
      expect(report.overall.failing).toEqual([]);
      expect(report.overall.modeledChecksPass).toBe(true);
      expect(report.overall.status).toBe('conditional');
      expectMr55Evaluated(report);
    }
  });
  it('checks both concepts on a concave plot with an exclusion', () => {
    const site = normalized(scenario({ parcel: { outer: geoRing([[0,0],[48,0],[48,37],[31,37],[31,22],[24,22],[24,37],[0,37]]), holes:[box(10,15,14,19)] } }));
    const concepts = generateConcepts(site, buildEnvelope(site));
    expect(concepts).toHaveLength(2);
    for (const concept of concepts) {
      const report = checkConcept(site, concept);
      expect(report.overall.failing).toEqual([]);
      expect(report.overall.modeledChecksPass).toBe(true);
      expectMr55Evaluated(report);
    }
  });

  it('checks both generated options when the elevated road gives a looser BMA height limit', () => {
    const site = normalized(scenario({
      use: 'office',
      parcel: { outer: box(0, 0, 48, 12), holes: [] },
      frontageRoad: fixtureRoad({
        farBoundary: known(segment(-15, -5, 65, -5), 'illustrative'),
        centreline: known(segment(-15, -4.5, 65, -4.5), 'illustrative'),
        rowWidthM: known(exact(5), 'illustrative'),
        roadDatumZ: known(exact(3), 'illustrative'),
      }),
    }));
    const envelope = buildEnvelope(site);
    const concepts = generateConcepts(site, envelope);
    expect(concepts).toHaveLength(2);
    for (const concept of concepts) {
      const report = checkConcept(site, concept);
      expect(report.overall.failing).toEqual([]);
      expect(report.overall.modeledChecksPass).toBe(true);
      expect(report.overall.status).toBe('conditional');
      expectMr55Evaluated(report);
      for (const building of concept.buildings) {
        for (const mass of building.masses) {
          for (const { outer } of mass.footprint) {
            for (const { y } of outer) expect(mass.topZ).toBeLessThan(2 * (y + 5));
          }
        }
      }
    }
    expect(envelope.exclusions).toContainEqual(expect.objectContaining({ ruleId: 'mr55.road-height', baseZ: 14 }));
  });

  it('clips the height band below a concave recess and rejects a proposal above the controlling road plane', () => {
    const input = scenario({
      parcel: recessedParcel,
      frontageRoad: fixtureRoad({
        nearBoundary: known(segment(-15, 0, 79, 0), 'illustrative'),
        farBoundary: known(segment(-15, -5, 79, -5), 'illustrative'),
        centreline: known(segment(-15, -2.5, 79, -2.5), 'illustrative'),
        rowWidthM: known(exact(5), 'illustrative'),
        roadDatumZ: known(exact(3), 'illustrative'),
      }),
    });
    const response = computeFeasibility({ type: 'compute', revision: input.revision, site: input });
    if (response.type !== 'result') throw new Error(JSON.stringify(response));
    expect(response.concepts.map(({ kind }) => kind)).toEqual(['broad-lower-block', 'stepped-block']);
    response.reports.forEach(expectMr55Evaluated);

    // The 22 m band meets MR55 at y=6 because 2 × (6 − (−5)) = 22.
    // The 3 m private clearance at the inner edge leaves a strip below y=7.
    const top = response.envelope.slices.at(-1)!;
    expect(top.topZ).toBe(22);
    const lower = response.envelope.slices.find(({ topZ }) => topZ === 20)!;
    const probe = readRegion([rectangle(25, 5.25, 39, 6.5)], 'probe below the recess');
    expect(within(probe, readRegion(lower.allowed, '20 m band'))).toBe(true);
    const topRegion = readRegion(top.allowed, '22 m band');
    expect(within(probe, topRegion)).toBe(false);
    expect(within(readRegion([rectangle(25, 6.25, 39, 6.5)], 'retained strip'), topRegion)).toBe(true);
    expect(response.envelope.exclusions).toContainEqual(
      expect.objectContaining({ ruleId: 'mr55.road-height', baseZ: 20 }),
    );

    // This independently sized 14 × 1.5 m plate fits below the recess.
    // Its front at y=5 gives 20 m under MR55 and 23 m under BMA (+3 m road datum).
    const site = normalized(input);
    const plate = rectangle(25, 5, 39, 6.5);
    for (const height of [19, 21]) {
      const report = checkConcept(site, {
        id: `concave-height-${height}`, kind: 'broad-lower-block', revision: site.revision,
        inputHash: site.inputHash, use: 'condo',
        buildings: [singleStorey(plate, height)],
        ground: { hardscape: [], planting: [rectangle(0, 0, 20, 44), rectangle(44, 0, 64, 44)], access: [] },
        producerSummary: { countedAreaM2: 21, roofedProjectionM2: 21, plantingM2: 1760 },
      });
      expect(report.results).toContainEqual(expect.objectContaining({
        ruleId: 'bma.road-height', status: 'pass', actual: exact(height), limit: exact(23),
        producedBy: 'independent-checker',
      }));
      expect(report.results).toContainEqual(expect.objectContaining({
        ruleId: 'mr55.road-height', status: height === 19 ? 'pass' : 'fail',
        actual: exact(height), limit: exact(20), margin: 20 - height, producedBy: 'independent-checker',
      }));
      expect(report.overall.failing).toEqual(height === 19 ? [] : ['mr55.road-height']);
    }
  });

  it('keeps finite setbacks, exclusions and area across height bands on a split parcel with holes', () => {
    const parcel = {
      outer: geoRing([
        [0, 0], [30, 0], [30, 11], [44, 11], [44, 0], [80, 0], [80, 40], [67, 40],
        [67, 29], [60, 29], [60, 40], [44, 40], [44, 15], [30, 15], [30, 40], [0, 40],
      ]),
      holes: [box(10, 12, 13, 15), box(52, 18, 55, 21), box(67, 7, 69, 10)],
    };
    const frontageRoad = fixtureRoad({
      nearBoundary: known(segment(-10, 0, 90, 0), 'primary'),
      farBoundary: known(segment(5, -6, 75, -6), 'primary'),
      centreline: known(segment(-10, -4, 90, -4), 'primary'),
      roadDatumZ: known({ min: -4, max: 1.5 }, 'primary'),
      rowWidthM: known({ min: 8, max: 12 }, 'primary'),
      publicStatus: known('public', 'primary'),
    });
    const site = normalized(scenario({ parcel, frontageRoad }));
    const envelope = buildEnvelope(site);
    const reversed = buildEnvelope(normalized(scenario({
      parcel: { outer: [...parcel.outer].reverse(), holes: [...parcel.holes].reverse() },
      frontageRoad: { ...frontageRoad, farBoundary: known(segment(75, -6, 5, -6), 'primary') },
    })));
    const tops = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22];
    expect(envelope.slices.map(slice => slice.topZ)).toEqual(tops);
    expect(envelope.computationalMarginM).toBe(0.038);
    for (const [i, { topZ, allowed }] of envelope.slices.entries()) {
      const alternate = reversed.slices[i]!.allowed;
      expect(alternate).toHaveLength(allowed.length);
      expect(alternate).toEqual(expect.arrayContaining([...allowed]));
      // Two 3.032 m private buffers close the 4 m neck. The low right
      // hole opens into the cut at y=4.038 m in the 16 m band.
      expect(allowed.map(polygon => polygon.holes.length).sort()).toEqual(topZ <= 14 ? [1, 2] : [1, 1]);
      const vertices = allowed.flatMap(polygon => polygon.outer);
      expect(Math.min(...vertices.map(p => p.x))).toBe(5.038);
      expect(Math.max(...vertices.map(p => p.x))).toBe(74.962);
      // Centreline setback at y=-4+6 with 37 mm allowance; height plane
      // at y=(topZ+4)/2-6 with 38 mm allowance.
      expect(Math.min(...vertices.map(p => p.y))).toBeCloseTo(Math.max(2.037, topZ / 2 - 4 + 0.038), 6);
    }

    expect(envelope.unsupported).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: 'bma.road-setback', reason: expect.stringContaining('spans §50 branches') }),
      expect.objectContaining({ ruleId: 'bma.road-height', reason: expect.stringContaining('perpendicular extent') }),
    ]));
    const heightExclusions = envelope.exclusions.filter(cut => cut.ruleId === 'bma.road-height');
    expect(heightExclusions.map(cut => cut.baseZ)).toEqual([0, 10, 12, 14, 16, 18, 20]);
    expect(heightExclusions.every(cut => cut.topZ === 22)).toBe(true);
    const area = (region: XYMultiPolygon) => region.reduce((sum, { outer, holes }) => (
      sum + signedArea(outer) + holes.reduce((holeSum, hole) => holeSum + signedArea(hole), 0)
    ), 0);
    // The 12–14 m cut removes a straight 1 m strip below all three holes.
    const stripArea = (30 - 3.032 - 5.038) + (74.962 - 44 - 3.032);
    const band = (topZ: number) => envelope.slices.find(slice => slice.topZ === topZ)!.allowed;
    expect(area(band(12)) - area(band(14))).toBeCloseTo(stripArea, 6);
    expect(area(heightExclusions.find(cut => cut.baseZ === 12)!.region)).toBeCloseTo(stripArea, 6);

    const top = readRegion(band(22), '22 m band');
    for (const [y, fits] of [[8, true], [4, false]] as const) {
      const plate = rectangle(18, y, 24, y + 2);
      expect(within(readRegion([plate], 'proposal'), top)).toBe(fits);
      const report = checkConcept(site, {
        id: `finite-road-${y}`, kind: 'broad-lower-block', revision: site.revision,
        inputHash: site.inputHash, use: 'condo',
        buildings: [singleStorey(plate, 22)],
        ground: {
          hardscape: [], access: [],
          planting: [rectangle(0, 16, 30, 40), rectangle(44, 0, 67, 17), rectangle(44, 25, 60, 40)],
        },
        producerSummary: { countedAreaM2: 12, roofedProjectionM2: 12, plantingM2: 1351 },
      });
      expect(report.overall.status).toBe(fits ? 'conditional' : 'fail');
      expect(report.overall.failing).toEqual(fits ? [] : ['bma.road-height', 'mr55.road-height']);
      for (const ruleId of ['bma.road-height', 'mr55.road-height']) {
        expect(report.results).toContainEqual(expect.objectContaining({
          ruleId, status: fits ? 'pass' : 'fail', producedBy: 'independent-checker',
        }));
      }
    }
  });

  it('leaves road height unknown when the selected inner edge crosses the parcel', () => {
    const input = buildScenario({
      parcel: recessedParcel, parcelProvenance: 'synthetic-fixture', edgeIndex: 4, rowWidth: '5', use: 'condo',
    }, 1, createCoordinates(BANGKOK_PROJECTION));
    if (!input) throw new Error('Expected an illustrative scenario');
    // The UI now rejects the invalid straight alignment before projection.
    // Preserve the checker and envelope requirements and assert the actual
    // upstream reason is propagated, rather than requiring stale wording.
    const far = input.frontageRoad.farBoundary;
    expect(far.state).toBe('unknown');
    if (far.state !== 'unknown') throw new Error('Inner edge must not generate a legal alignment');
    expect(far.reason).toContain('inner edge');
    expect(input.frontageRoad.nearBoundary.state).toBe('unknown');
    expect(input.frontageRoad.centreline.state).toBe('unknown');
    const response = computeFeasibility({ type: 'compute', revision: input.revision, site: input });
    if (response.type !== 'result') throw new Error(JSON.stringify(response));
    expect(response.reports).not.toHaveLength(0);
    for (const ruleId of ['bma.road-height', 'mr55.road-height']) {
      expect(response.envelope.unsupported).toContainEqual(expect.objectContaining({
        ruleId, reason: expect.stringContaining(far.reason),
      }));
      expect(response.envelope.exclusions.some(exclusion => exclusion.ruleId === ruleId)).toBe(false);
      for (const report of response.reports) {
        expect(report.results).toContainEqual(expect.objectContaining({
          ruleId, status: 'unknown',
          reasons: expect.arrayContaining([expect.stringContaining(far.reason)]),
          producedBy: 'independent-checker',
        }));
      }
    }
  });
});
