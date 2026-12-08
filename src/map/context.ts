import type { Feature, FeatureCollection, LineString, MultiLineString, MultiPolygon, Polygon, Position } from 'geojson';
import type { GeoPolygon } from '../contracts';
import { toGeoJSON } from './coordinates';

type Shape = Polygon | MultiPolygon;
type Path = LineString | MultiLineString;
export type ContextKind = 'building' | 'segment';
export type Provenance = 'osm' | 'other' | 'mixed' | 'unattributed';
export type HeightBasis = 'recorded' | 'floor-estimate' | 'neutral-estimate';

export const FLOOR_HEIGHT_M = 3.2;
export const NEUTRAL_HEIGHT_M = 8;

export interface ContextProperties {
  name: string;
  source: string;
  provenance: Provenance;
  heightM: number;
  heightBasis: HeightBasis;
}

export type BuildingContext = FeatureCollection<Shape, ContextProperties>;
export type RoadContext = FeatureCollection<Path, ContextProperties>;
export type ContextState<T> = { status: 'loading' } | { status: 'ready'; data: T }
  | { status: 'error'; message: string };

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function positive(value: unknown): number | undefined {
  const number = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function sourceNames(value: unknown): string[] {
  if (typeof value === 'string') {
    const text = value.trim();
    if (text.startsWith('[') || text.startsWith('{')) {
      try { return sourceNames(JSON.parse(text)); } catch { return []; }
    }
    return text ? [text] : [];
  }
  if (Array.isArray(value)) return value.flatMap(sourceNames);
  const source = record(value);
  if (!source) return [];
  const name = source.dataset ?? source.source ?? source.provider ?? source.name;
  return typeof name === 'string' && name.trim() ? [name.trim()] : [];
}

export function contextProperties(value: unknown): ContextProperties {
  const input = record(value) ?? {};
  const sources = [...new Set([
    ...sourceNames(input.source_records), ...sourceNames(input.sources), ...sourceNames(input.source),
  ])];
  const osm = sources.filter((name) => /\b(?:openstreetmap|osm)\b/i.test(name));
  const name = typeof input.name === 'string'
    ? input.name
    : record(input.names)?.primary;
  const height = positive(input.height);
  const floors = positive(input.num_floors);
  const floorHeight = floors !== undefined ? positive(floors * FLOOR_HEIGHT_M) : undefined;
  return {
    name: typeof name === 'string' ? name : '',
    source: sources.join(', '),
    provenance: sources.length === 0 ? 'unattributed'
      : osm.length === 0 ? 'other' : osm.length === sources.length ? 'osm' : 'mixed',
    heightM: height ?? floorHeight ?? NEUTRAL_HEIGHT_M,
    heightBasis: height !== undefined ? 'recorded' : floorHeight !== undefined ? 'floor-estimate' : 'neutral-estimate',
  };
}

function position(value: unknown): value is Position {
  if (!Array.isArray(value) || value.length < 2) return false;
  const [lng, lat] = value;
  return typeof lng === 'number' && Number.isFinite(lng) && Math.abs(lng) <= 180
    && typeof lat === 'number' && Number.isFinite(lat) && Math.abs(lat) <= 90;
}

function path(value: unknown, min: number): value is Position[] {
  return Array.isArray(value) && value.length >= min && value.every(position);
}

function rings(value: unknown): value is Position[][] {
  return Array.isArray(value) && value.length > 0 && value.every((ring) =>
    path(ring, 4) && ring[0]![0] === ring.at(-1)![0] && ring[0]![1] === ring.at(-1)![1]);
}

function shape(geometry: Record<string, unknown> | undefined): Shape | undefined {
  if (!geometry) return;
  const { type, coordinates } = geometry;
  if (type === 'Polygon' && rings(coordinates)) return { type, coordinates };
  if (type === 'MultiPolygon' && Array.isArray(coordinates) && coordinates.length && coordinates.every(rings)) {
    return { type, coordinates };
  }
}

function route(geometry: Record<string, unknown> | undefined): Path | undefined {
  if (!geometry) return;
  const { type, coordinates } = geometry;
  if (type === 'LineString' && path(coordinates, 2)) return { type, coordinates };
  if (type === 'MultiLineString' && Array.isArray(coordinates) && coordinates.length && coordinates.every((line) => path(line, 2))) {
    return { type, coordinates };
  }
}

function contextCollection<G extends Shape | Path>(
  value: unknown, parseGeometry: (input: Record<string, unknown> | undefined) => G | undefined,
): FeatureCollection<G, ContextProperties> {
  const data = record(value);
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    throw new Error('Expected a GeoJSON FeatureCollection.');
  }
  const features: Feature<G, ContextProperties>[] = [];
  for (const item of data.features) {
    const feature = record(item);
    if (feature?.type !== 'Feature') continue;
    const geometry = parseGeometry(record(feature.geometry));
    if (!geometry) continue;
    features.push({ type: 'Feature', geometry, properties: contextProperties(feature.properties) });
  }
  if (data.features.length && !features.length) throw new Error('The file contains no usable context geometry.');
  return { type: 'FeatureCollection', features };
}

