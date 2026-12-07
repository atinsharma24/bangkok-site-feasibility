import {
  exact,
  known,
  unknown,
  type Building,
  type Concept,
  type GeoSegment,
  type NormalizedSite,
  type Range,
  type XYPolygon,
  type XYRing,
  type XYSegment,
} from '../../src/contracts';

export const illustrative = <const T>(value: T) => known(value, 'illustrative');

export function rectangle(x0: number, y0: number, x1: number, y1: number): XYPolygon {
  return { outer: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], holes: [] };
}

export function exclusion(x0: number, y0: number, x1: number, y1: number): XYRing {
  return [...rectangle(x0, y0, x1, y1).outer].reverse();
}

export function line(y: number, x0 = -10, x1 = 70): XYSegment {
  return { a: { x: x0, y }, b: { x: x1, y } };
}

const geoLine: GeoSegment = { a: [100.50, 13.70], b: [100.51, 13.70] };

// All expectations below are rectangle products or stated statutory fractions.
// Parcel 60 × 50 − 5 × 5 = 2975. Nested slabs 20² + 16² + 14² = 852.
// The roofed projection is 20² = 400, including the upper terraces and parapet
// within that shadow. Uncovered land is 2975 − 400 = 2575.
// Planting is 14 × 50 + 24 × 30 = 1420, all outside the shadow and exclusion.
export const expected = {
  siteArea: 2975,
  counted: 852,
  roofed: 400,
  open: 2575,
  planting: 1420,
  farLimit: 29750,
  osrLimit: 25.56,
  plantingLimit: 1287.5,
  bmaOpenLimit: 892.5,
  // Controlling vertex is at the parapet front, y = 9, z = 13.
  // Road plane = −1 + 2(9 + 12) = 41, giving a 28 m margin.
  roadHeightLimit: 41,
  roadHeightMargin: 28,
  roadSetback: 6,
  clearRing: 6,
  // The nearest private boundary is the exclusion's (45,35) corner.
  privateClearance: Math.sqrt(10 ** 2 + 9 ** 2),
} as const;

export function makeSite(
  parcel: XYPolygon = { ...rectangle(0, 0, 60, 50), holes: [exclusion(45, 35, 50, 40)] },
  traceArea = expected.siteArea as number,
  width: Range = exact(12),
  farY = -12,
  centreY = -5,
  datum: Range = exact(-1),
): NormalizedSite {
  const rowWidthM = illustrative(width);
  const roadDatumZ = illustrative(datum);
  return {
    revision: 7,
    inputHash: 'checker-fixture-7',
    projection: {
      id: 'fixture-tmerc', kind: 'tmerc', ellipsoid: 'WGS84', lon0Deg: 100.5, lat0Deg: 13.7,
      k0: 1, falseEastingM: 0, falseNorthingM: 0,
    },
    input: {
      revision: 7,
      scenario: 'illustrative',
      zone: 'C-5-6',
      use: 'condo',
      parcel: {
        outer: [[100.50, 13.70], [100.51, 13.70], [100.51, 13.71], [100.50, 13.71]],
        holes: [],
      },
      parcelProvenance: 'synthetic-fixture',
      zoneMembership: illustrative('inside'),
      deedAreaM2: illustrative(exact(traceArea)),
      frontageRoad: {
        id: 'fixture-road',
        name: 'Illustrative frontage',
        nearBoundary: illustrative(geoLine),
        farBoundary: illustrative(geoLine),
        centreline: illustrative(geoLine),
        rowWidthM,
        carriagewayWidthM: unknown('No carriageway measurement in fixture.'),
        roadDatumZ,
        publicStatus: illustrative('public'),
        connectingRoute: illustrative({ minContinuousRowM: width.min }),
      },
      frontageLengthM: illustrative(exact(60)),
      additionalRoadFrontage: illustrative('none'),
      officeOperatingAreaM2: unknown('Condo fixture.'),
      retainedBuildings: 'none-existing-assumed-removed',
      overlays: {
        priorSubdivisionAggregate: illustrative('not-subject'),
        transportReservation: illustrative('clear'),
        naradhiwasCorridor: illustrative('outside'),
        caatMaxHeightM: illustrative(exact(45)),
        massTransitStation500m: unknown('Condo fixture.'),
        eiaScreening: illustrative('not-required'),
      },
    },
    parcel,
    quantumM: 0.001,
    traceAreaM2: traceArea,
    siteAreaM2: exact(traceArea),
    road: {
      id: 'fixture-road',
      nearBoundary: illustrative(line(0)),
      farBoundary: illustrative(line(farY)),
      centreline: illustrative(line(centreY)),
      rowWidthM,
      roadDatumZ,
    },
  };
}

export function nestedBuilding(front = 6): Building {
  const plates = [
    rectangle(15, front, 35, front + 20),
    rectangle(17, front + 2, 33, front + 18),
    rectangle(18, front + 3, 32, front + 17),
  ];
  return {
    id: 'A',
    storeys: 3,
    roofDeckZ: 12,
    highestZ: 13,
    floors: plates.map((plate, level) => ({
      id: `A-floor-${level}`, level, floorZ: 4 * level, outline: [plate], counted: true, use: 'condo',
    })),
    masses: [
      ...plates.map((plate, level) => ({
        id: `A-band-${level}`, kind: 'occupied' as const, footprint: [plate], baseZ: 4 * level, topZ: 4 * (level + 1),
      })),
      { id: 'A-parapet', kind: 'parapet', footprint: [plates[2]!], baseZ: 12, topZ: 13 },
    ],
  };
}

export function singleStorey(
  outline = rectangle(15, 6, 35, 26),
  height = 7,
  id = 'A',
): Building {
  return {
    id,
    storeys: 1,
    roofDeckZ: height,
    highestZ: height,
    floors: [{ id: `${id}-floor`, level: 0, floorZ: 0, outline: [outline], counted: true, use: 'condo' }],
    masses: [{ id: `${id}-band`, kind: 'occupied', footprint: [outline], baseZ: 0, topZ: height }],
  };
}

export function makeConcept(site: NormalizedSite = makeSite()): Concept {
  return {
    id: 'stepped-fixture',
    kind: 'stepped-block',
    revision: site.revision,
    inputHash: site.inputHash,
    use: 'condo',
    buildings: [nestedBuilding()],
    ground: {
      hardscape: [rectangle(14, 0, 35, 5)],
      planting: [rectangle(0, 0, 14, 50), rectangle(36, 0, 60, 30)],
      access: [],
    },
    producerSummary: {
      countedAreaM2: expected.counted, roofedProjectionM2: expected.roofed, plantingM2: expected.planting,
    },
  };
}

// Deliberate violations with every building vertex inside the parcel outer ring.
// The hole lies strictly inside the building and none of their edges intersect.
export function swallowedHoleSite(): NormalizedSite {
  return makeSite({ ...rectangle(0, 0, 60, 50), holes: [exclusion(20, 12, 22, 14)] }, 2996);
}

// The 2 × 35 notch removes 70 m2. The horizontal back edge of the building
// crosses the notch twice, while both of its end vertices remain on parcel land.
export function concaveCrossingSite(): NormalizedSite {
  return makeSite({
    outer: [
      { x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 50 }, { x: 31, y: 50 },
      { x: 31, y: 15 }, { x: 29, y: 15 }, { x: 29, y: 50 }, { x: 0, y: 50 },
    ],
    holes: [],
  }, 2930);
}
