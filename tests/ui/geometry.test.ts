import { describe, expect, it } from 'vitest';
import { validateSiteInput, type GeoPolygon, type LocalProjection, type XY } from '../../src/contracts';
import { BANGKOK_UI_PROJECTION, createCoordinates, fromGeoJSON, parcelArea, toGeoJSON } from '../../src/map/coordinates';
import { siteShapes } from '../../src/map/features';
import { roadScreening } from '../../src/ui/resultMetrics';
import { buildScenario, demoDraft, frontageGeometry, hasDocumentedEvidence, scenarioWidth, updatedFrontage } from '../../src/ui/scenario';
import { computeFeasibility } from '../../src/worker/computeFeasibility';

const coords = createCoordinates(BANGKOK_UI_PROJECTION);
const rectangle: XY[] = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 0, y: 20 }];
const square: GeoPolygon = { outer: rectangle.map(coords.toLngLat), holes: [] };

describe('UI geometry adapter', () => {
  it('projects the fixed origin to its false easting and northing', () => {
    const projection: LocalProjection = { ...BANGKOK_UI_PROJECTION, falseEastingM: 123, falseNorthingM: 789 };
    const shifted = createCoordinates(projection);
    const origin = shifted.toXY([projection.lon0Deg, projection.lat0Deg]);
    expect(origin.x).toBeCloseTo(123, 6);
    expect(origin.y).toBeCloseTo(789, 6);
    const lngLat = shifted.toLngLat({ x: 711, y: 499 });
    expect(lngLat[0]).toBeGreaterThan(projection.lon0Deg);
    expect(lngLat[1]).toBeLessThan(projection.lat0Deg);
    expect(shifted.toXY(lngLat).x).toBeCloseTo(711, 5);
    expect(shifted.toXY(lngLat).y).toBeCloseTo(499, 5);
  });

  it('keeps holes and converts closed GeoJSON to open contract rings', () => {
    const hole = [{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 15, y: 10 }, { x: 5, y: 10 }];
    const parcel = { ...square, holes: [hole.map(coords.toLngLat)] };
    const geojson = toGeoJSON(parcel);
    expect(geojson.coordinates.map((ring) => ring.length)).toEqual([5, 5]);
    expect(fromGeoJSON(geojson)).toEqual(parcel);
    expect(parcelArea(parcel, coords)).toBeCloseTo(750, 5);
  });

  it('offsets the road outside the selected edge for both ring orders', () => {
    const reversed: GeoPolygon = { outer: [...square.outer].reverse(), holes: [] };
    for (const [parcel, index] of [[square, 0], [reversed, 2]] as const) {
      const geometry = frontageGeometry(parcel, index, 12, coords)!;
      expect(geometry.lengthM).toBeCloseTo(40, 5);
      expect(coords.toXY(geometry.near!.a).y).toBeCloseTo(0, 5);
      expect(coords.toXY(geometry.center!.a).y).toBeCloseTo(-6, 5);
      expect(coords.toXY(geometry.far!.a).y).toBeCloseTo(-12, 5);
    }
  });

  it('withholds a straight alignment through a valid concave notch and recovers on an outer edge', () => {
    const parcel: GeoPolygon = {
      outer: [[0, 0], [70, 0], [70, 65], [45, 65], [45, 25], [25, 25], [25, 65], [0, 65]]
        .map(([x, y]) => coords.toLngLat({ x: x!, y: y! })),
      holes: [],
    };
    const draft = { ...demoDraft(coords), parcel, parcelProvenance: 'user-drawn' as const };
    const site = buildScenario({ ...draft, edgeIndex: 4 }, 1, coords)!;
    expect(site.frontageRoad.nearBoundary).toMatchObject({ state: 'unknown', reason: expect.stringContaining('inner edge') });
    expect(site.frontageRoad.farBoundary.state).toBe('unknown');
    expect(site.frontageRoad.centreline.state).toBe('unknown');
    expect(siteShapes(site, parcel).features.map(({ properties }) => properties?.kind)).toEqual(['parcel']);
    const result = computeFeasibility({ type: 'compute', revision: 1, site });
    if (result.type !== 'result') throw new Error(JSON.stringify(result));
    expect(result.envelope.slices.some(({ allowed }) => allowed.length > 0)).toBe(true);
    expect(result.envelope.unsupported).toEqual(expect.arrayContaining(['bma.road-setback', 'bma.road-height'].map((ruleId) =>
      expect.objectContaining({ ruleId, reason: expect.stringContaining('inner edge') }))));
    expect(result.reports.length).toBeGreaterThan(0);
    for (const report of result.reports) {
      expect(report.overall.status).toBe('conditional');
      expect(report.results).toContainEqual(expect.objectContaining({ ruleId: 'bma.road-height', status: 'unknown' }));
    }
    expect(roadScreening(site, result.envelope)).toMatchObject({ status: 'unavailable' });

    const revised = buildScenario({ ...draft, edgeIndex: 0 }, 2, coords)!;
    const recovered = computeFeasibility({ type: 'compute', revision: 2, site: revised });
    if (recovered.type !== 'result') throw new Error(JSON.stringify(recovered));
    expect(revised.frontageRoad.nearBoundary.state).toBe('known');
    expect(roadScreening(revised, recovered.envelope)).toMatchObject({ status: 'conditional' });
  });

  it('preserves an unsplit edge when a different edge gains a vertex', () => {
    const [a, b, c, d] = square.outer;
    const middle = coords.toLngLat({ x: 40, y: 10 });
    const edited = { ...square, outer: [a!, b!, middle, c!, d!] };
    expect(updatedFrontage(square, edited, 0)).toBe(0);
    expect(updatedFrontage(square, edited, 1)).toBe(-1);
    expect(updatedFrontage(square, edited, 2)).toBe(3);
  });
});

