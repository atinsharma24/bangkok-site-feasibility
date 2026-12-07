import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Concept, Envelope } from '../../src/contracts/concept';
import type { XY, XYMultiPolygon, XYRing } from '../../src/contracts/coords';
import { known } from '../../src/contracts/evidence';
import type { NormalizedSite } from '../../src/contracts/site';
import { validateConceptStructure, validateXYPolygon } from '../../src/contracts/validation';
import { generateConcepts } from '../../src/designs';
import { buildEnvelope } from '../../src/geometry';
import { box, fixture, fixtureRoad, geoRing, normalized, signedArea } from '../geometry/fixtures';

function area(region: XYMultiPolygon): number {
  return region.reduce((sum, polygon) => sum + signedArea(polygon.outer)
    + polygon.holes.reduce((sub, hole) => sub + signedArea(hole), 0), 0);
}

function insideRing(p: XY, ring: XYRing): boolean {
  let count = 0;
  for (const [i, a] of ring.entries()) {
    const b = ring[(i + 1) % ring.length]!;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + (p.y - a.y) / (b.y - a.y) * (b.x - a.x)) count++;
  }
  return count % 2 === 1;
}

function inside(p: XY, polygons: XYMultiPolygon): boolean {
  return polygons.some(polygon => insideRing(p, polygon.outer) && !polygon.holes.some(hole => insideRing(p, hole)));
}

function ringBox(ring: XYRing) {
  return {
    left: Math.min(...ring.map(p => p.x)), right: Math.max(...ring.map(p => p.x)),
    bottom: Math.min(...ring.map(p => p.y)), top: Math.max(...ring.map(p => p.y)),
  };
}

/** Independent area oracle for an axis-aligned proposed plate and rectangular exclusions. */
function outsideBoxArea(proposal: XYRing, parcel: NormalizedSite['parcel']): number {
  const p = ringBox(proposal);
  const overlap = (lo: number, hi: number, a: number, b: number) => Math.max(0, Math.min(hi, b) - Math.max(lo, a));
  const intersection = (ring: XYRing) => {
    const q = ringBox(ring);
    return overlap(p.left, p.right, q.left, q.right) * overlap(p.bottom, p.top, q.bottom, q.top);
  };
  return signedArea(proposal) - intersection(parcel.outer) + parcel.holes.reduce((sum, hole) => sum + intersection(hole), 0);
}

function verifyConcept(concept: Concept, site: NormalizedSite, envelope: Envelope): void {
  expect(concept).toMatchObject({ revision: site.revision, inputHash: site.inputHash, use: site.input.use });
  expect(validateConceptStructure(concept)).toEqual([]);
  expect(concept.buildings).toHaveLength(1);
  const b = concept.buildings[0]!;
  expect(b.floors).toHaveLength(b.storeys);
  expect(b.masses.filter(m => m.kind === 'occupied')).toHaveLength(b.storeys);
  for (const [i, floor] of b.floors.entries()) {
    const mass = b.masses[i]!;
    expect(floor).toMatchObject({ level: i, counted: true, use: site.input.use, floorZ: mass.baseZ });
    expect(mass.footprint).toEqual(floor.outline);
    expect(mass.topZ).toBe(b.floors[i + 1]?.floorZ ?? b.roofDeckZ);
  }
  expect(b.highestZ).toBe(Math.max(...b.masses.map(m => m.topZ)));
  expect(b.highestZ).toBeGreaterThan(b.roofDeckZ);
  expect(b.roofDeckZ).toBeLessThan(23);
  for (const mass of b.masses) {
    const slices = envelope.slices.filter(slice => mass.topZ > slice.baseZ && mass.baseZ < slice.topZ);
    expect(slices.at(-1)!.topZ).toBeGreaterThanOrEqual(mass.topZ);
    for (const slice of slices) {
      // Portioned footprint edges and every corner must occupy the band,
      // including when the same solid spans two envelope slices.
      for (const polygon of mass.footprint) {
        for (const [i, a] of polygon.outer.entries()) {
          const q = polygon.outer[(i + 1) % polygon.outer.length]!;
          expect(inside(a, slice.allowed)).toBe(true);
          expect(inside({ x: 0.5 * (a.x + q.x), y: 0.5 * (a.y + q.y) }, slice.allowed)).toBe(true);
        }
      }
    }
  }

  const gfa = b.floors.reduce((sum, floor) => sum + area(floor.outline), 0);
  const roofed = area(b.floors[0]!.outline);
  const open = site.traceAreaM2 - roofed;
  const hardscape = area(concept.ground.hardscape);
  const planting = area(concept.ground.planting);
  expect(gfa).toBeCloseTo(concept.producerSummary.countedAreaM2, 8);
  expect(roofed).toBeCloseTo(concept.producerSummary.roofedProjectionM2, 8);
  expect(planting).toBeCloseTo(concept.producerSummary.plantingM2, 8);
  expect(planting + hardscape).toBeCloseTo(open, 8);
  expect(concept.ground.access).toEqual([]);
  for (const ground of [...concept.ground.planting, ...concept.ground.hardscape]) {
    expect(validateXYPolygon(ground, 'ground')).toEqual([]);
  }
  expect(gfa).toBeLessThan(10_000);
  expect(gfa).toBeLessThanOrEqual(envelope.areaUpperBoundM2.min);
  expect(gfa).toBeLessThanOrEqual(10 * site.siteAreaM2.min);
  expect(open).toBeGreaterThan(0.03 * gfa);
  expect(open).toBeGreaterThan((site.input.use === 'condo' ? 0.30 : 0.10) * site.siteAreaM2.max);
  expect(planting).toBeGreaterThan(open / 2);
}

