import type { Feature, FeatureCollection, Geometry, LineString, Polygon } from 'geojson';
import type { Concept, Envelope, GeoPolygon, GeoSegment, LngLat, SiteInput, XYMultiPolygon } from '../contracts';
import { toGeoJSON, type Coordinates } from './coordinates';

export function collection<G extends Geometry>(features: Feature<G>[]): FeatureCollection<G> {
  return { type: 'FeatureCollection', features };
}

export const EMPTY = collection([]);

function line({ a, b }: GeoSegment, properties: Record<string, string | number> = {}): Feature<LineString> {
  return { type: 'Feature', properties, geometry: { type: 'LineString', coordinates: [[...a], [...b]] } };
}

export function siteShapes(site: SiteInput | null, parcel: GeoPolygon): FeatureCollection {
  const features: Feature[] = [{ type: 'Feature', properties: { kind: 'parcel' }, geometry: toGeoJSON(parcel) }];
  if (!site) return collection(features);
  const { nearBoundary, farBoundary, centreline } = site.frontageRoad;
  if (nearBoundary.state === 'known') features.push(line(nearBoundary.value, { kind: 'near' }));
  if (farBoundary.state === 'known') features.push(line(farBoundary.value, { kind: 'far' }));
  if (centreline.state === 'known') features.push(line(centreline.value, { kind: 'center' }));
  if (nearBoundary.state === 'known' && farBoundary.state === 'known') {
    const near = nearBoundary.value;
    const far = farBoundary.value;
    const sameDirection = (near.b[0] - near.a[0]) * (far.b[0] - far.a[0])
      + (near.b[1] - near.a[1]) * (far.b[1] - far.a[1]) >= 0;
    const polygon = toGeoJSON({
      outer: [near.a, near.b, sameDirection ? far.b : far.a, sameDirection ? far.a : far.b],
      holes: [],
    });
    features.push({ type: 'Feature', properties: { kind: 'row' }, geometry: polygon });
  }
  return collection(features);
}

export function parcelEdges(parcel: GeoPolygon, selected: number): FeatureCollection {
  return collection(parcel.outer.flatMap((a, index) => {
    const b = parcel.outer[(index + 1) % parcel.outer.length];
    if (!b) return [];
    return [line({ a, b }, { index, kind: 'edge', selected: Number(index === selected) })];
  }));
}

function metricPolygons(
  polygons: XYMultiPolygon, coordinates: Coordinates, properties: Record<string, string | number>,
): Feature<Polygon>[] {
  return polygons.map((polygon) => ({
    type: 'Feature', properties, geometry: toGeoJSON(coordinates.toGeoPolygon(polygon)),
  }));
}

export function envelopeFeatures(envelope: Envelope, coordinates: Coordinates): FeatureCollection {
  return collection(envelope.slices.flatMap((slice, index) => metricPolygons(slice.allowed, coordinates, {
    base: slice.baseZ, height: slice.topZ, slice: index,
  })));
}

export function conceptFeatures(concept: Concept, coordinates: Coordinates): FeatureCollection {
  return collection([
    ...concept.buildings.flatMap((building) => building.masses.flatMap((mass) =>
      metricPolygons(mass.footprint, coordinates, {
        kind: mass.kind, base: mass.baseZ, height: mass.topZ, buildingId: building.id,
      }))),
    ...metricPolygons(concept.ground.planting, coordinates, { kind: 'planting' }),
  ]);
}

export function metricGrid(center: LngLat, coordinates: Coordinates): FeatureCollection {
  const origin = coordinates.toXY(center);
  const x = Math.round(origin.x / 100) * 100;
  const y = Math.round(origin.y / 100) * 100;
  const lines: Feature<LineString>[] = [];
  for (let i = -15; i <= 15; i++) {
    lines.push(line({
      a: coordinates.toLngLat({ x: x + i * 100, y: y - 1500 }),
      b: coordinates.toLngLat({ x: x + i * 100, y: y + 1500 }),
    }), line({
      a: coordinates.toLngLat({ x: x - 1500, y: y + i * 100 }),
      b: coordinates.toLngLat({ x: x + 1500, y: y + i * 100 }),
    }));
  }
  return collection(lines);
}
