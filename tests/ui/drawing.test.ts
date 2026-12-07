import type { Map as MapLibreMap } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BANGKOK_UI_PROJECTION, createCoordinates } from '../../src/map/coordinates';
import { startDrawing } from '../../src/map/drawing';
import { makeDemoParcel } from '../../src/ui/scenario';

const coords = createCoordinates(BANGKOK_UI_PROJECTION);

function mapHarness() {
  const getBoundingClientRect = () => ({ left: 0, top: 0 });
  const canvas = Object.assign(new EventTarget(), { style: {}, getBoundingClientRect });
  const layers = new Set<string>();
  const sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
  const navigation = { isEnabled: () => true, enable: vi.fn(), disable: vi.fn() };
  const map = {
    version: '6.21.0',
    getCanvas: () => canvas,
    getContainer: () => ({ getBoundingClientRect }),
    dragPan: navigation, dragRotate: navigation, doubleClickZoom: navigation,
    addSource: (id: string) => sources.set(id, { setData: vi.fn() }),
    getSource: (id: string) => sources.get(id),
    removeSource: (id: string) => sources.delete(id),
    addLayer: ({ id }: { id: string }) => layers.add(id),
    getLayer: (id: string) => layers.has(id),
    removeLayer: (id: string) => layers.delete(id),
    project: ({ lng, lat }: { lng: number; lat: number }) => {
      const { x, y } = coords.toXY([lng, lat]);
      return { x, y: -y };
    },
    unproject: ({ x, y }: { x: number; y: number }) => {
      const [lng, lat] = coords.toLngLat({ x, y: -y });
      return { lng, lat };
    },
  };

  // The adapter still uses real Terra Draw events and store state. Rendering is deferred.
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  const pointer = (type: string, x: number, y: number, buttons: number) => {
    canvas.dispatchEvent(Object.assign(new Event(type), {
      clientX: x, clientY: y, offsetX: x, offsetY: y, pointerType: 'mouse', isPrimary: true, button: 0, buttons,
    }));
  };
  return { map: map as unknown as MapLibreMap, canvas, pointer };
}

afterEach(() => vi.unstubAllGlobals());

describe('pinned Terra Draw adapter', () => {
  it('loads and edits the projected demo without losing precision on untouched vertices', () => {
    const { map, pointer } = mapHarness();
    const editor = startDrawing(map, vi.fn());
    try {
      const parcel = makeDemoParcel(coords);
      editor.edit(parcel);
      expect(editor.readEdit()).toEqual(parcel);
      const { x, y } = coords.toXY(parcel.outer[0]!);
      pointer('pointermove', x, -y, 0);
      pointer('pointerdown', x, -y, 1);
      pointer('pointermove', x - 7, -y + 2, 1);
      pointer('pointermove', x - 20, -y + 6, 1);
      pointer('pointerup', x - 20, -y + 6, 0);
      const edited = editor.readEdit()!;
      expect(edited.outer[0]).not.toEqual(parcel.outer[0]);
      expect(edited.outer.slice(1)).toEqual(parcel.outer.slice(1));
    } finally {
      editor.dispose();
    }
  });

  it('finishes an open contract ring via Enter after three pointer clicks', () => {
    const { map, canvas, pointer } = mapHarness();
    const commit = vi.fn();
    const editor = startDrawing(map, commit);
    try {
      editor.draw();
      for (const [x, y] of [[-35, 10], [15, 15], [24, -21]]) {
        pointer('pointermove', x!, y!, 0);
        pointer('pointerdown', x!, y!, 1);
        pointer('pointerup', x!, y!, 0);
      }
      canvas.dispatchEvent(Object.assign(new Event('keyup'), { key: 'Enter' }));
      expect(commit).toHaveBeenCalledOnce();
      expect(commit.mock.calls[0]?.[0].outer).toHaveLength(3);
    } finally {
      editor.dispose();
    }
  });
});