describe('deterministic concepts', () => {
  it.each(['condo', 'office'] as const)('generates a broad lower and narrower multilevel stepped %s', use => {
    const site = normalized(fixture({ use }));
    const envelope = buildEnvelope(site);
    const concepts = generateConcepts(site, envelope);
    expect(concepts.map(c => c.kind)).toEqual(['broad-lower-block', 'stepped-block']);
    expect(generateConcepts(site, buildEnvelope(site))).toEqual(concepts);

    const [broad, stepped] = concepts;
    const low = broad!.buildings[0]!;
    const tall = stepped!.buildings[0]!;
    expect(low.storeys).toBe(3);
    expect(tall.storeys).toBe(5);
    expect(tall.roofDeckZ).toBeGreaterThan(low.roofDeckZ);
    expect(stepped!.producerSummary.roofedProjectionM2).toBeLessThan(broad!.producerSummary.roofedProjectionM2);
    expect(stepped!.producerSummary.countedAreaM2).toBeLessThan(broad!.producerSummary.countedAreaM2);
    expect(low.floors.every(floor => area(floor.outline) === area(low.floors[0]!.outline))).toBe(true);
    expect(area(tall.floors[2]!.outline)).toBeLessThan(area(tall.floors[0]!.outline));
    expect(tall.masses.filter(m => m.kind === 'parapet')).toHaveLength(2);

    for (const concept of concepts) verifyConcept(concept, site, envelope);
  });

  it('places ground uses and roofed footprints without positive overlap on a concave parcel with a hole', () => {
    const site = normalized(fixture({
      parcel: {
        outer: geoRing([[0, 0], [48, 0], [48, 37], [31, 37], [31, 22], [24, 22], [24, 37], [0, 37]]),
        holes: [box(10, 15, 14, 19)],
      },
    }));
    const envelope = buildEnvelope(site);
    const concepts = generateConcepts(site, envelope);
    expect(concepts.map(c => c.kind)).toEqual(['broad-lower-block', 'stepped-block']);
    for (const concept of concepts) {
      verifyConcept(concept, site, envelope);
      for (let x = -0.617; x < 50; x += 1.27) {
        for (let y = -0.429; y < 39; y += 1.13) {
          const p = { x, y };
          const original = inside(p, [site.parcel]);
          const ground = Number(inside(p, concept.ground.hardscape)) + Number(inside(p, concept.ground.planting));
          const roofed = concept.buildings[0]!.masses.some(mass => inside(p, mass.footprint));
          expect(ground + Number(roofed)).toBe(Number(original));
        }
      }
    }
  });

  it('responds to adverse deed and height limits without inventing more capacity', () => {
    const input = fixture({ deedAreaM2: known({ min: 95, max: 2200 }, 'assumption') });
    const site = normalized({
      ...input, overlays: { ...input.overlays, caatMaxHeightM: known({ min: 7.25, max: 12 }, 'assumption') },
    });
    const envelope = buildEnvelope(site);
    const concepts = generateConcepts(site, envelope);
    expect(concepts.map(c => c.kind)).toEqual(['broad-lower-block']);
    expect(concepts[0]!.buildings[0]!.storeys).toBe(2);
    expect(concepts[0]!.buildings[0]!.highestZ).toBeLessThan(7.25);
    expect(concepts[0]!.producerSummary.countedAreaM2).toBeLessThan(950);
    verifyConcept(concepts[0]!, site, envelope);
  });

  it('refuses to build from stale or empty envelopes or from an infeasible open-space budget', () => {
    const site = normalized();
    const envelope = buildEnvelope(site);
    expect(generateConcepts(site, { ...envelope, inputHash: 'stale' })).toEqual([]);
    expect(generateConcepts(site, { ...envelope, revision: -1 })).toEqual([]);
    const tiny = normalized(fixture({ parcel: { outer: box(0, 0, 5, 5), holes: [] } }));
    expect(generateConcepts(tiny, buildEnvelope(tiny))).toEqual([]);
    const smallDeed = normalized(fixture({ deedAreaM2: known({ min: 1920, max: 8000 }, 'assumption') }));
    expect(generateConcepts(smallDeed, buildEnvelope(smallDeed))).toEqual([]);
  });

  it('distinguishes a valid proposal from negative outside-area proposals with a rectangular oracle', () => {
    const site = normalized(fixture({ parcel: { outer: box(0, 0, 30, 20), holes: [box(10, 8, 12, 10)] } }));
    const ring = (left: number, bottom: number, right: number, top: number) =>
      [{ x: left, y: bottom }, { x: right, y: bottom }, { x: right, y: top }, { x: left, y: top }];
    expect(outsideBoxArea(ring(2, 2, 8, 8), site.parcel)).toBe(0);
    expect(outsideBoxArea(ring(8, 6, 14, 12), site.parcel)).toBe(4);
    expect(outsideBoxArea(ring(-0.001, 3, 5, 9), site.parcel)).toBeCloseTo(0.006, 10);
    const concepts = generateConcepts(site, buildEnvelope(site));
    expect(concepts.length).toBeGreaterThan(0);
    for (const concept of concepts) {
      for (const floor of concept.buildings[0]!.floors) {
        expect(outsideBoxArea(floor.outline[0]!.outer, site.parcel)).toBeCloseTo(0, 8);
      }
    }
  });
});

