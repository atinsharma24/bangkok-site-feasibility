import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import manifest from '../../public/data/manifest.json';
import { contextProperties } from '../../src/map/context';
import { polygonIntersectsBbox, pathIntersectsBbox, type Bbox, type Position } from './bbox';

const kinds = ['building', 'segment'] as const;
const bbox: Bbox = [100.526, 13.721, 100.544, 13.737];

function readData(file: string): Buffer {
  return readFileSync(new URL('../../public/data/' + file, import.meta.url));
}

function readPath(value: unknown, isRing: boolean, id: string): Position[] {
  assert(Array.isArray(value) && value.length >= (isRing ? 4 : 2), id + ': invalid path length');
  for (const point of value) {
    assert(Array.isArray(point) && point.length === 2, id + ': expected a 2D position');
    const [longitude, latitude] = point;
    assert(Number.isFinite(longitude) && Math.abs(longitude) <= 180, id + ': invalid longitude');
    assert(Number.isFinite(latitude) && Math.abs(latitude) <= 90, id + ': invalid latitude');
  }
  if (isRing) assert.deepEqual(value[0], value.at(-1), id + ': open polygon ring');
  return value;
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

const sourceMetadata = new Map([
  ['OpenStreetMap', { provider: 'osm', resource: 'planet', hasRecordId: true }],
  ['Google Open Buildings', { provider: 'google', resource: 'open_buildings', hasRecordId: true }],
  ['Microsoft ML Buildings', { provider: 'microsoft', resource: 'ml_buildings', hasRecordId: false }],
  ['TomTom', { provider: 'tomtom', resource: 'orbis', hasRecordId: false }],
]);

it('pins the Bangkok selection, upstream release, license, attribution, and source paths', () => {
  expect(manifest.bbox).toEqual(bbox);
  expect(manifest.release).toBe('2026-11-18.0');
  expect(manifest.source).toBe('Overture Maps');
  expect(manifest.license).toBe('ODbL-1.0');
  expect(manifest.attribution).toBe('© Overture Maps Foundation, © OpenStreetMap contributors');
  const stac = 'https://stac.overturemaps.org/2026-11-18.0/';
  expect(manifest.index).toBe(stac + 'collections.parquet');

  for (const kind of kinds) {
    const theme = kind === 'building' ? 'buildings' : 'transportation';
    const [partition, ...extra] = manifest.files[kind].partitions;
    expect(extra).toEqual([]);
    const url = new URL(partition!);
    expect(url.origin).toBe('https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com');
    expect(url.pathname).toMatch(new RegExp('^/release/2026-11-18\\.0/theme=' + theme
      + '/type=' + kind + '/part-[0-9]{5}-[a-f0-9-]+-c000\\.zstd\\.parquet$'));
    expect(url.search + url.hash).toBe('');
  }

  const notice = readData('ATTRIBUTION.md').toString('utf8');
  for (const link of [stac + 'catalog.json', manifest.index, 'https://overturemaps.org/',
    'https://www.openstreetmap.org/copyright', 'https://opendatacommons.org/licenses/odbl/1-0/']) {
    expect(notice).toContain('](' + link + ')');
  }
  expect(notice).toContain(manifest.attribution);
});

it('preserves the frozen bytes, structures, provenance, and spatial audit for both layers', () => {
  const ids = new Set<string>();
  for (const kind of kinds) {
    const entry = manifest.files[kind];
    const bytes = readData(kind + '.geojson');
    expect(bytes.length).toBe(entry.bytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(entry.sha256);

    const collection = JSON.parse(bytes.toString('utf8'));
    expect(collection.type).toBe('FeatureCollection');
    expect(collection.name).toBe(kind);
    expect(collection.crs).toEqual({
      type: 'name', properties: { name: 'urn:ogc:def:crs:OGC::CRS84' },
    });
    expect(Array.isArray(collection.features)).toBe(true);
    expect(collection.features).toHaveLength(entry.feature_count);

    const types = new Set<string>();
    const coordinateBounds: Bbox = [Infinity, Infinity, -Infinity, -Infinity];
    const disjointIds: string[] = [];
    const recordsByDataset: Record<string, number> = {};
    let outside = 0;

    for (const { type, properties, geometry } of collection.features) {
      const { id, source_records: sources } = properties;
      assert(type === 'Feature' && typeof id === 'string' && id.trim(), 'Expected a feature ID');
      assert(!ids.has(id), 'Duplicate feature ID: ' + id);
      ids.add(id);
      assert(Array.isArray(sources) && sources.length > 0, id + ': missing source records');
      for (const source of sources) {
        const metadata = sourceMetadata.get(source.dataset);
        assert(metadata, id + ': unexpected dataset');
        assert.equal(source.license, 'ODbL-1.0', id);
        assert.equal(source.provider, metadata.provider, id);
        assert.equal(source.resource, metadata.resource, id);
        assert(typeof source.version === 'string' && source.version.trim(), id + ': missing source version');
        if (metadata.hasRecordId) {
          assert(typeof source.record_id === 'string' && source.record_id.trim(), id + ': missing source record ID');
        } else {
          assert.equal(source.record_id, null, id);
        }
        recordsByDataset[source.dataset] = (recordsByDataset[source.dataset] ?? 0) + 1;
      }

      const { type: geometryType, coordinates } = geometry;
      types.add(geometryType);
      let paths: Position[][];
      let intersects: boolean;
      if (kind === 'building') {
        assert(geometryType === 'Polygon' || geometryType === 'MultiPolygon', id);
        const parts = geometryType === 'Polygon' ? [coordinates] : coordinates;
        assert(Array.isArray(parts) && parts.length > 0, id + ': empty multipolygon');
        const polygons = parts.map((rings) => {
          assert(Array.isArray(rings) && rings.length > 0, id + ': empty polygon');
          return rings.map((ring) => readPath(ring, true, id));
        });
        paths = polygons.flat();
        intersects = polygons.some((polygon) => polygonIntersectsBbox(polygon, bbox));
      } else {
        assert.equal(properties.subtype, 'road', id);
        assert.equal(geometryType, 'LineString', id);
        const line = readPath(coordinates, false, id);
        paths = [line];
        intersects = pathIntersectsBbox(line, bbox);
      }
      if (!intersects) disjointIds.push(id);
      let extendsOutside = false;
      for (const path of paths) {
        for (const [x, y] of path) {
          coordinateBounds[0] = Math.min(coordinateBounds[0], x);
          coordinateBounds[1] = Math.min(coordinateBounds[1], y);
          coordinateBounds[2] = Math.max(coordinateBounds[2], x);
          coordinateBounds[3] = Math.max(coordinateBounds[3], y);
          extendsOutside ||= x < bbox[0] || y < bbox[1] || x > bbox[2] || y > bbox[3];
        }
      }
      if (extendsOutside) outside++;
    }

    expect([...types].sort()).toEqual(entry.geometry_types);
    expect({
      coordinate_bounds: coordinateBounds,
      extends_outside_bbox: outside,
      intersects_bbox: collection.features.length - disjointIds.length,
      disjoint_feature_ids: disjointIds.sort(),
    }).toEqual(manifest.verification[kind]);
    expect(recordsByDataset).toEqual(kind === 'building'
      ? { OpenStreetMap: 2849, 'Google Open Buildings': 702, 'Microsoft ML Buildings': 134 }
      : { OpenStreetMap: 2680, TomTom: 12 });
  }
});

it('categorizes every building from its raw height and floor fields and verifies the display basis', () => {
  const buildings = JSON.parse(readData('building.geojson').toString('utf8'));
  const category = { height_reported: 0, storey_only: 0, height_missing: 0 };
  for (const { properties } of buildings.features) {
    const { id, height, num_floors: floors } = properties;
    assert(height === null || positive(height), id + ': invalid height');
    assert(floors === null || (positive(floors) && Number.isInteger(floors)), id + ': invalid floor count');
    const display = contextProperties(properties);
    if (positive(height)) {
      category.height_reported++;
      assert.equal(display.heightBasis, 'recorded', id);
      assert.equal(display.heightM, height, id);
    } else if (positive(floors)) {
      category.storey_only++;
      assert.equal(display.heightBasis, 'floor-estimate', id);
      assert.equal(display.heightM, floors * 3.2, id);
    } else {
      category.height_missing++;
      assert.equal(display.heightBasis, 'neutral-estimate', id);
      assert.equal(display.heightM, 8, id);
    }
  }
  expect(manifest.files.building).toMatchObject(category);
});

it('distinguishes true spatial intersection from bounding box overlap', () => {
  const box: Bbox = [0, 0, 2, 2];
  expect(pathIntersectsBbox([[-1, 1], [3, 1]], box)).toBe(true);
  expect(pathIntersectsBbox([[-1, 0], [0, 0]], box)).toBe(true);
  expect(pathIntersectsBbox([[-2, 1], [1, 4]], box)).toBe(false);

  const outer: Position[] = [[-4, -4], [4, -4], [4, 4], [-4, 4], [-4, -4]];
  const hole: Position[] = [[-1, -1], [-1, 3], [3, 3], [3, -1], [-1, -1]];
  expect(polygonIntersectsBbox([outer], box)).toBe(true);
  expect(polygonIntersectsBbox([outer, hole], box)).toBe(false);
});
