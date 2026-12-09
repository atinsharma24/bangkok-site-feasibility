import { exact, type GeoRing, type GeoSegment, type XY } from '../../src/contracts/coords';
import { known, unknown } from '../../src/contracts/evidence';
import type { RoadEvidence, SiteInput } from '../../src/contracts/site';
import { normalizeSite, unprojectMetres } from '../../src/geometry';

export const missing = unknown('Unavailable in the synthetic fixture.');

export function geoRing(points: readonly (readonly [number, number])[]): GeoRing {
  return points.map(([x, y]) => unprojectMetres({ x, y }));
}

export function box(minX: number, minY: number, maxX: number, maxY: number): GeoRing {
  return geoRing([[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]);
}

export function segment(ax: number, ay: number, bx: number, by: number): GeoSegment {
  const [a, b] = geoRing([[ax, ay], [bx, by]]);
  return { a: a!, b: b! };
}

export function fixtureRoad(over: Partial<RoadEvidence> = {}): RoadEvidence {
  return {
    id: 'synthetic-frontage', name: 'Synthetic straight road',
    nearBoundary: known(segment(-15, 0, 65, 0), 'illustrative'),
    farBoundary: known(segment(-15, -8, 65, -8), 'illustrative'),
    centreline: known(segment(-15, -4.5, 65, -4.5), 'illustrative'),
    rowWidthM: known(exact(8), 'illustrative'),
    carriagewayWidthM: known(exact(5), 'illustrative'),
    roadDatumZ: known(exact(-0.5), 'illustrative'),
    publicStatus: known('public', 'illustrative'), connectingRoute: missing,
    ...over,
  };
}

export function missingRoad(): RoadEvidence {
  return fixtureRoad({
    nearBoundary: missing, farBoundary: missing, centreline: missing,
    rowWidthM: missing, roadDatumZ: missing, publicStatus: missing,
  });
}

export function fixture(over: Partial<SiteInput> = {}): SiteInput {
  return {
    revision: 7, zone: 'C-5-6', use: 'condo', scenario: 'illustrative',
    parcel: { outer: box(0, 0, 48, 40), holes: [] },
    parcelProvenance: 'synthetic-fixture',
    zoneMembership: known('inside', 'illustrative'), deedAreaM2: missing,
    frontageRoad: fixtureRoad(), frontageLengthM: missing,
    additionalRoadFrontage: known('none', 'illustrative'), officeOperatingAreaM2: missing,
    overlays: {
      transportReservation: missing, naradhiwasCorridor: missing, caatMaxHeightM: missing,
      massTransitStation500m: missing, eiaScreening: missing, priorSubdivisionAggregate: missing,
    },
    retainedBuildings: 'none-existing-assumed-removed',
    ...over,
  };
}

export function documentedFixture(road: Partial<RoadEvidence> = {}, over: Partial<SiteInput> = {}): SiteInput {
  return fixture({
    scenario: 'documented-site', parcelProvenance: 'surveyed',
    parcel: { outer: box(0, 0, 60, 50), holes: [] },
    zoneMembership: known('inside', 'primary'),
    additionalRoadFrontage: known('none', 'primary'), frontageLengthM: known(exact(60), 'primary'),
    frontageRoad: fixtureRoad({
      nearBoundary: known(segment(-10, 0, 70, 0), 'primary'),
      farBoundary: known(segment(-10, -12, 70, -12), 'primary'),
      centreline: known(segment(-10, -5, 70, -5), 'primary'),
      rowWidthM: known(exact(12), 'primary'), roadDatumZ: known(exact(-1), 'primary'),
      publicStatus: known('public', 'primary'), connectingRoute: known({ minContinuousRowM: 12 }, 'primary'),
      ...road,
    }),
    ...over,
  });
}

export function normalized(input = fixture()) {
  const result = normalizeSite(input);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.site;
}

// Translated shoelace, independent of the producer's integer orientation and area.
export function signedArea(ring: readonly XY[]): number {
  const origin = ring[0]!;
  let area = 0;
  for (let i = 1; i < ring.length - 1; i++) {
    const p = ring[i]!;
    const q = ring[i + 1]!;
    area += (p.x - origin.x) * (q.y - origin.y) - (p.y - origin.y) * (q.x - origin.x);
  }
  return area / 2;
}
