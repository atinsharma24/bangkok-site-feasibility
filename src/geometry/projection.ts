import type { Point64 } from 'clipper2-ts';
import proj4 from 'proj4';
import type { GeoSegment, LngLat, LocalProjection, XY, XYSegment } from '../contracts/coords';

export const BANGKOK_PROJECTION: LocalProjection = Object.freeze({
  id: 'bangkok-wgs84-tmerc-100.525-13.725-v1',
  kind: 'tmerc',
  ellipsoid: 'WGS84',
  lon0Deg: 100.525,
  lat0Deg: 13.725,
  k0: 1,
  falseEastingM: 0,
  falseNorthingM: 0,
});

export const MM_PER_M = 1000;
export const GEOMETRY_QUANTUM_M = 1 / MM_PER_M;
const LOCAL_LIMIT_M = 1000;

const projection = proj4('EPSG:4326', [
  `+proj=tmerc +lat_0=${BANGKOK_PROJECTION.lat0Deg} +lon_0=${BANGKOK_PROJECTION.lon0Deg}`,
  '+k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs',
].join(' '));

export function projectMetres([lng, lat]: LngLat): XY {
  // The geographic guard also keeps far-away aliases of the projection out.
  if (!Number.isFinite(lng) || !Number.isFinite(lat)
    || Math.abs(lng - BANGKOK_PROJECTION.lon0Deg) > 0.02
    || Math.abs(lat - BANGKOK_PROJECTION.lat0Deg) > 0.02) {
    throw new RangeError('Expected WGS84 longitude/latitude near the fixed Bangkok origin.');
  }
  const [x, y] = projection.forward([lng, lat]);
  const point = { x, y };
  requireLocalMetres(point);
  return point;
}

export function unprojectMetres(point: XY): LngLat {
  requireLocalMetres(point);
  const [lng, lat] = projection.inverse([point.x, point.y]);
  return [lng!, lat!];
}

function requireLocalMetres({ x, y }: XY): void {
  // The allowance covers the forward/inverse floating-point residual at the limit.
  if (![x, y].every(value => Number.isFinite(value) && Math.abs(value) <= LOCAL_LIMIT_M + 1e-7)) {
    throw new RangeError('Expected projected coordinates within ±1 km per axis.');
  }
}

export function roundMm(mm: number): number {
  return Math.sign(mm) * Math.round(Math.abs(mm)) + 0;
}

export function toMm({ x, y }: XY): Point64 {
  return { x: roundMm(x * MM_PER_M), y: roundMm(y * MM_PER_M) };
}

export function toMetres({ x, y }: Point64): XY {
  return { x: x / MM_PER_M, y: y / MM_PER_M };
}

/** Check that raw endpoints produce the supplied metric grid segment, in either order. */
export function matchesProjectedSegment(raw: GeoSegment, projected: XYSegment): boolean {
  if (!Array.isArray(raw?.a) || !Array.isArray(raw.b) || !projected?.a || !projected.b) return false;
  try {
    const a = toMetres(toMm(projectMetres(raw.a)));
    const b = toMetres(toMm(projectMetres(raw.b)));
    const equal = (p: XY, q: XY) => p.x === q.x && p.y === q.y;
    return (equal(a, projected.a) && equal(b, projected.b)) || (equal(a, projected.b) && equal(b, projected.a));
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}
