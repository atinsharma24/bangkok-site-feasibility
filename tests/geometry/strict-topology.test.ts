import { ClipType, type Path64 } from 'clipper2-ts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { clipRegion, hasStrictTopology } from '../../src/geometry/regions';
import {
  hasSelfIntersection, rectangle, ringsOverlap, signedArea2, strictlyEncloses,
  type PolygonMm,
} from '../../src/geometry/topology';

function bruteForceStrictTopology({ outer, holes }: PolygonMm): boolean {
  const isSimple = (ring: Path64) => ring.length >= 3 && signedArea2(ring) !== 0n && !hasSelfIntersection(ring);
  return isSimple(outer) && holes.every((hole, index) => (
    isSimple(hole) && strictlyEncloses(outer, hole)
      && holes.slice(0, index).every(other => !ringsOverlap(hole, other))
  ));
}

function ring(...points: (readonly [number, number])[]): Path64 {
  return points.map(([x, y]) => ({ x, y }));
}

function box(minX: number, minY: number, maxX: number, maxY: number): Path64 {
  return rectangle({ minX, minY, maxX, maxY });
}

function expectTopology(polygon: PolygonMm, expected: boolean, context?: string): boolean {
  const reference = bruteForceStrictTopology(polygon);
  expect(reference, context).toBe(expected);
  expect(hasStrictTopology(polygon.outer, polygon.holes), context).toBe(reference);
  return reference;
}

const shell = box(0, 0, 40, 40);
const firstHole = box(10, 10, 14, 14);
const nestedHole = box(11, 11, 13, 13);

describe('strict topology against brute-force predicates', () => {
  it.each([
    { name: 'simple shell', outer: shell, holes: [], valid: true },
    { name: 'fewer than three vertices', outer: ring([0, 0], [1, 0]), holes: [], valid: false },
    { name: 'zero signed area', outer: ring([0, 0], [1, 0], [2, 0]), holes: [], valid: false },
    { name: 'zero edge across closure', outer: [...shell, shell[0]!], holes: [], valid: false },
    { name: 'zero edge in a hole', outer: shell, holes: [[firstHole[0]!, ...firstHole]], valid: false },
    { name: 'adjacent backtracking', outer: ring([0, 0], [30, 0], [10, 0], [30, 30], [0, 30]), holes: [], valid: false },
    { name: 'straight continuation', outer: ring([0, 0], [10, 0], [30, 0], [30, 30], [0, 30]), holes: [], valid: true },
    { name: 'nonzero-area self-crossing', outer: ring([0, 0], [40, 40], [0, 40], [30, 0]), holes: [], valid: false },
    { name: 'disjoint interior holes', outer: shell, holes: [firstHole, box(20, 20, 30, 30)], valid: true },
    { name: 'disjoint exterior ring', outer: shell, holes: [box(50, 10, 60, 20)], valid: false },
    { name: 'crossing the shell from inside', outer: shell, holes: [ring([34, 10], [44, 10], [44, 20], [34, 20])], valid: false },
    { name: 'crossing holes', outer: shell, holes: [firstHole, box(12, 12, 18, 18)], valid: false },
    { name: 'holes with collinear edge overlap', outer: shell, holes: [firstHole, box(14, 12, 18, 16)], valid: false },
    { name: 'nested holes', outer: shell, holes: [firstHole, nestedHole], valid: false },
    { name: 'nested holes in reverse order', outer: shell, holes: [nestedHole, firstHole], valid: false },
  ])('$name', ({ outer, holes, valid }) => {
    expectTopology({ outer, holes }, valid);
  });

  // Each tip meets the opposing edge or ring at equal bounds on exactly one axis.
  // Rejecting equality during pruning would miss the contact and accept the polygon.
  it.each(['x', 'y'] as const)('rejects exact %s-bound contact and accepts a 1 mm gap', axis => {
    const align = (path: Path64) => axis === 'x' ? path : path.map(({ x, y }) => ({ x: y, y: x }));
    for (const gap of [0, 1]) {
      // Start with the side edge so it precedes the notch tip edges at equal minX.
      const notched = ring([0, 40], [0, 0], [40, 0], [40, 10], [gap, 20], [40, 30], [40, 40]);
      expectTopology({ outer: align(notched), holes: [] }, gap === 1, `shell self-contact, gap ${gap}`);

      const nearShell = ring([6, 8], [gap, 12], [6, 16], [9, 12]);
      expectTopology({ outer: shell, holes: [align(nearShell)] }, gap === 1, `shell and hole, gap ${gap}`);

      const left = align(ring([8, 20], [12, 16], [16, 20], [12, 24]));
      const right = align(ring([16 + gap, 20], [20 + gap, 16], [24 + gap, 20], [20 + gap, 24]));
      // Both encounter orders exercise expiry and early termination in the x sweep.
      expectTopology({ outer: shell, holes: [left, right] }, gap === 1, `left hole first, gap ${gap}`);
      expectTopology({ outer: shell, holes: [right, left] }, gap === 1, `right hole first, gap ${gap}`);
    }
  });

  it('agrees on 768 distinct seeded integer polygons', () => {
    const seed = 72028;
    const inputs = fc.sample(fc.record({
      bottomHeights: fc.array(fc.integer({ min: -2000, max: 0 }), { minLength: 4, maxLength: 16 }),
      notchLeft: fc.integer({ min: 12000, max: 18000 }),
      notchRight: fc.integer({ min: 31000, max: 38000 }),
      notchBottom: fc.integer({ min: 16000, max: 22000 }),
      holeX: fc.integer({ min: 2000, max: 7000 }),
      gap: fc.integer({ min: 1, max: 600 }),
      crossingX: fc.integer({ min: 20000, max: 39000 }),
      translateX: fc.integer({ min: -800000, max: 800000 }),
      translateY: fc.integer({ min: -800000, max: 800000 }),
      shear: fc.integer({ min: -2, max: 2 }),
      swapAxes: fc.boolean(),
      reverse: fc.boolean(),
      start: fc.nat({ max: 20 }),
    }), { seed, numRuns: 128 });
    const distinct = new Set<string>();
    let valid = 0;
    const total = 768;

    for (const [index, input] of inputs.entries()) {
      const { notchLeft, notchRight, notchBottom, holeX, gap, crossingX } = input;
      const boundary = [
        { x: 0, y: 0 },
        ...input.bottomHeights.map((y, column) => ({ x: (column + 1) * 2000, y })),
        ...ring([50000, 0], [50000, 40000], [notchRight, 40000], [notchRight, notchBottom],
          [notchLeft, notchBottom], [notchLeft, 40000], [0, 40000]),
      ];
      const first = box(holeX, 2000, holeX + 4000, 7000);
      const second = ring([holeX + 4000 + gap, 4000], [holeX + 8500 + gap, 5500], [holeX + 5000 + gap, 10000]);
      const transform = (path: Path64) => {
        // This integer affine transform stays inside the production grid guard.
        const points = path.map(({ x, y }) => {
          const sheared = x + input.shear * y;
          return input.swapAxes
            ? { x: y + input.translateX, y: sheared + input.translateY }
            : { x: sheared + input.translateX, y: y + input.translateY };
        });
        if (input.reverse) points.reverse();
        const start = input.start % points.length;
        return [...points.slice(start), ...points.slice(0, start)];
      };
      const cases = [
        { name: 'concave shell', outer: boundary, holes: [], valid: true },
        { name: 'three separate holes', outer: boundary, holes: [first, second, box(42000, 24000, 48000, 31000)], valid: true },
        { name: 'hole 1 mm below notch', outer: boundary, holes: [box(7000, notchBottom - 3000, 43000, notchBottom - 1)], valid: true },
        { name: 'hole across notch with all corners inside', outer: boundary, holes: [box(7000, notchBottom + 2000, 43000, notchBottom + 4000)], valid: false },
        { name: 'intersecting interior holes', outer: boundary, holes: [first, box(holeX + 2000, 4500, holeX + 6500, 9000)], valid: false },
        { name: 'crossed shell', outer: ring([0, 0], [40000, 40000], [0, 40000], [crossingX, 0]), holes: [], valid: false },
      ];
      for (const { name, outer, holes, valid: expected } of cases) {
        const transformedHoles = holes.map(transform);
        if (input.reverse) transformedHoles.reverse();
        const polygon = { outer: transform(outer), holes: transformedHoles };
        distinct.add(JSON.stringify(polygon));
        valid += Number(expectTopology(polygon, expected, `seed ${seed}, sample ${index}: ${name}`));
      }
    }

    expect(distinct.size).toBe(total);
    expect(valid).toBe(384);
    expect(total - valid).toBe(384);
  });
});