describe('scenario input boundary', () => {
  it('builds a valid illustrative site without promoting reported values to site evidence', () => {
    const site = buildScenario(demoDraft(coords), 7, coords)!;
    expect(validateSiteInput(site)).toEqual([]);
    expect(site.revision).toBe(7);
    expect(site.scenario).toBe('illustrative');
    expect(site.parcelProvenance).toBe('synthetic-fixture');
    expect(site.zoneMembership.state).toBe('unknown');
    expect(site.overlays.transportReservation.state).toBe('unknown');
    expect(site.frontageRoad.connectingRoute.state).toBe('unknown');
    expect(site.frontageRoad.rowWidthM).toMatchObject({ grade: 'illustrative', value: { min: 34, max: 34 } });
    expect(parcelArea(site.parcel, coords)).toBeCloseTo(4864, 4);
    expect(siteShapes(site, site.parcel).features.map((feature) => feature.properties?.kind))
      .toEqual(['parcel', 'near', 'far', 'center', 'row']);
    expect(hasDocumentedEvidence({ site, parcelCitations: [{ sourceId: 'appraisal2026' }] })).toBe(false);
  });

  it('surfaces a degenerate parcel and rejects non-positive or missing widths', () => {
    const draft = demoDraft(coords);
    const invalid = buildScenario({ ...draft, parcel: { outer: [square.outer[0]!, square.outer[1]!], holes: [] } }, 1, coords)!;
    expect(validateSiteInput(invalid)).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'too-few-vertices' })]));
    for (const rowWidth of ['', '0', '-4', 'NaN', 'Infinity']) {
      expect(buildScenario({ ...draft, rowWidth }, 2, coords)).toBeNull();
    }
    expect(scenarioWidth('9.25')).toBe(9.25);
  });

  it('requires supplied primary site evidence before enabling documented mode', () => {
    const scenario = buildScenario(demoDraft(coords), 0, coords)!;
    const citations = [{ sourceId: 'survey-record' }];
    const primary = <T,>(value: T) => ({ state: 'known' as const, grade: 'primary' as const, value, citations });
    const road = frontageGeometry(square, 0, 12, coords)!;
    const site = {
      ...scenario, scenario: 'documented-site' as const, parcelProvenance: 'surveyed' as const,
      zoneMembership: primary('inside' as const),
      frontageRoad: {
        ...scenario.frontageRoad, nearBoundary: primary(road.near!), farBoundary: primary(road.far!), centreline: primary(road.center!),
        rowWidthM: primary({ min: 12, max: 12 }), publicStatus: primary('public' as const),
      },
    };
    expect(hasDocumentedEvidence({ site, parcelCitations: [] })).toBe(false);
    expect(hasDocumentedEvidence({ site, parcelCitations: citations })).toBe(true);
  });
});
