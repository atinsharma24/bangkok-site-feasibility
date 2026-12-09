import { describe, expect, it } from 'vitest';
import type { GeoRing } from '../../src/contracts/coords';
import { known } from '../../src/contracts/evidence';
import type { SiteInput } from '../../src/contracts/site';
import { BANGKOK_PROJECTION, normalizeSite, normalizationWarnings, projectMetres, unprojectMetres } from '../../src/geometry';
import { box, fixture, fixtureRoad, geoRing, missing, normalized, segment, signedArea } from './fixtures';

function errors(input: SiteInput) {
  const result = normalizeSite(input);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('Expected invalid input');
  return result.issues.map(issue => issue.code);
}

describe('fixed Bangkok metric plane', () => {
  it('projects with the WGS84 local scales and round-trips known geographic test points', () => {
    const origin = [100.525, 13.725] as const;
    const p = projectMetres(origin);
    expect(Math.hypot(p.x, p.y)).toBeLessThan(1e-8);
    expect(BANGKOK_PROJECTION).toMatchObject({ kind: 'tmerc', ellipsoid: 'WGS84', k0: 1, falseEastingM: 0, falseNorthingM: 0 });

    const rad = Math.PI / 180;
    const f = 1 / 298.257223563;
    const e2 = f * (2 - f);
    const w = Math.sqrt(1 - e2 * Math.sin(origin[1] * rad) ** 2);
    const east = projectMetres([origin[0] + 0.001, origin[1]]);
    const north = projectMetres([origin[0], origin[1] + 0.001]);
    expect(east.x).toBeCloseTo(6378137 * Math.cos(origin[1] * rad) / w * 0.001 * rad, 5);
    expect(north.y).toBeCloseTo(6378137 * (1 - e2) / w ** 3 * 0.001 * rad, 3);
    for (const lngLat of [[100.5254, 13.7252], [100.523, 13.726], [100.529, 13.720]] as const) {
      const [lng, lat] = unprojectMetres(projectMetres(lngLat));
      expect(Math.abs(lng - lngLat[0])).toBeLessThan(1e-9);
      expect(Math.abs(lat - lngLat[1])).toBeLessThan(1e-9);
    }
  });

  it('enforces the local ±1 km frame and accepts points on its bounds', () => {
    for (const p of [{ x: 1000, y: 1000 }, { x: -1000, y: -1000 }]) {
      const q = projectMetres(unprojectMetres(p));
      expect(q.x).toBeCloseTo(p.x, 6);
      expect(q.y).toBeCloseTo(p.y, 6);
    }
    expect(() => projectMetres([0, 0])).toThrow(RangeError);
    expect(() => unprojectMetres({ x: 1000.001, y: 0 })).toThrow(RangeError);
    expect(() => projectMetres([100.537, 13.725])).toThrow(RangeError);
  });
});

