import proj4 from 'proj4';
import type { Polygon, Position } from 'geojson';
import type { GeoPolygon, GeoRing, LngLat, LocalProjection, XY, XYPolygon } from '../contracts';

/** Shared by all UI scenario inputs. The worker must use the same fixed parameters. */
export const BANGKOK_UI_PROJECTION: LocalProjection = {
  id: 'bangkok-c56-wgs84-tmerc',
  kind: 'tmerc',
  ellipsoid: 'WGS84',
  lon0Deg: 100.532573,
  lat0Deg: 13.727728,
  k0: 1,
  falseEastingM: 0,
  falseNorthingM: 0,
};

export function createCoordinates(projection: LocalProjection) {
  const definition = [
    '+proj=tmerc', '+ellps=WGS84', '+datum=WGS84', '+units=m',
    `+lon_0=${projection.lon0Deg}`, `+lat_0=${projection.lat0Deg}`,
    `+k_0=${projection.k0}`, `+x_0=${projection.falseEastingM}`,
    `+y_0=${projection.falseNorthingM}`, '+no_defs',
  ].join(' ');
  const transform = proj4('EPSG:4326', definition);

  function toXY([lng, lat]: LngLat): XY {
    const [x, y] = transform.forward([lng, lat]);
    return { x: x!, y: y! };
  }

  function toLngLat({ x, y }: XY): LngLat {
    const [lng, lat] = transform.inverse([x, y]);
    return [lng!, lat!];
  }

  function toGeoPolygon(polygon: XYPolygon): GeoPolygon {
    return { outer: polygon.outer.map(toLngLat), holes: polygon.holes.map((ring) => ring.map(toLngLat)) };
  }

  return { toXY, toLngLat, toGeoPolygon };
}

export type Coordinates = ReturnType<typeof createCoordinates>;

export function signedArea(ring: readonly XY[]): number {
  const origin = ring[0];
  if (!origin) return 0;
  let twiceArea = 0;
  for (let i = 1; i < ring.length - 1; i++) {
    const a = ring[i]!;
    const b = ring[i + 1]!;
    twiceArea += (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
  }
  return twiceArea / 2;
}

export function parcelArea(parcel: GeoPolygon, coordinates: Coordinates): number {
  const area = (ring: GeoRing) => Math.abs(signedArea(ring.map(coordinates.toXY)));
  return area(parcel.outer) - parcel.holes.reduce((total, hole) => total + area(hole), 0);
}

function closeRing(ring: GeoRing): Position[] {
  const positions = ring.map(([lng, lat]) => [lng, lat]);
  if (positions[0]) positions.push([...positions[0]]);
  return positions;
}

export function toGeoJSON(polygon: GeoPolygon): Polygon {
  return { type: 'Polygon', coordinates: [closeRing(polygon.outer), ...polygon.holes.map(closeRing)] };
}

export function fromGeoJSON(polygon: Polygon): GeoPolygon {
  const rings = polygon.coordinates.map((positions): GeoRing => {
    const points = positions.map(([lng, lat]): LngLat => [lng!, lat!]);
    const first = points[0];
    const last = points.at(-1);
    // Remove exactly one closing coordinate so remaining duplicates can be reported.
    return first && last && first[0] === last[0] && first[1] === last[1] ? points.slice(0, -1) : points;
  });
  return { outer: rings[0] ?? [], holes: rings.slice(1) };
}

export function segmentLength(a: LngLat, b: LngLat, coordinates: Coordinates): number {
  const start = coordinates.toXY(a);
  const end = coordinates.toXY(b);
  return Math.hypot(end.x - start.x, end.y - start.y);
}
