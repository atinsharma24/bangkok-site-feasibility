import { describe, expect, it } from 'vitest';
import type { Concept } from '../../src/contracts/concept';
import type { GeoRing, XYRing } from '../../src/contracts/coords';
import { unknown } from '../../src/contracts/evidence';
import type { SiteInput } from '../../src/contracts/site';
import {
  hasErrors,
  validateConceptStructure,
  validateGeoRing,
  validateSiteInput,
  validateXYPolygon,
} from '../../src/contracts/validation';
import { isCurrentResponse } from '../../src/contracts/worker';

// Synthetic coordinates near (0, 0): deliberately NOT a Bangkok location.
const geoSquare: GeoRing = [
  [0, 0],
  [0.001, 0],
  [0.001, 0.001],
  [0, 0.001],
];
const codes = (xs: { code: string }[]) => xs.map((x) => x.code);

describe('geographic ring structure', () => {
  it('accepts an open ring', () => {
    expect(validateGeoRing(geoSquare, 'r')).toEqual([]);
  });
  it('rejects closed rings, non-finite, too few, out-of-range, duplicates, zero area', () => {
    expect(codes(validateGeoRing([...geoSquare, [0, 0]], 'r'))).toContain('ring-closed-duplicate-vertex');
    expect(codes(validateGeoRing([[0, 0], [Number.NaN, 0], [0, 1]], 'r'))).toContain('non-finite-coordinate');
    expect(codes(validateGeoRing([[0, 0], [1, 0]], 'r'))).toContain('too-few-vertices');
    expect(codes(validateGeoRing([[0, 0], [1, 0], [1, 200]], 'r'))).toContain('lnglat-out-of-range');
    expect(codes(validateGeoRing([[0, 0], [1, 0], [1, 0], [0, 1]], 'r'))).toContain('duplicate-consecutive-vertex');
    expect(codes(validateGeoRing([[0, 0], [1, 0], [2, 0]], 'r'))).toContain('zero-area-ring');
  });
});

describe('metric polygon orientation (outer CCW, holes CW)', () => {
  const ccw: XYRing = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  const cw: XYRing = [...ccw].reverse();
  const holeCw: XYRing = [{ x: 2, y: 2 }, { x: 2, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 2 }];
  it('accepts CCW outer with CW hole', () => {
    expect(validateXYPolygon({ outer: ccw, holes: [holeCw] }, 'p')).toEqual([]);
  });
  it('rejects CW outer and CCW hole', () => {
    expect(codes(validateXYPolygon({ outer: cw, holes: [] }, 'p'))).toEqual(['wrong-orientation']);
    expect(codes(validateXYPolygon({ outer: ccw, holes: [[...holeCw].reverse()] }, 'p'))).toEqual(['wrong-orientation']);
  });
});

function site(over: Partial<SiteInput> = {}): SiteInput {
  const u = unknown('synthetic');
  return {
    revision: 0,
    scenario: 'illustrative',
    zone: 'C-5-6',
    use: 'condo',
    parcel: { outer: geoSquare, holes: [] },
    parcelProvenance: 'synthetic-fixture',
    zoneMembership: u,
    deedAreaM2: u,
    frontageRoad: {
      id: 'r', name: 'synthetic', nearBoundary: u, farBoundary: u, centreline: u, rowWidthM: u,
      carriagewayWidthM: u, roadDatumZ: u, publicStatus: u, connectingRoute: u,
    },
    frontageLengthM: u,
    additionalRoadFrontage: u,
    officeOperatingAreaM2: u,
    overlays: {
      transportReservation: u, naradhiwasCorridor: u, caatMaxHeightM: u,
      massTransitStation500m: u, eiaScreening: u, priorSubdivisionAggregate: u,
    },
    retainedBuildings: 'none-existing-assumed-removed',
    ...over,
  };
}

describe('site input validation', () => {
  it('valid synthetic input has no issues; unknown evidence is allowed and preserved', () => {
    const s = site();
    expect(validateSiteInput(s)).toEqual([]);
    expect(s.deedAreaM2.state).toBe('unknown');
  });
  it('rejects negative / fractional revision and invalid hole ring', () => {
    expect(codes(validateSiteInput(site({ revision: -1 })))).toContain('revision-invalid');
    expect(codes(validateSiteInput(site({ revision: 1.5 })))).toContain('revision-invalid');
    const bad = validateSiteInput(site({ parcel: { outer: geoSquare, holes: [[[0.0002, 0.0002], [0.0004, 0.0002]]] } }));
    expect(bad[0]).toMatchObject({ code: 'too-few-vertices', path: 'parcel.holes[0]', severity: 'error' });
  });
  it('outside zone is an error; crossing the boundary is a warning', () => {
    expect(hasErrors(validateSiteInput(site({ zoneMembership: { state: 'known', value: 'outside', grade: 'illustrative', citations: [] } })))).toBe(true);
    const crossing = validateSiteInput(site({ zoneMembership: { state: 'known', value: 'crosses-boundary', grade: 'illustrative', citations: [] } }));
    expect(codes(crossing)).toEqual(['crosses-zone-boundary']);
    expect(hasErrors(crossing)).toBe(false);
  });
});

describe('concept structure', () => {
  const sq = { outer: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], holes: [] };
  const concept = (floors: Concept['buildings'][number]['floors'], baseZ = 0, topZ = 3): Concept => ({
    id: 'c', kind: 'broad-lower-block', revision: 0, inputHash: 'h', use: 'condo',
    buildings: [{ id: 'b', floors, masses: [{ id: 'm', kind: 'occupied', footprint: [sq], baseZ, topZ }], roofDeckZ: 3, highestZ: 3, storeys: 1 }],
    ground: { hardscape: [], planting: [], access: [] },
    producerSummary: { countedAreaM2: 100, roofedProjectionM2: 100, plantingM2: 0 },
  });
  const f = (id: string, level: number) => ({ id, level, floorZ: level * 3, outline: [sq], counted: true, use: 'condo' as const });
  it('accepts a valid single-floor concept', () => {
    expect(validateConceptStructure(concept([f('f0', 0)]))).toEqual([]);
  });
  it('rejects duplicate level (double counting) and non-positive mass height', () => {
    expect(codes(validateConceptStructure(concept([f('f0', 0), f('f1', 0)])))).toContain('duplicate-level');
    expect(codes(validateConceptStructure(concept([f('f0', 0)], 3, 3)))).toContain('slab-height-invalid');
  });
});

describe('worker latest-only', () => {
  it('drops stale revisions', () => {
    expect(isCurrentResponse({ type: 'error', revision: 3, message: 'x' }, 4)).toBe(false);
    expect(isCurrentResponse({ type: 'error', revision: 4, message: 'x' }, 4)).toBe(true);
  });
});
