import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkConcept } from '../../src/checker';
import { areaBounds } from '../../src/checker/exact';
import { readRegion, relate } from '../../src/checker/geometry';
import { exact, type Concept, type Evidenced, type NormalizedSite, type XY, type XYPolygon, type XYSegment } from '../../src/contracts';
import { exclusion, illustrative, line, makeConcept, makeSite, nestedBuilding, rectangle, singleStorey } from './fixtures';

type Transform = (p: XY) => XY;

function mapPolygon(p: XYPolygon, transform: Transform): XYPolygon {
  return { outer: p.outer.map(transform), holes: p.holes.map((hole) => hole.map(transform)) };
}

function mapSite(s: NormalizedSite, transform: Transform): NormalizedSite {
  const mapLine = (e: Evidenced<XYSegment>) =>
    e.state === 'unknown' ? e : { ...e, value: { a: transform(e.value.a), b: transform(e.value.b) } };
  return {
    ...s, parcel: mapPolygon(s.parcel, transform),
    road: {
      ...s.road, nearBoundary: mapLine(s.road.nearBoundary), farBoundary: mapLine(s.road.farBoundary),
      centreline: mapLine(s.road.centreline),
    },
  };
}

function mapConcept(c: Concept, transform: Transform): Concept {
  const region = (polys: readonly XYPolygon[]) => polys.map((p) => mapPolygon(p, transform));
  return {
    ...c,
    buildings: c.buildings.map((b) => ({
      ...b, floors: b.floors.map((f) => ({ ...f, outline: region(f.outline) })),
      masses: b.masses.map((m) => ({ ...m, footprint: region(m.footprint) })),
    })),
    ground: {
      planting: region(c.ground.planting), hardscape: region(c.ground.hardscape),
      access: c.ground.access.map((a) => ({ ...a, region: region(a.region) })),
    },
  };
}

function quarterTurn(turns: number, dx: number, dy: number): Transform {
  return ({ x, y }) => {
    const rotations = [{ x, y }, { x: -y, y: x }, { x: -x, y: -y }, { x: y, y: -x }];
    const q = rotations[turns]!;
    return { x: q.x + dx, y: q.y + dy };
  };
}

function widerSite(parcel: XYPolygon, area: number, frontageLength: number): NormalizedSite {
  const site = makeSite(parcel, area);
  return {
    ...site, input: { ...site.input, frontageLengthM: illustrative(exact(frontageLength)) },
    road: {
      ...site.road, nearBoundary: illustrative(line(0, -10, 105)), farBoundary: illustrative(line(-12, -10, 105)),
      centreline: illustrative(line(-5, -10, 105)),
    },
  };
}