describe('normalizeSite', () => {
  it('canonicalizes winding, preserves evidence, and spans traced and deed areas', () => {
    const input = fixture({
      parcel: { outer: [...box(0, 0, 30, 20)].reverse(), holes: [box(5, 5, 9, 8), box(17, 5, 19, 7)] },
      deedAreaM2: known({ min: 595, max: 620 }, 'assumption'),
    });
    const site = normalized(input);
    expect(site.input).toBe(input);
    expect(site.quantumM).toBe(0.001);
    expect(signedArea(site.parcel.outer)).toBe(600);
    expect(site.parcel.holes.map(signedArea)).toEqual([-12, -4]);
    expect(site.traceAreaM2).toBe(584);
    expect(site.siteAreaM2).toEqual({ min: 584, max: 620 });
    expect(normalizationWarnings(site).map(issue => issue.code)).toContain('deed-area-discrepancy');
    expect(site.road.farBoundary).toMatchObject({
      state: 'known', grade: 'illustrative', value: { a: { x: -15, y: -8 }, b: { x: 65, y: -8 } },
    });
  });

  it('hashes normalized geometry and provenance independently of order and revision', () => {
    const outer = box(0, 0, 30, 20);
    const holes = [box(5, 5, 9, 8), box(17, 5, 19, 7)];
    const input = fixture({ parcel: { outer, holes } });
    const shift = (ring: GeoRing) => [...ring.slice(1), ring[0]!];
    const differentOrder = fixture({
      revision: 100,
      parcel: { outer: shift([...outer].reverse()), holes: [shift([...holes[1]!].reverse()), shift(holes[0]!)] },
      frontageRoad: fixtureRoad({ nearBoundary: known(segment(65, 0, -15, 0), 'illustrative') }),
    });
    expect(normalized(differentOrder).inputHash).toBe(normalized(input).inputHash);
    expect(normalized({ ...input, deedAreaM2: known({ min: 584, max: 584 }, 'assumption') }).inputHash).not.toBe(normalized(input).inputHash);
    expect(normalized({ ...input, parcel: { outer: box(0, 0, 30.001, 20), holes } }).inputHash).not.toBe(normalized(input).inputHash);
  });

  it('preserves unknown road evidence and crossing-zone warnings on success', () => {
    const site = normalized(fixture({
      zoneMembership: known('crosses-boundary', 'assumption'),
      frontageRoad: fixtureRoad({ farBoundary: missing }),
    }));
    expect(site.road.farBoundary).toBe(missing);
    expect(site.siteAreaM2).toEqual({ min: 1920, max: 1920 });
    expect(normalizationWarnings(site)).toMatchObject([{ code: 'crosses-zone-boundary', severity: 'warning' }]);
  });

  it('keeps a 1 mm square despite cancellation in degree-space area', () => {
    const site = normalized(fixture({ parcel: { outer: box(0, 0, 0.001, 0.001), holes: [] } }));
    expect(site.traceAreaM2).toBe(0.000001);
  });

  it.each([
    ['bow-tie', geoRing([[0, 0], [10, 10], [0, 10], [10, 0]]), 'self-intersection'],
    ['backtrack', geoRing([[0, 0], [10, 0], [5, 0], [10, 10], [0, 10]]), 'self-intersection'],
    ['collinear', geoRing([[0, 0], [5, 0], [10, 0]]), 'zero-area-ring'],
    ['quantized duplicate', geoRing([[0, 0], [0.0003, 0], [10, 0], [10, 10], [0, 10]]), 'duplicate-consecutive-vertex'],
    ['nonfinite', [[0, 0], [NaN, 0], [0, 1]], 'non-finite-coordinate'],
    ['too few', geoRing([[0, 0], [1, 1]]), 'too-few-vertices'],
    ['local frame', [[0, 0], [1, 0], [0, 1]], 'lnglat-out-of-range'],
  ] satisfies readonly [string, GeoRing, string][])('rejects %s', (_name, outer, code) => {
    expect(errors(fixture({ parcel: { outer, holes: [] } }))).toContain(code);
  });

  it('rejects closed rings, exterior/touching holes, and nested or intersecting holes', () => {
    const outer = box(0, 0, 20, 20);
    expect(errors(fixture({ parcel: { outer: [...outer, outer[0]!], holes: [] } }))).toContain('ring-closed-duplicate-vertex');
    expect(errors(fixture({ parcel: { outer, holes: [box(18, 5, 22, 8)] } }))).toContain('hole-outside-outer');
    expect(errors(fixture({ parcel: { outer, holes: [box(0.0003, 5, 2, 8)] } }))).toContain('hole-outside-outer');
    expect(errors(fixture({ parcel: { outer, holes: [box(3, 3, 7, 7), box(4, 4, 6, 6)] } }))).toContain('holes-overlap');
    expect(errors(fixture({ parcel: { outer, holes: [box(3, 3, 7, 7), box(6, 5, 8, 8)] } }))).toContain('holes-overlap');
  });

  it('rejects collapsed road segments, inverted ranges, unsafe revision and documented outside zone', () => {
    expect(errors(fixture({ frontageRoad: fixtureRoad({ nearBoundary: known(segment(0, 0, 0.0004, 0), 'assumption') }) }))).toContain('road-alignment-unsupported');
    expect(errors(fixture({ frontageRoad: fixtureRoad({ rowWidthM: known({ min: 8, max: 6 }, 'assumption') }) }))).toContain('road-alignment-unsupported');
    expect(errors(fixture({ deedAreaM2: known({ min: 0, max: 10 }, 'assumption') }))).toContain('deed-area-discrepancy');
    expect(errors(fixture({ revision: Number.MAX_SAFE_INTEGER + 1 }))).toContain('revision-invalid');
    expect(errors(fixture({ zoneMembership: known('outside', 'assumption') }))).toContain('outside-supported-zone');
  });
});

