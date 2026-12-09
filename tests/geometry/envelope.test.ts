import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Envelope } from '../../src/contracts/concept';
import { exact, type XYMultiPolygon } from '../../src/contracts/coords';
import { known } from '../../src/contracts/evidence';
import { buildEnvelope } from '../../src/geometry';
import { box, documentedFixture, fixture, fixtureRoad, geoRing, missing, missingRoad, normalized, segment, signedArea } from './fixtures';

function regionArea(region: XYMultiPolygon): number {
  return region.reduce((sum, polygon) => sum + signedArea(polygon.outer)
    + polygon.holes.reduce((area, hole) => area + signedArea(hole), 0), 0);
}

function bounds(region: XYMultiPolygon) {
  const points = region.flatMap(polygon => polygon.outer);
  return {
    minX: Math.min(...points.map(p => p.x)), maxX: Math.max(...points.map(p => p.x)),
    minY: Math.min(...points.map(p => p.y)), maxY: Math.max(...points.map(p => p.y)),
  };
}

function unsupported(envelope: Envelope, ruleId: string) {
  return envelope.unsupported.find(condition => condition.ruleId === ruleId)?.reason;
}

describe('horizontal clipping and finite setbacks', () => {
  it('applies 3 m private setbacks, 2 m at the street edge and 3 m at an exclusion hole', () => {
    const input = fixture({
      parcel: { outer: box(0, 0, 48, 40), holes: [box(15, 15, 18, 18)] },
      frontageRoad: fixtureRoad({ farBoundary: missing, rowWidthM: missing }),
    });
    const envelope = buildEnvelope(normalized(input));
    const [slice] = envelope.slices;
    const { allowed } = slice!;
    expect(envelope.slices).toHaveLength(1);
    expect(bounds(allowed)).toEqual({ minX: 3.032, maxX: 44.968, minY: 2.032, maxY: 36.968 });
    expect(allowed[0]!.holes).toHaveLength(1);
    expect(signedArea(allowed[0]!.outer)).toBeGreaterThan(0);
    const holeArea = -signedArea(allowed[0]!.holes[0]!);
    const roundedSquare = (radius: number) => 9 + 12 * radius + Math.PI * radius ** 2;
    expect(holeArea).toBeGreaterThan(roundedSquare(3));
    expect(holeArea).toBeLessThan(roundedSquare(3.034));
    expect(envelope.exclusions.map(x => x.ruleId)).toEqual(['bma.private-side-openings', 'bma.clear-ring']);
  });

  it('splits a dumbbell at the narrow passage and preserves its disconnected lobes and hole', () => {
    const site = normalized(fixture({
      parcel: {
        outer: geoRing([[0, 0], [22, 0], [22, 8], [34, 8], [34, 0], [56, 0], [56, 20], [34, 20], [34, 12], [22, 12], [22, 20], [0, 20]]),
        holes: [box(8, 9, 10, 11)],
      },
      frontageRoad: missingRoad(),
    }));
    const [slice] = buildEnvelope(site).slices;
    expect(slice!.allowed).toHaveLength(2);
    expect(slice!.allowed.map(polygon => polygon.holes.length)).toEqual([1, 0]);
    expect(Math.max(...slice!.allowed[0]!.outer.map(p => p.x))).toBeLessThan(25);
    expect(Math.min(...slice!.allowed[1]!.outer.map(p => p.x))).toBeGreaterThan(31);
    expect(regionArea(slice!.allowed)).toBeLessThan(site.traceAreaM2);
  });

  it('emits an empty allowed region when the footprint cannot fit inside setbacks', () => {
    const tiny = normalized(fixture({ parcel: { outer: box(0, 0, 5, 5), holes: [] }, frontageRoad: missingRoad() }));
    const env = buildEnvelope(tiny);
    expect(env.slices.every(slice => slice.allowed.length === 0)).toBe(true);
    expect(env.areaUpperBoundM2).toEqual(exact(0));
  });

  it('applies the actual asymmetric centreline and both relevant width branches', () => {
    const front = fixtureRoad({
      centreline: known(segment(-15, -1.4, 65, -1.4), 'assumption'),
      rowWidthM: known({ min: 8, max: 12 }, 'assumption'),
      farBoundary: missing,
    });
    const envelope = buildEnvelope(normalized(fixture({ frontageRoad: front })));
    expect(bounds(envelope.slices[0]!.allowed).minY).toBeCloseTo(4.637, 2);
    expect(unsupported(envelope, 'bma.road-setback')).toMatch(/spans §50 branches/);
    expect(envelope.exclusions.some(x => x.ruleId === 'bma.road-setback')).toBe(true);
  });

  it('uses the supplied near ROW boundary and adverse width in the 10–20 m branch', () => {
    const front = fixtureRoad({
      nearBoundary: known(segment(-15, 1, 65, 1), 'assumption'),
      rowWidthM: known({ min: 10, max: 20 }, 'assumption'),
      centreline: missing, farBoundary: missing,
    });
    // Parcel y=1 forms the declared street edge. A 2 m ring is also reserved.
    const input = fixture({ frontageRoad: front, parcel: { outer: box(0, 1, 48, 40), holes: [] } });
    const envelope = buildEnvelope(normalized(input));
    expect(bounds(envelope.slices[0]!.allowed).minY).toBeGreaterThan(3.032);
    expect(bounds(envelope.slices[0]!.allowed).minY).toBeLessThan(3.05);
  });

  it.each([{ min: 5, max: 21 }, { min: 9, max: 21 }, { min: 15, max: 25 }])(
    'retains the 2 m adverse mid-band setback for ROW interval $min–$max m', row => {
      const front = fixtureRoad({
        nearBoundary: known(segment(-15, 1, 65, 1), 'primary'),
        centreline: known(segment(-15, -4.5, 65, -4.5), 'primary'),
        farBoundary: missing,
        rowWidthM: known(row, 'primary'),
      });
      const input = fixture({ frontageRoad: front, parcel: { outer: box(0, 1, 48, 40), holes: [] } });
      const env = buildEnvelope(normalized(input));
      // 20/10 = 2 m from the near boundary at y=1, plus the grid allowance.
      expect(bounds(env.slices[0]!.allowed).minY).toBeCloseTo(3.036, 3);
      for (const ruleId of ['bma.road-setback', 'mr55.road-setback']) {
        expect(unsupported(env, ruleId)).toContain('qualifying-10-20');
        expect(unsupported(env, ruleId)).toContain('qualifying-gt20');
      }
      if (row.min < 6) expect(unsupported(env, 'mr55.road-setback')).toContain('narrow-lt6');
    },
  );

  it('limits a known alignment to its finite perpendicular extent and reports lost coverage', () => {
    const input = fixture({
      frontageRoad: fixtureRoad({ farBoundary: known(segment(7, -8, 24, -8), 'assumption') }),
    });
    const env = buildEnvelope(normalized(input));
    for (const slice of env.slices) {
      const b = bounds(slice.allowed);
      expect(b.minX).toBeGreaterThan(7.03);
      expect(b.maxX).toBeLessThan(23.97);
      expect(b.maxX - b.minX).toBeGreaterThan(16.8);
    }
    expect(unsupported(env, 'bma.road-height')).toMatch(/outside the usable perpendicular extent/);
  });

  it('ends the street-edge treatment at the finite frontage and keeps private setbacks beyond it', () => {
    const front = fixtureRoad({
      nearBoundary: known(segment(10, 0, 38, 0), 'assumption'),
      rowWidthM: missing, farBoundary: missing,
    });
    const env = buildEnvelope(normalized(fixture({ frontageRoad: front })));
    const frontRing = env.slices[0]!.allowed[0]!.outer;
    expect(frontRing.some(p => p.y === 2.032 && p.x > 10 && p.x < 38)).toBe(true);
    expect(frontRing.some(p => p.y === 3.032 && p.x < 10)).toBe(true);
    expect(frontRing.some(p => p.y === 3.032 && p.x > 38)).toBe(true);
  });
});