describe('independent seeded checker properties', () => {
  it('uses perpendicular, signed distance on an oblique legal ROW and keeps the oblique façade unresolved', () => {
    const site = makeSite();
    // (3x − 4y, 4x + 3y) is a rotation followed by a factor of five.
    // Areas multiply by 25 and distances by five. The parapet is 21 × 5 m
    // from the far alignment, giving a limit of -1 + 2 × 105 = 209 m.
    const t: Transform = ({ x, y }) => ({ x: 3 * x - 4 * y, y: 4 * x + 3 * y });
    const c = makeConcept(site);
    const transformedConcept = mapConcept({
      ...c, producerSummary: { countedAreaM2: 852 * 25, roofedProjectionM2: 400 * 25, plantingM2: 1420 * 25 },
    }, t);
    const rowWidthM = illustrative(exact(60));
    const transformedSite = mapSite({
      ...site, traceAreaM2: 2975 * 25, siteAreaM2: exact(2975 * 25),
      input: {
        ...site.input, deedAreaM2: illustrative(exact(2975 * 25)), frontageLengthM: illustrative(exact(300)),
        frontageRoad: { ...site.input.frontageRoad, rowWidthM, connectingRoute: illustrative({ minContinuousRowM: 60 }) },
      },
      road: { ...site.road, rowWidthM },
    }, t);
    const report = checkConcept(transformedSite, transformedConcept);
    // Below the parapet, the larger ground footprint controls the smallest
    // margin: -1 + 2 × (6 + 12) × 5 − 4 = 175 m.
    expect(report.results.find((r) => r.ruleId === 'bma.road-height')).toMatchObject({
      status: 'pass', actual: exact(4), limit: exact(179), margin: 175,
    });
    expect(report.results.find((r) => r.ruleId === 'bma.road-setback')).toMatchObject({ status: 'pass', actual: exact(30) });
    expect(report.results.find((r) => r.ruleId === 'bma.roadside-access')?.status).toBe('unknown');
  });

  it('agrees with products for a family of nested rectangles after quarter turns and large translations', () => {
    const cases = fc.record({
      width: fc.integer({ min: 16, max: 32 }),
      depth: fc.integer({ min: 14, max: 30 }),
      front: fc.integer({ min: 6, max: 12 }),
      inset: fc.integer({ min: 1, max: 3 }),
      turns: fc.integer({ min: 0, max: 3 }),
      dx: fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }),
      dy: fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }),
    });
    fc.assert(fc.property(cases, ({ width, depth, front, inset, turns, dx, dy }) => {
      const site = widerSite({ ...rectangle(0, 0, 90, 80), holes: [exclusion(75, 65, 80, 70)] }, 7175, 90);
      const plates = [0, inset, 2 * inset].map((step) =>
        rectangle(24 + step, front + step, 24 + width - step, front + depth - step),
      );
      const b = nestedBuilding();
      const counted = width * depth + (width - 2 * inset) * (depth - 2 * inset) +
        (width - 4 * inset) * (depth - 4 * inset);
      const roofed = width * depth;
      const c: Concept = {
        ...makeConcept(site),
        buildings: [{
          ...b, floors: b.floors.map((f, i) => ({ ...f, outline: [plates[i]!] })),
          masses: b.masses.map((m, i) => ({ ...m, footprint: [plates[Math.min(i, 2)]!] })),
        }],
        ground: { planting: [rectangle(0, 0, 22, 80), rectangle(57, 0, 90, 64)], hardscape: [], access: [] },
        // Parcel = 90 × 80 − 25, planting = 22 × 80 + 33 × 64.
        producerSummary: { countedAreaM2: counted, roofedProjectionM2: roofed, plantingM2: 3872 },
      };
      const t = quarterTurn(turns, dx, dy);
      const report = checkConcept(mapSite(site, t), mapConcept(c, t));
      expect(report.overall).toMatchObject({ status: 'conditional', modeledChecksPass: true, failing: [] });
      expect(report.results.find((r) => r.ruleId === 'c5.far')?.actual).toEqual(exact(counted));
      expect(report.results.find((r) => r.ruleId === 'c5.osr')?.actual).toEqual(exact(7175 - roofed));
      expect(report.results.find((r) => r.ruleId === 'c5.planting')?.actual).toEqual(exact(3872));
      expect(report.results.find((r) => r.ruleId === 'bma.clear-ring')?.actual).toEqual(exact(front));
    }), { seed: 247_061, numRuns: 64 });
  });

  it('detects variable swallowed holes and concave crossings even after translating the coordinates', () => {
    const cases = fc.record({
      holeX: fc.integer({ min: 16, max: 29 }), holeY: fc.integer({ min: 7, max: 20 }),
      notchX: fc.integer({ min: 20, max: 29 }), notchBottom: fc.integer({ min: 7, max: 25 }),
      width: fc.integer({ min: 1, max: 4 }), height: fc.integer({ min: 1, max: 4 }),
      dx: fc.integer({ min: -10_000_000, max: 10_000_000 }),
    });
    fc.assert(fc.property(cases, ({ holeX, holeY, notchX, notchBottom, width, height, dx }) => {
      const hole = makeSite({
        ...rectangle(0, 0, 60, 50), holes: [exclusion(holeX, holeY, holeX + width, holeY + height)],
      }, 3000 - width * height);
      const notchRight = notchX + width;
      const notch = makeSite({
        holes: [],
        outer: [
          { x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 50 }, { x: notchRight, y: 50 },
          { x: notchRight, y: notchBottom }, { x: notchX, y: notchBottom }, { x: notchX, y: 50 }, { x: 0, y: 50 },
        ],
      }, 3000 - width * (50 - notchBottom));
      const t = quarterTurn(1, dx, -100_000_000);
      for (const site of [hole, notch]) {
        const report = checkConcept(mapSite(site, t), mapConcept(makeConcept(site), t));
        expect(report.overall).toMatchObject({ status: 'fail', failing: ['bma.clear-ring'] });
        expect(report.results[0]?.reasons.join(' ')).toMatch(/leaves the parcel or covers land inside an exclusion hole/);
      }
    }), { seed: 590_433, numRuns: 64 });
  });

  it('distinguishes positive overlap from touching and recovers disjoint roof areas', () => {
    const offset = fc.oneof(fc.constant(20), fc.integer({ min: 0, max: 30 }));
    fc.assert(fc.property(offset, offset, (dx, dy) => {
      const site = widerSite(rectangle(0, 0, 92, 60), 5520, 92);
      const first = singleStorey(rectangle(15, 6, 35, 26), 7, 'A');
      const second = singleStorey(rectangle(15 + dx, 6 + dy, 35 + dx, 26 + dy), 7, 'B');
      const intersection = Math.max(0, 20 - dx) * Math.max(0, 20 - dy);
      const roof = 800 - intersection;
      const concept: Concept = {
        ...makeConcept(site), buildings: [first, second],
        ground: { planting: [rectangle(0, 0, 14, 60), rectangle(66, 0, 92, 60)], hardscape: [], access: [] },
        producerSummary: { countedAreaM2: 800, roofedProjectionM2: roof, plantingM2: 2400 },
      };
      const report = checkConcept(site, concept);
      if (intersection > 0) {
        expect(report.overall).toMatchObject({ status: 'fail', failing: ['mr55.building-separation'] });
      } else {
        expect(report.overall).toMatchObject({ status: 'conditional', failing: [], modeledChecksPass: false });
        expect(report.results.find((r) => r.ruleId === 'mr55.building-separation')?.status).toBe('unknown');
        expect(report.results.find((r) => r.ruleId === 'c5.osr')?.actual).toEqual(exact(5520 - 800));
      }
    }), { seed: 880_249, numRuns: 96 });
  });
});

