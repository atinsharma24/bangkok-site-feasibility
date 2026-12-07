import type { Map as MapLibreMap } from 'maplibre-gl';
import { TerraDraw, TerraDrawPolygonMode, TerraDrawSelectMode } from 'terra-draw';
import type { Polygon } from 'geojson';
import { TerraDrawMapLibreGLAdapter } from 'terra-draw-maplibre-gl-adapter';
import type { GeoPolygon, LngLat } from '../contracts';
import { fromGeoJSON, toGeoJSON } from './coordinates';

const EDIT_ID = '5cc58c75-eadb-459e-b2e7-2ad952512320';
const COORDINATE_PRECISION = 9;

function editorPoint([lng, lat]: LngLat): LngLat {
  const scale = 10 ** COORDINATE_PRECISION;
  return [Math.round(lng * scale) / scale, Math.round(lat * scale) / scale];
}

export function startDrawing(map: MapLibreMap, onDraw: (parcel: GeoPolygon) => void) {
  const draw = new TerraDraw({
    adapter: new TerraDrawMapLibreGLAdapter({ map, coordinatePrecision: COORDINATE_PRECISION, prefixId: 'parcel-editor' }),
    modes: [
      new TerraDrawPolygonMode({
        keyEvents: { finish: 'Enter', cancel: 'Escape' },
        pointerDistance: 14,
        styles: {
          fillColor: '#25735f', fillOpacity: .2, outlineColor: '#25735f', outlineWidth: 2,
          closingPointColor: '#25735f', closingPointOutlineColor: '#ffffff',
          coordinatePointColor: '#25735f', coordinatePointOutlineColor: '#ffffff',
        },
        showCoordinatePoints: true,
      }),
      new TerraDrawSelectMode({
        pointerDistance: 16,
        keyEvents: { delete: null, deselect: null, rotate: null, scale: null },
        allowManualDeselection: false,
        flags: { polygon: { feature: { selfIntersectable: false, coordinates: {
          draggable: true, midpoints: { draggable: true },
        } } } },
        styles: {
          selectedPolygonColor: '#25735f', selectedPolygonFillOpacity: .2,
          selectedPolygonOutlineColor: '#25735f', selectedPolygonOutlineWidth: 2,
          selectionPointColor: '#25735f', selectionPointWidth: 7,
          selectionPointOutlineColor: '#ffffff', selectionPointOutlineWidth: 2,
          midPointColor: '#cce5d8', midPointWidth: 5, midPointOutlineColor: '#25735f',
        },
      }),
    ],
  });

  let original: GeoPolygon | undefined;
  let unchangedVertices = new Map<string, LngLat>();

  function read(id: Parameters<TerraDraw['getSnapshotFeature']>[0]) {
    const feature = draw.getSnapshotFeature(id);
    if (feature?.geometry.type === 'Polygon') return fromGeoJSON(feature.geometry);
    return null;
  }

  draw.on('finish', (id) => {
    if (draw.getMode() !== 'polygon') return;
    const parcel = read(id);
    if (parcel) onDraw(parcel);
  });
  draw.start();
  draw.setMode('static');

  return {
    idle() {
      original = undefined;
      unchangedVertices.clear();
      draw.setMode('static');
      draw.clear();
    },
    draw() {
      draw.setMode('static');
      draw.clear();
      draw.setMode('polygon');
    },
    edit(parcel: GeoPolygon) {
      draw.setMode('static');
      draw.clear();
      // Terra Draw rejects polygons with more decimal places than the adapter
      // precision. Keep the references so untouched vertices retain full precision.
      original = parcel;
      unchangedVertices = new Map(parcel.outer.map((point) => [editorPoint(point).join(','), point]));
      const geometry: Polygon = toGeoJSON({ outer: parcel.outer.map(editorPoint), holes: [] });
      const [validation] = draw.addFeatures([{ id: EDIT_ID, type: 'Feature', geometry, properties: { mode: 'polygon' } }]);
      if (!validation?.valid) throw new Error(validation?.reason || 'This parcel could not be loaded into the editor.');
      draw.selectFeature(EDIT_ID);
    },
    readEdit() {
      const edited = read(EDIT_ID);
      return edited && original && {
        outer: edited.outer.map((point) => unchangedVertices.get(point.join(',')) ?? point),
        holes: original.holes,
      };
    },
    dispose: () => draw.stop(),
  };
}