it('keeps generated solids within oblique road planes and honors area budgets in 128 seeded runs', () => {
  fc.assert(fc.property(
    fc.integer({ min: 27, max: 135 }), fc.integer({ min: 25, max: 100 }),
    fc.integer({ min: -65, max: 75 }), fc.integer({ min: -20, max: 20 }), fc.boolean(),
    (width, depth, angle, datumCm, office) => {
      const theta = angle * Math.PI / 180;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const rotate = (x: number, y: number) => [x * cos - y * sin, x * sin + y * cos] as const;
      const roadLine = (y: number) => {
        const [a, b] = geoRing([rotate(-15, y), rotate(width + 15, y)]);
        return { a: a!, b: b! };
      };
      const input = fixture({
        use: office ? 'office' : 'condo',
        parcel: { outer: geoRing([rotate(0, 0), rotate(width, 0), rotate(width, depth), rotate(0, depth)]), holes: [] },
        frontageRoad: fixtureRoad({
          nearBoundary: known(roadLine(0), 'assumption'), centreline: known(roadLine(-3.2), 'assumption'),
          farBoundary: known(roadLine(-7), 'assumption'), roadDatumZ: known({ min: datumCm / 100, max: 0.4 }, 'assumption'),
        }),
      });
      const site = normalized(input);
      const envelope = buildEnvelope(site);
      const concepts = generateConcepts(site, envelope);
      expect(concepts.length).toBeGreaterThan(0);
      for (const concept of concepts) {
        verifyConcept(concept, site, envelope);
        for (const mass of concept.buildings[0]!.masses) {
          for (const poly of mass.footprint) {
            for (const p of poly.outer) {
              const along = p.x * cos + p.y * sin;
              const inward = -p.x * sin + p.y * cos;
              expect(along).toBeGreaterThan(-15);
              expect(along).toBeLessThan(width + 15);
              expect(inward).toBeGreaterThan(2.8);
              expect(mass.topZ).toBeLessThan(datumCm / 100 + 2 * (inward + 7));
            }
          }
        }
      }
    },
  ), { seed: 72852, numRuns: 128 });
});