interface CellShape {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly hole: boolean;
}

function cells(s: CellShape): Set<string> {
  const result = new Set<string>();
  for (let x = 0; x < s.width; x++) {
    for (let y = 0; y < s.height; y++) {
      if (s.hole && x > 0 && x < s.width - 1 && y > 0 && y < s.height - 1) continue;
      result.add(`${x + s.x},${y + s.y}`);
    }
  }
  return result;
}

function cellPolygon(s: CellShape): XYPolygon {
  return {
    ...rectangle(s.x, s.y, s.x + s.width, s.y + s.height),
    holes: s.hole ? [exclusion(s.x + 1, s.y + 1, s.x + s.width - 1, s.y + s.height - 1)] : [],
  };
}

it('agrees with an independent unit-cell oracle for integer rectangles with courtyards', () => {
  // For these orthogonal shapes, every integer unit cell is wholly inside or
  // wholly outside. Cell sets give exact area, containment and interior overlap.
  const shapes = fc.record({
    x: fc.integer({ min: -8, max: 8 }),
    y: fc.integer({ min: -8, max: 8 }),
    width: fc.integer({ min: 3, max: 14 }),
    height: fc.integer({ min: 3, max: 14 }),
    hole: fc.boolean(),
  });
  fc.assert(fc.property(shapes, shapes, (shapeA, shapeB) => {
    const a = readRegion([cellPolygon(shapeA)], 'A')[0]!;
    const b = readRegion([cellPolygon(shapeB)], 'B')[0]!;
    const ca = [...cells(shapeA)];
    const cb = cells(shapeB);
    expect(areaBounds(a.area2)).toEqual(exact(ca.length));
    expect(areaBounds(b.area2)).toEqual(exact(cb.size));
    const cellOverlap = ca.filter((c) => cb.has(c)).length;
    expect(relate(a, b)).toMatchObject({
      aWithinB: cellOverlap === ca.length,
      bWithinA: cellOverlap === cb.size,
      overlap: cellOverlap > 0,
    });
  }), { seed: 170_012, numRuns: 192 });
});