describe('clipping an island inside an exclusion', () => {
  const outer = box(0, 0, 200, 200);
  const exclusion = box(40, 40, 160, 160);
  const island = box(80, 80, 120, 120);
  const courtyard = ring([40, 40], [40, 160], [160, 160], [160, 40]);
  const solid = (path: Path64): PolygonMm => ({ outer: path, holes: [] });

  it('preserves the island as a separate component through difference and intersection', () => {
    const cut = clipRegion(ClipType.Difference, [solid(outer)], [{ outer: exclusion, holes: [[...island].reverse()] }]);
    expect(cut).toEqual({ polygons: [{ outer, holes: [courtyard] }, solid(island)], discarded: false });

    const window = box(20, 20, 180, 180);
    const clipped = clipRegion(ClipType.Intersection, cut.polygons, [solid(window)]);
    expect(clipped).toEqual({ polygons: [{ outer: window, holes: [courtyard] }, solid(island)], discarded: false });
    for (const polygon of [...cut.polygons, ...clipped.polygons]) expectTopology(polygon, true);
  });

  it.each([0, 1])('preserves the island with a shell-to-exclusion gap of %i mm', gap => {
    const mask = ring([100, gap], [150, 100], [50, 100]);
    const islandInsideMask = box(90, 55, 110, 75);
    const parent = { outer, holes: [ring([50, 100], [150, 100], [100, gap])] };
    expectTopology(parent, gap === 1);
    expectTopology(solid(islandInsideMask), true);
    const clipped = clipRegion(ClipType.Difference, [solid(outer)], [
      { outer: mask, holes: [[...islandInsideMask].reverse()] },
    ]);
    expect(clipped).toEqual({
      polygons: gap === 0 ? [solid(islandInsideMask)] : [parent, solid(islandInsideMask)],
      discarded: gap === 0,
    });
  });
});