describe('documented frontage contact regression', () => {
  const documented = (ax: number, ay: number, bx: number, by: number) => fixture({
    scenario: 'documented-site', parcelProvenance: 'surveyed',
    parcel: { outer: box(0, 0, 60, 50), holes: [] },
    zoneMembership: known('inside', 'primary'),
    frontageRoad: fixtureRoad({
      nearBoundary: known(segment(ax, ay, bx, by), 'primary'),
      farBoundary: known(segment(ax, ay - 12, bx, by - 12), 'primary'),
      centreline: known(segment(ax, ay - 5, bx, by - 5), 'primary'),
      publicStatus: known('public', 'primary'),
    }),
  });

  it.each([
    ['detached by 20 m', -10, -20, 70, -20],
    ['collinear but disjoint', 61, 0, 70, 0],
    ['point contact only', 60, 0, 70, 0],
    ['crossing without frontage', 30, -10, 30, 60],
  ] as const)('rejects %s', (_name, ax, ay, bx, by) => {
    const result = normalizeSite(documented(ax, ay, bx, by));
    expect(result).toMatchObject({ ok: false, issues: expect.arrayContaining([
      expect.objectContaining({ code: 'road-alignment-unsupported', path: 'frontageRoad.nearBoundary', severity: 'error' }),
    ]) });
  });

  it.each([
    ['full contact', -10, 0, 70, 0],
    ['partial finite contact', 10, 0, 30, 0],
    ['reversed endpoints', 70, 0, -10, 0],
    ['within the existing 2 mm grid allowance', -10, -0.001, 70, -0.001],
  ] as const)('accepts %s', (_name, ax, ay, bx, by) => {
    expect(normalizeSite(documented(ax, ay, bx, by)).ok).toBe(true);
  });

  it.each([false, true])('applies the inclusive 2 mm grid tolerance at y = 10 m (reversed: %s)', reversed => {
    const withOffset = (y: number) => ({
      ...documented(reversed ? 70 : -10, y, reversed ? -10 : 70, y),
      parcel: { outer: box(0, 10, 60, 60), holes: [] },
    });
    expect(normalizeSite(withOffset(9.998)).ok).toBe(true);
    expect(errors(withOffset(9.997))).toContain('road-alignment-unsupported');
  });

  it.each([false, true])('distinguishes rotated endpoint-only and positive overlap (reversed: %s)', reversed => {
    const parcel = { outer: geoRing([[1, 1.006], [2, 2.012], [0.994, 3.012], [-0.006, 2.006]]), holes: [] };
    const input = (x: number, y: number) => ({
      ...(reversed ? documented(x, y, 0, 0) : documented(0, 0, x, y)),
      parcel,
    });
    expect(errors(input(1, 1.006))).toContain('road-alignment-unsupported');
    expect(normalizeSite(input(1.5, 1.509)).ok).toBe(true);
  });

  it('does not change illustrative scenario behavior or explicit unknown evidence', () => {
    const detached = documented(-10, -20, 70, -20);
    expect(normalizeSite({ ...detached, scenario: 'illustrative' }).ok).toBe(true);
    const site = normalized({ ...detached, frontageRoad: { ...detached.frontageRoad, nearBoundary: missing } });
    expect(site.input.frontageRoad.nearBoundary).toEqual(missing);
    expect(site.road.nearBoundary).toEqual(missing);
  });
});
