import type { ExpressionSpecification, FilterSpecification, StyleSpecification } from 'maplibre-gl';
import { EMPTY } from './features';

const kind = (value: string): FilterSpecification => ['==', ['get', 'kind'], value];

export const CONTEXT_COLORS = {
  osm: '#728ba7',
  other: '#8d7da6',
  mixed: '#62999e',
  unattributed: '#8492a3',
} as const;

export const VIEW_COLORS = {
  parcel: '#25735f',
  frontage: '#f4ad43',
  envelope: '#269987',
  concept: '#4776b1',
} as const;

const provenanceColor: ExpressionSpecification = [
  'match', ['get', 'provenance'],
  'osm', CONTEXT_COLORS.osm,
  'other', CONTEXT_COLORS.other,
  'mixed', CONTEXT_COLORS.mixed,
  CONTEXT_COLORS.unattributed,
];

export function workspaceStyle(): StyleSpecification {
  return {
    version: 8,
    light: { anchor: 'viewport', color: '#ffffff', intensity: 0.34, position: [1.3, 220, 48] },
    sources: {
      grid: { type: 'geojson', data: EMPTY },
      buildings: { type: 'geojson', data: EMPTY },
      roads: { type: 'geojson', data: EMPTY },
      site: { type: 'geojson', data: EMPTY },
      edges: { type: 'geojson', data: EMPTY },
      envelope: { type: 'geojson', data: EMPTY },
      concept: { type: 'geojson', data: EMPTY },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#e3eae6' } },
      { id: 'grid', type: 'line', source: 'grid', minzoom: 13, paint: {
        'line-color': '#a1b5ac', 'line-opacity': 0.38, 'line-width': 1,
      } },
      { id: 'context-road-casing', type: 'line', source: 'roads', layout: {
        'line-join': 'round', 'line-cap': 'round',
      }, paint: { 'line-color': '#bdc7c7', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1.5, 19, 5] } },
      { id: 'context-road', type: 'line', source: 'roads', layout: {
        'line-join': 'round', 'line-cap': 'round',
      }, paint: { 'line-color': provenanceColor, 'line-opacity': .58,
        'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1, 19, 3] } },
      { id: 'road-fill', type: 'fill', source: 'site', filter: kind('row'), paint: {
        'fill-color': '#d68b39', 'fill-opacity': 0.16,
      } },
      { id: 'road-lines', type: 'line', source: 'site',
        filter: ['in', ['get', 'kind'], ['literal', ['near', 'far', 'center']]], paint: {
          'line-color': '#8b5d20', 'line-opacity': .8, 'line-width': 1.5, 'line-dasharray': [3, 2],
        } },
      { id: 'parcel-fill', type: 'fill', source: 'site', filter: kind('parcel'), paint: {
        'fill-color': VIEW_COLORS.parcel, 'fill-opacity': .17,
      } },
      { id: 'parcel-line', type: 'line', source: 'site', filter: kind('parcel'), paint: {
        'line-color': VIEW_COLORS.parcel, 'line-width': 2.4, 'line-dasharray': [3, 1.8],
      } },
      { id: 'parcel-edges', type: 'line', source: 'edges', filter: kind('edge'), paint: {
        'line-color': ['case', ['==', ['get', 'selected'], 1], VIEW_COLORS.frontage, VIEW_COLORS.parcel],
        'line-width': ['case', ['==', ['get', 'selected'], 1], 5, 2],
      } },
      { id: 'planting', type: 'fill', source: 'concept', filter: kind('planting'), paint: {
        'fill-color': '#3b8e57', 'fill-opacity': .69,
      } },
      { id: 'context-building', type: 'fill-extrusion', source: 'buildings', paint: {
        'fill-extrusion-color': provenanceColor,
        'fill-extrusion-base': 0,
        'fill-extrusion-height': ['get', 'heightM'],
        'fill-extrusion-opacity': .82,
      } },
      { id: 'envelope-3d', type: 'fill-extrusion', source: 'envelope', paint: {
        'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'height'], 0, '#1f7d73', 95, '#79ceba'],
        'fill-extrusion-base': ['get', 'base'],
        'fill-extrusion-height': ['get', 'height'],
        'fill-extrusion-opacity': .92,
      } },
      { id: 'concept-3d', type: 'fill-extrusion', source: 'concept',
        filter: ['in', ['get', 'kind'], ['literal', ['occupied', 'parapet', 'roof-structure']]], paint: {
          'fill-extrusion-color': ['match', ['get', 'kind'], 'parapet', '#255789', 'roof-structure', '#819db8', VIEW_COLORS.concept],
          'fill-extrusion-base': ['get', 'base'],
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-opacity': 1,
        } },
    ],
  };
}
