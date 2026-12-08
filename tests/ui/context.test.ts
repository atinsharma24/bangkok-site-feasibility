import { describe, expect, it, vi } from 'vitest';
import type { LngLat } from '../../src/contracts';
import { contextAssetUrl, contextOutsideParcel, contextProperties, parseBuildings, parseRoads } from '../../src/map/context';

const box = (left: number, bottom: number, right: number, top: number): LngLat[] =>
  [[left, bottom], [right, bottom], [right, top], [left, top]];
const feature = (name: string, outer: LngLat[]) => ({
  type: 'Feature', properties: { name }, geometry: { type: 'Polygon', coordinates: [[...outer, outer[0]]] },
});

describe('local Overture context', () => {
  it('uses the app base for bundled attribution and map assets', () => {
    vi.stubEnv('BASE_URL', '/demo/');
    try {
      expect(contextAssetUrl('ATTRIBUTION.md')).toBe('/demo/data/ATTRIBUTION.md');
      expect(contextAssetUrl('segment.geojson')).toBe('/demo/data/segment.geojson');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('prefers positive height, otherwise floors, then explicitly neutral estimated height', () => {
    expect(contextProperties({ height: 47, num_floors: 3, source_records: [{ dataset: 'OpenStreetMap' }] }))
      .toMatchObject({ heightM: 47, heightBasis: 'recorded', provenance: 'osm' });
    expect(contextProperties({ height: -2, num_floors: '5', sources: [{ dataset: 'Microsoft ML Buildings' }] }))
      .toMatchObject({ heightM: 16, heightBasis: 'floor-estimate', provenance: 'other' });
    expect(contextProperties({}))
      .toMatchObject({ heightM: 8, heightBasis: 'neutral-estimate', provenance: 'unattributed' });
    expect(contextProperties({ source_records: ['OSM', 'Other'] }).provenance).toBe('mixed');
  });

  it('supports line data with nullable properties and skips malformed features', () => {
    const road = { type: 'Feature', properties: null, geometry: { type: 'LineString', coordinates: [[100, 13], [100.2, 13.2]] } };
    expect(parseRoads({ type: 'FeatureCollection', features: [null, road] }).features).toHaveLength(1);
    expect(() => parseRoads({ type: 'FeatureCollection', features: [null] })).toThrow('no usable context geometry');
    expect(() => parseBuildings({ type: 'Polygon' })).toThrow('FeatureCollection');
  });

  it('suppresses crossing, enclosed, and enclosing context, while preserving a footprint in an exclusion hole', () => {
    const outer = box(0, 0, 10, 10);
    const hole = box(3, 3, 7, 7);
    const data = parseBuildings({
      type: 'FeatureCollection',
      features: [
        feature('inside', box(1, 1, 2, 2)),
        feature('crosses', box(5, 9, 6, 11)),
        feature('encloses', box(-2, -2, 12, 12)),
        feature('in hole', box(4, 4, 6, 6)),
        feature('outside', box(20, 20, 21, 21)),
      ],
    });
    expect(contextOutsideParcel(data, { outer, holes: [hole] }).features.map(({ properties }) => properties.name))
      .toEqual(['in hole', 'outside']);
  });
});