describe('height bands and grade handling', () => {
  it('uses band tops and the adverse road datum to step the height envelope', () => {
    const input = fixture({
      frontageRoad: fixtureRoad({
        farBoundary: known(segment(65, -8, -15, -8), 'assumption'),
        roadDatumZ: known({ min: -0.5, max: 0.7 }, 'assumption'),
      }),
    });
    const env = buildEnvelope(normalized(input));
    expect(env.slices).toHaveLength(11);
    const elevations = [18, 20, 22];
    const minima = elevations.map(topZ => bounds(env.slices.find(slice => slice.topZ === topZ)!.allowed).minY);
    // Thresholds y=(z+0.5)/2 - 8, after which geometry adds an endpoint/grid allowance.
    expect(minima[0]).toBe(2.032);
    expect(minima[1]).toBeCloseTo(2.287, 2);
    expect(minima[2]).toBeCloseTo(3.287, 2);
    expect(env.exclusions.filter(x => x.ruleId === 'bma.road-height').map(x => x.baseZ)).toEqual([18, 20]);
    expect(env.computationalMarginM).toBeGreaterThan(0.032);
  });

  it('uses constructed ground for MR55 §44 when the road is above it', () => {
    const input = fixture({
      frontageRoad: fixtureRoad({
        farBoundary: known(segment(-15, -8, 65, -8), 'primary'),
        roadDatumZ: known({ min: 1.25, max: 3 }, 'primary'),
        publicStatus: known('public', 'primary'),
      }),
    });
    const env = buildEnvelope(normalized(input));
    const top = env.slices.at(-1)!;
    expect(top.topZ).toBe(22);
    // The 2:1 limit needs 11 m to the far boundary at y=-8, plus the grid allowance.
    expect(bounds(top.allowed).minY).toBeCloseTo(3.036, 3);
    expect(env.exclusions.filter(x => x.ruleId === 'mr55.road-height').map(x => x.baseZ)).toEqual([18, 20]);
    expect(unsupported(env, 'mr55.road-height')).toBeUndefined();
  });

  it('uses the inward side south of the road and is invariant to alignment order', () => {
    const input = fixture({
      parcel: { outer: box(0, -40, 48, 0), holes: [] },
      frontageRoad: fixtureRoad({
        farBoundary: known(segment(-15, 8, 65, 8), 'assumption'),
        centreline: known(segment(-15, 4.5, 65, 4.5), 'assumption'),
      }),
    });
    const env = buildEnvelope(normalized(input));
    const flipped = buildEnvelope(normalized({
      ...input, frontageRoad: { ...input.frontageRoad, farBoundary: known(segment(65, 8, -15, 8), 'assumption') },
    }));
    expect(bounds(env.slices.at(-1)!.allowed).maxY).toBeCloseTo(-3.287, 2);
    expect(flipped).toEqual(env);
  });

  it('keeps unknown or unverified alignments unsupported with no carriageway fallback', () => {
    const input = fixture({
      frontageRoad: fixtureRoad({
        centreline: missing, nearBoundary: missing, farBoundary: known(segment(-15, -8, 65, -8), 'unverified'),
      }),
    });
    const env = buildEnvelope(normalized(input));
    expect(unsupported(env, 'bma.road-setback')).toContain('Unavailable');
    expect(unsupported(env, 'bma.road-height')).toContain('unverified');
    expect(unsupported(env, 'mr55.road-setback')).toContain('Unavailable');
    expect(unsupported(env, 'mr55.road-height')).toContain('unverified');
    expect(env.exclusions.some(x => x.ruleId === 'bma.road-height' || x.ruleId === 'bma.road-setback')).toBe(false);
    expect(bounds(env.slices[0]!.allowed).minY).toBe(3.032);
  });

  it('discloses the unresolved two-road and corner cases', () => {
    const env = buildEnvelope(normalized(fixture({ additionalRoadFrontage: known('present', 'illustrative') })));
    expect(unsupported(env, 'bma.corner-chamfer')).toContain('Corner geometry');
    expect(unsupported(env, 'mr55.road-height')).toContain('§§45–46');
    expect(unsupported(env, 'mr55.road-setback')).toContain('each applicable frontage');
  });

  it('reports a line that crosses the parcel or contradicts the near legal boundary', () => {
    const crossing = fixture({ frontageRoad: fixtureRoad({ farBoundary: known(segment(-15, 12, 65, 12), 'assumption') }) });
    expect(unsupported(buildEnvelope(normalized(crossing)), 'bma.road-height')).toMatch(/single inward side/);
    const contradiction = fixture({ frontageRoad: fixtureRoad({
      nearBoundary: known(segment(-15, -5, 65, -5), 'assumption'),
      farBoundary: known(segment(-15, -4, 65, -4), 'assumption'),
    }) });
    expect(unsupported(buildEnvelope(normalized(contradiction)), 'bma.road-height')).toMatch(/disagrees/);
  });

  it('uses the adverse CAAT cap when available and keeps unmodeled evidence visible', () => {
    const input = fixture();
    const capped = normalized({ ...input, overlays: { ...input.overlays, caatMaxHeightM: known({ min: 7.25, max: 9 }, 'assumption') } });
    const env = buildEnvelope(capped);
    expect(env.slices.map(slice => slice.topZ)).toEqual([2, 4, 6, 7.25]);
    expect(env.exclusions.find(x => x.ruleId === 'overlay.caat-height')).toMatchObject({ baseZ: 7.25, topZ: 22 });
    expect(env.unsupported.map(x => x.ruleId)).toEqual(expect.arrayContaining([
      'overlay.caat-height', 'plan.transport-reservation', 'bma.roadside-access',
      'mr55.road-height', 'mr55.road-setback',
    ]));
    expect(unsupported(env, 'mr55.open-space-largest-floor')).toBeUndefined();
    expect(unsupported(env, 'mr55.road-height')).toContain('graded');
    expect(unsupported(env, 'mr55.road-setback')).toContain('spans MR55 §41 branches');
  });

  it('bounds adverse FAR and land open area separately', () => {
    const site = normalized(fixture({
      parcel: { outer: box(0, 0, 40, 30), holes: [] }, frontageRoad: missingRoad(),
      deedAreaM2: known({ min: 50, max: 1600 }, 'assumption'),
    }));
    const env = buildEnvelope(site);
    // FAR adverse = 500. Favorable FAR and land-open endpoints are loose.
    // The seven 3 m plates each have (40 - 6.064) × (30 - 6.064) m².
    expect(env.areaUpperBoundM2.min).toBe(500);
    expect(env.areaUpperBoundM2.max).toBeCloseTo(7 * (40 - 6.064) * (30 - 6.064), 6);
  });
});

