import { describe, it, expect } from 'vitest';
import { buildEnvelope } from '../../src/geometry';
import { generateConcepts } from '../../src/designs';
import { checkConcept } from '../../src/checker';
import { exact } from '../../src/contracts/coords';
import { known } from '../../src/contracts/evidence';
import type { CheckReport } from '../../src/contracts/check';
import type { SiteInput } from '../../src/contracts/site';
import { fixture, fixtureRoad, normalized, geoRing, box, missing, segment } from '../geometry/fixtures';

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
      console.log(JSON.stringify({use, kind: concept.kind, gfa: concept.producerSummary.countedAreaM2, modeled: report.overall.modeledChecksPass, failures: report.results.filter(r => r.status === 'fail'), unresolved: report.results.filter(r => r.status === 'conditional' || r.status === 'unknown').map(r => ({id:r.ruleId,status:r.status,reasons:r.reasons}))}));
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
      console.log(JSON.stringify({ kind:concept.kind, modeled:report.overall.modeledChecksPass, failures:report.results.filter(r=>r.status==='fail'), open:report.overall.open }));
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
});