export const parseBuildings = (value: unknown): BuildingContext => contextCollection(value, shape);
export const parseRoads = (value: unknown): RoadContext => contextCollection(value, route);

export function contextAssetUrl(file: string): string {
  return `${import.meta.env.BASE_URL}data/${file}`;
}

export async function fetchContext<T>(
  kind: ContextKind, parse: (value: unknown) => T, signal: AbortSignal,
): Promise<T> {
  const response = await fetch(contextAssetUrl(`${kind}.geojson`), { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (response.headers.get('Content-Type')?.includes('text/html')) throw new Error('Local GeoJSON file unavailable.');
  return parse(await response.json());
}

type Bounds = { west: number; south: number; east: number; north: number };

function bounds(ring: readonly Position[]): Bounds {
  const box = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  for (const [lng, lat] of ring) {
    box.west = Math.min(box.west, lng!);
    box.south = Math.min(box.south, lat!);
    box.east = Math.max(box.east, lng!);
    box.north = Math.max(box.north, lat!);
  }
  return box;
}

function inRing([x, y]: Position, ring: Position[]): boolean {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1]!;
    const [bx, by] = ring[i]!;
    if ((ay! > y!) !== (by! > y!) && x! < (bx! - ax!) * (y! - ay!) / (by! - ay!) + ax!) inside = !inside;
  }
  return inside;
}

function inPolygon(point: Position, [outer, ...holes]: Position[][]): boolean {
  return !!outer && inRing(point, outer) && !holes.some((hole) => inRing(point, hole));
}

function cross(a: Position, b: Position, c: Position): number {
  return (b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!);
}

function boxesTouch(a: Bounds, b: Bounds): boolean {
  return a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;
}

function ringsTouch(a: Position[], b: Position[]): boolean {
  for (let i = 1; i < a.length; i++) {
    const p = a[i - 1]!;
    const q = a[i]!;
    const segmentBox = bounds([p, q]);
    for (let j = 1; j < b.length; j++) {
      const r = b[j - 1]!;
      const s = b[j]!;
      if (boxesTouch(segmentBox, bounds([r, s]))
        && cross(p, q, r) * cross(p, q, s) <= 0
        && cross(r, s, p) * cross(r, s, q) <= 0) return true;
    }
  }
  return false;
}

/** Display filter only. Touching or crossing footprints are hidden whole in redevelopment views. */
export function contextOutsideParcel(context: BuildingContext, parcel: GeoPolygon): BuildingContext {
  const site = toGeoJSON(parcel).coordinates;
  const siteOuter = site[0];
  if (!siteOuter?.[0]) return context;
  const siteBounds = bounds(siteOuter);
  return {
    type: 'FeatureCollection',
    features: context.features.filter(({ geometry }) => {
      const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
      return !polygons.some((polygon) => {
        const outer = polygon[0];
        return outer?.[0] && boxesTouch(siteBounds, bounds(outer))
          && (inPolygon(outer[0], site) || inPolygon(siteOuter[0]!, polygon)
            || polygon.some((ring) => site.some((siteRing) => ringsTouch(ring, siteRing))));
      });
    }),
  };
}