describe('documented frontage prerequisites', () => {
  const input = documentedFixture({
    rowWidthM: known(exact(8), 'primary'),
    centreline: known(segment(-10, -4, 70, -4), 'primary'),
    farBoundary: known(segment(-10, -8, 70, -8), 'primary'),
  });
  const base = normalized(input);

  it.each([
    [missing, /unavailable/i],
    [known(segment(-10, -20, 70, -20), 'unverified'), /does not authenticate/],
    [known(segment(-10, 0.001, 70, 0.001), 'primary'), /single inward side/],
    [known(segment(30, 0, 30.1, 0), 'primary'), /too short/],
  ] as const)('withholds both road references when near frontage is unusable (%#)', (nearBoundary, reason) => {
    const site = normalized({ ...input, frontageRoad: { ...input.frontageRoad, nearBoundary } });
    const envelope = buildEnvelope(site);
    expect(envelope.slices).toHaveLength(1);
    for (const id of ['bma.road-height', 'mr55.road-height', 'bma.road-setback', 'mr55.road-setback', 'mr33.frontage-and-route']) {
      expect(unsupported(envelope, id)).toMatch(reason);
    }
    expect(envelope.exclusions.map(exclusion => exclusion.ruleId)).toEqual(['bma.private-side-openings']);
    expect(bounds(envelope.slices[0]!.allowed).minY).toBe(3.032);
  });

  it('withholds contradictory projected near evidence and models valid partial coverage', () => {
    const changed = { ...base, road: { ...base.road, nearBoundary: known({ a: { x: 10, y: 0 }, b: { x: 50, y: 0 } }, 'primary') } };
    expect(unsupported(buildEnvelope(changed), 'bma.road-height')).toMatch(/evidence disagree/);
    const partial = normalized(documentedFixture({ nearBoundary: known(segment(10, 0, 50, 0), 'primary') }));
    const envelope = buildEnvelope(partial);
    expect(envelope.slices.length).toBeGreaterThan(1);
    expect(unsupported(envelope, 'bma.road-setback')).toMatch(/outside the usable perpendicular extent/);
  });
});

it('matches rectangular setbacks and does not expand material in 150 seeded cases', () => {
  fc.assert(fc.property(
    fc.integer({ min: -950, max: 850 }), fc.integer({ min: -950, max: 850 }),
    fc.integer({ min: 2, max: 140 }), fc.integer({ min: 2, max: 140 }),
    (x, y, w, h) => {
      const site = normalized(fixture({
        parcel: { outer: box(x, y, x + w, y + h), holes: [] },
        frontageRoad: missingRoad(),
      }));
      const [slice] = buildEnvelope(site).slices;
      const inset = 3.032;
      const independentArea = Math.max(0, w - 2 * inset) * Math.max(0, h - 2 * inset);
      expect(regionArea(slice!.allowed)).toBeCloseTo(independentArea, 6);
      if (independentArea) {
        const b = bounds(slice!.allowed);
        expect(b.minX).toBeCloseTo(x + inset, 6);
        expect(b.maxX).toBeCloseTo(x + w - inset, 6);
        expect(b.minY).toBeCloseTo(y + inset, 6);
        expect(b.maxY).toBeCloseTo(y + h - inset, 6);
      }
    },
  ), { seed: 72027, numRuns: 150 });
});
