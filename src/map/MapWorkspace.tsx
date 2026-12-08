import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GeoJSONSource, LngLatBounds, Map as MapLibreMap, Marker, ScaleControl, setWorkerUrl, type MapMouseEvent } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { Concept, Envelope, GeoPolygon, LngLat, SiteInput } from '../contracts';
import { SITE_LOCATION } from '../ui/scenario';
import { formatNumber } from '../ui/format';
import { type Coordinates } from './coordinates';
import { contextAssetUrl, contextOutsideParcel, FLOOR_HEIGHT_M, NEUTRAL_HEIGHT_M, type ContextProperties } from './context';
import { startDrawing } from './drawing';
import { conceptFeatures, EMPTY, envelopeFeatures, metricGrid, parcelEdges, siteShapes } from './features';
import { CONTEXT_COLORS, workspaceStyle } from './style';
import { useContextLayers } from './useContextLayers';

export type MapView = 'site' | 'existing' | 'envelope' | 'concept';
export type Interaction = 'idle' | 'draw' | 'edit' | 'frontage';

interface MapWorkspaceProps {
  readonly coordinates: Coordinates;
  readonly parcel: GeoPolygon;
  readonly site: SiteInput | null;
  readonly isIllustrative: boolean;
  readonly edgeIndex: number;
  readonly view: MapView;
  readonly interaction: Interaction;
  readonly focusRequest: number;
  readonly conceptCameraRequest: number;
  readonly envelope?: Envelope;
  readonly concept?: Concept;
  readonly roadStatus?: 'unavailable' | 'conditional';
  readonly fixture: boolean;
  readonly onParcel: (parcel: GeoPolygon, action: 'draw' | 'edit') => void;
  readonly onEdge: (index: number) => void;
  readonly onInteraction: (interaction: Interaction) => void;
  readonly onView: (view: MapView) => void;
}

const VIEWS: readonly [MapView, string][] = [
  ['site', 'Site'], ['existing', 'Existing'], ['envelope', 'Envelope'], ['concept', 'Concept'],
];

const HINTS: Record<Interaction, string> = {
  idle: '',
  draw: 'Click at least three vertices. Click the first point or press Enter to close the parcel.',
  edit: 'Drag a vertex to move it. Drag a midpoint to add a vertex, then save.',
  frontage: 'Select a numbered edge on the map or choose it in the scenario panel.',
};

function put(map: MapLibreMap, id: string, data: Parameters<GeoJSONSource['setData']>[0]) {
  map.getSource<GeoJSONSource>(id)?.setData(data);
}

function visibility(map: MapLibreMap, id: string, visible: boolean) {
  map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
}

function camera(map: MapLibreMap, plan: boolean) {
  map.jumpTo({ pitch: plan ? 0 : 52, bearing: plan ? 0 : -20 });
}

function markerElement(className: string, text: string) {
  const element = document.createElement('span');
  element.className = className;
  element.textContent = text;
  return element;
}

function boundsFor(parcel: GeoPolygon) {
  const bounds = new LngLatBounds();
  for (const lngLat of parcel.outer) bounds.extend([...lngLat]);
  return bounds;
}

function isShortViewport(map: MapLibreMap) {
  return map.getContainer().clientHeight < 480;
}

export function MapWorkspace(props: MapWorkspaceProps) {
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; });
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const tool = useRef<ReturnType<typeof startDrawing> | null>(null);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState('');
  const [drawError, setDrawError] = useState('');
  const [plan, setPlan] = useState(false);
  const [slice, setSlice] = useState<{ envelope: Envelope; index: number }>();
  const [feature, setFeature] = useState<{ properties: Partial<ContextProperties>; road: boolean }>();
  const { buildings, roads, retry } = useContextLayers();
  const {
    coordinates, parcel, site, edgeIndex, view, isIllustrative, interaction, envelope, concept, focusRequest,
    conceptCameraRequest, roadStatus, fixture,
  } = props;
  const reference = useMemo<LngLat>(() => {
    if (isIllustrative || !parcel.outer.length) return SITE_LOCATION;
    const point = boundsFor(parcel).getCenter();
    return [point.lng, point.lat];
  }, [isIllustrative, parcel]);
  const lastFocus = useRef(0);
  const editing = interaction === 'draw' || interaction === 'edit';
  const activeSlice = slice && slice.envelope === envelope ? slice.index : -1;
  const outside = useMemo(() => buildings.status === 'ready'
    ? contextOutsideParcel(buildings.data, parcel) : EMPTY, [buildings, parcel]);

  useEffect(() => {
    if (!container.current) return;
    const host = container.current;
    let instance: MapLibreMap;
    try {
      // Vite relocates the main module, so the worker needs its own asset URL.
      setWorkerUrl(mapWorkerUrl);
      instance = new MapLibreMap({
        container: host,
        style: workspaceStyle(),
        center: [...SITE_LOCATION],
        zoom: host.clientHeight < 480 ? 17.85 : 18.6,
        minZoom: 12,
        maxZoom: 21,
        pitch: 52,
        bearing: -20,
        maxPitch: 70,
        renderWorldCopies: false,
        attributionControl: false,
        canvasContextAttributes: { antialias: true },
      });
    } catch (error) {
      setMapError(error instanceof Error ? error.message : 'The browser could not initialize the map.');
      return;
    }
    map.current = instance;
    instance.addControl(new ScaleControl({ maxWidth: 90, unit: 'metric' }), 'bottom-right');
    instance.getCanvas().setAttribute('aria-label', 'Interactive 3D site map');
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(host);

    const onClick = (event: MapMouseEvent) => {
      const current = latest.current;
      if (current.interaction === 'frontage') {
        const { x, y } = event.point;
        const edge = instance.queryRenderedFeatures([[x - 9, y - 9], [x + 9, y + 9]], { layers: ['parcel-edges'] })[0];
        if (edge) current.onEdge(Number(edge.properties.index));
      } else if (current.interaction === 'idle') {
        const hit = instance.queryRenderedFeatures(event.point, { layers: ['context-building', 'context-road'] })[0];
        setFeature(hit ? { properties: hit.properties, road: hit.layer.id === 'context-road' } : undefined);
      }
    };
    instance.on('error', ({ error }) => {
      setMapError(error?.message || 'A map layer could not be rendered.');
    });
    instance.on('webglcontextlost', () => setMapError('The browser lost its WebGL context.'));
    instance.on('webglcontextrestored', () => setMapError(''));
    instance.once('load', () => {
      if (map.current !== instance) return;
      instance.on('click', onClick);
      try {
        tool.current = startDrawing(instance, (drawnParcel) => {
          // Terra Draw completes its event before React replaces the committed parcel.
          queueMicrotask(() => {
            if (map.current === instance && latest.current.interaction === 'draw') {
              latest.current.onParcel(drawnParcel, 'draw');
            }
          });
        });
      } catch (error) {
        setDrawError(error instanceof Error ? error.message : 'The parcel editor could not start.');
      }
      setReady(true);
    });

    return () => {
      observer.disconnect();
      tool.current?.dispose();
      tool.current = null;
      map.current = null;
      instance.remove();
    };
  }, []);

  useEffect(() => {
    if (!ready || !map.current) return;
    put(map.current, 'grid', metricGrid(reference, coordinates));
  }, [ready, reference, coordinates]);

  useEffect(() => {
    if (!ready || !map.current || !isIllustrative || interaction !== 'idle') return;
    const label = markerElement('site-location-marker', '313 Silom · reported point');
    const location = new Marker({ element: label, anchor: 'left', offset: [-5, 0] }).setLngLat([...SITE_LOCATION]).addTo(map.current);
    return () => { location.remove(); };
  }, [ready, isIllustrative, interaction]);

  useEffect(() => {
    const instance = map.current;
    if (!ready || !instance || focusRequest === lastFocus.current) return;
    lastFocus.current = focusRequest;
    instance.jumpTo({ center: [...reference], zoom: isShortViewport(instance) ? 17.85 : 18.6 });
  }, [ready, reference, focusRequest]);

  useEffect(() => {
    if (!ready || !map.current) return;
    if (view === 'concept' || view === 'envelope') {
      camera(map.current, false);
      setPlan(false);
    }
  }, [ready, view, conceptCameraRequest]);

  useEffect(() => {
    if (!ready || !map.current) return;
    put(map.current, 'roads', roads.status === 'ready' ? roads.data : EMPTY);
    put(map.current, 'buildings', buildings.status === 'ready' && view === 'existing' && interaction === 'idle'
      ? buildings.data : outside);
  }, [ready, buildings, roads, view, interaction, outside]);

  useEffect(() => {
    if (!ready || !map.current) return;
    put(map.current, 'site', editing ? EMPTY : siteShapes(site, parcel));
    put(map.current, 'edges', !editing && isIllustrative
      ? parcelEdges(parcel, edgeIndex)
      : EMPTY);
    if (!editing && isIllustrative && interaction !== 'frontage') {
      map.current.setFilter('parcel-edges', ['all', ['==', ['get', 'kind'], 'edge'], ['==', ['get', 'selected'], 1]]);
    } else {
      map.current.setFilter('parcel-edges', ['==', ['get', 'kind'], 'edge']);
    }
  }, [ready, site, parcel, editing, edgeIndex, isIllustrative, interaction]);

  useEffect(() => {
    if (!ready || !map.current) return;
    const showEnvelope = view === 'envelope' && !editing && !!envelope;
    const showConcept = view === 'concept' && !editing && !!concept;
    put(map.current, 'envelope', showEnvelope ? envelopeFeatures(envelope, coordinates) : EMPTY);
    put(map.current, 'concept', showConcept ? conceptFeatures(concept, coordinates) : EMPTY);
    visibility(map.current, 'envelope-3d', showEnvelope);
    visibility(map.current, 'concept-3d', showConcept);
    visibility(map.current, 'planting', showConcept);
  }, [ready, view, editing, coordinates, envelope, concept]);

  useEffect(() => {
    if (!ready || !map.current) return;
    map.current.setFilter('envelope-3d', activeSlice < 0 ? null : ['==', ['get', 'slice'], activeSlice]);
  }, [ready, activeSlice]);

  useEffect(() => {
    const instance = map.current;
    if (!ready || !instance || interaction !== 'frontage') return;
    const markers = parcel.outer.flatMap((a, i) => {
      const b = parcel.outer[(i + 1) % parcel.outer.length];
      if (!b) return [];
      const element = document.createElement('button');
      element.type = 'button';
      element.className = 'edge-marker';
      element.textContent = String(i + 1);
      element.setAttribute('aria-label', `Select map frontage edge ${i + 1}`);
      element.setAttribute('aria-pressed', String(i === edgeIndex));
      element.addEventListener('click', (event) => {
        event.stopPropagation();
        latest.current.onEdge(i);
      });
      return new Marker({ element }).setLngLat([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]).addTo(instance);
    });
    return () => { markers.forEach((marker) => marker.remove()); };
  }, [ready, interaction, parcel, edgeIndex]);

  useEffect(() => {
    const instance = map.current;
    const editor = tool.current;
    if (!ready || !instance) return;
    setFeature(undefined);
    if (interaction !== 'idle') {
      camera(instance, true);
      setPlan(true);
    }
    if (!editor) return;
    setDrawError('');
    try {
      if (interaction === 'draw') editor.draw();
      else if (interaction === 'edit') editor.edit(parcel);
      else editor.idle();
    } catch (error) {
      setDrawError(error instanceof Error ? error.message : 'The parcel editor could not start.');
    }
  }, [ready, interaction, parcel]);

  function setCamera(nextPlan: boolean) {
    if (map.current) camera(map.current, nextPlan);
    setPlan(nextPlan);
  }

  function start(next: Interaction) {
    props.onInteraction(next);
    map.current?.getCanvas().focus({ preventScroll: true });
  }

  function saveEdit() {
    const edited = tool.current?.readEdit();
    if (edited) props.onParcel(edited, 'edit');
  }

  function fit(center: LngLat, target?: GeoPolygon) {
    const instance = map.current;
    if (!instance) return;
    if (!target?.outer.length) {
      instance.jumpTo({ center: [...center], zoom: isShortViewport(instance) ? 17.85 : 18.6 });
    } else {
      instance.fitBounds(boundsFor(target), {
        padding: Math.min(isShortViewport(instance) ? 80 : 150, Math.floor(instance.getContainer().clientWidth / 4)),
        maxZoom: 19,
        duration: 0,
      });
    }
  }

  function changeView(next: MapView) {
    setFeature(undefined);
    props.onView(next);
  }

  const contextErrors = [
    buildings.status === 'error' ? { file: 'building.geojson', message: buildings.message } : null,
    roads.status === 'error' ? { file: 'segment.geojson', message: roads.message } : null,
  ].filter((error) => error !== null);
  const contextLoading = buildings.status === 'loading' || roads.status === 'loading';
  const hasContext = (buildings.status === 'ready' && buildings.data.features.length > 0)
    || (roads.status === 'ready' && roads.data.features.length > 0);
  const isOsm = [buildings, roads].some((state) => state.status === 'ready'
    && state.data.features.some(({ properties }) => properties.provenance === 'osm' || properties.provenance === 'mixed'));

  return (
    <section aria-label="Map workspace" className="map-workspace" data-map-ready={ready} data-interaction={interaction}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && interaction !== 'idle') props.onInteraction('idle');
      }}>
      <div ref={container} className="map-canvas" data-testid="map-canvas" />
      <div className="map-top">
        <div className="map-views" role="group" aria-label="Map layer view">
          {VIEWS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={view === id}
              disabled={!ready || interaction !== 'idle' || (id === 'envelope' && !envelope) || (id === 'concept' && !concept)}
              onClick={() => changeView(id)}>{label}</button>
          ))}
        </div>
        <div className="map-location">
          <span>{isIllustrative ? 'Approx.' : 'Parcel centre'}</span>
          <span>{reference[1].toFixed(5)}° N</span><span>{reference[0].toFixed(5)}° E</span>
        </div>
      </div>

      <div className="map-tools">
        {isIllustrative && interaction === 'idle' && (
          <div className="map-tool-group" role="group" aria-label="Parcel drawing tools">
            <button type="button" disabled={!ready || !tool.current} onClick={() => start('draw')}>Draw parcel</button>
            <button type="button" disabled={!ready || !tool.current} onClick={() => start('edit')}>Edit vertices</button>
            <button type="button" disabled={!ready} onClick={() => start('frontage')}>Pick frontage</button>
          </div>
        )}
        {interaction !== 'idle' && (
          <div className="map-instruction" role="status">
            <span>{drawError || HINTS[interaction]}</span>
            {interaction === 'edit' && <button type="button" disabled={!!drawError} onClick={saveEdit}>Save vertices</button>}
            <button type="button" onClick={() => props.onInteraction('idle')}>Cancel</button>
          </div>
        )}
        {view === 'envelope' && envelope && envelope.slices.length > 0 && interaction === 'idle' && (
          <label className="slice-picker">
            <span>Height above construction ground</span>
            <select aria-label="Envelope height band" value={activeSlice}
              onChange={(event) => setSlice({ envelope, index: Number(event.target.value) })}>
              <option value={-1}>All slices</option>
              {envelope.slices.map(({ baseZ, topZ }, index) => (
                <option key={index} value={index}>{formatNumber(baseZ)}–{formatNumber(topZ)} m</option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="map-camera" role="group" aria-label="Map camera">
        <button type="button" disabled={!ready || interaction !== 'idle'} onClick={() => setCamera(!plan)}
          aria-label={plan ? 'Switch to 3D camera' : 'Switch to plan camera'}>{plan ? '3D' : '2D'}</button>
        <button type="button" disabled={!ready} onClick={() => map.current?.zoomIn({ duration: 0 })} aria-label="Zoom in">+</button>
        <button type="button" disabled={!ready} onClick={() => map.current?.zoomOut({ duration: 0 })} aria-label="Zoom out">−</button>
        <button type="button" disabled={!ready} onClick={() => fit(reference, parcel)} aria-label="Fit map to parcel">⌖</button>
        <button type="button" disabled={!ready} onClick={() => map.current?.setBearing(0)} aria-label="Reset bearing to north">N</button>
      </div>

      {mapError && <div className="map-error" role="alert"><strong>Map rendering issue</strong><p>{mapError}</p></div>}
      {feature && (
        <div className="map-inspector">
          <div className="inspector-title">
            <strong>{feature.properties.name || (feature.road ? 'Road segment' : 'Building footprint')}</strong>
            <button type="button" onClick={() => setFeature(undefined)} aria-label="Close context details">×</button>
          </div>
          <div>{feature.properties.source || 'Feature provenance unavailable'}</div>
          {!feature.road && typeof feature.properties.heightM === 'number' && (
            <div>{formatNumber(feature.properties.heightM)} m · {
              feature.properties.heightBasis === 'recorded' ? 'recorded'
                : feature.properties.heightBasis === 'floor-estimate' ? 'estimated from floor count'
                  : 'neutral estimated height'
            }</div>
          )}
        </div>
      )}

      <div className="map-bottom">
        {roadStatus === 'unavailable' && (
          <div className="map-screening-note" role="status">
            <strong>Road setback and height unsupported</strong>
            <span>Screening envelope unavailable</span>
          </div>
        )}
        {view === 'envelope' && (
          <div className="map-screening-note">
            <strong>{fixture ? 'Fixture envelope' : 'Restricted low-rise screening envelope'}</strong>
            {roadStatus === 'conditional' && <span>Road setback and height screening conditional</span>}
          </div>
        )}
        {view !== 'envelope' && roadStatus === 'conditional' && (
          <div className="map-screening-note">Road setback and height screening conditional</div>
        )}
        {contextErrors.length > 0 && (
          <div className="context-alert" role="alert">
            <div><strong>Local map context unavailable</strong>
              <p title={contextErrors.map(({ file, message }) => `${file} · ${message}`).join('\n')}>
                {contextErrors.map(({ file }) => file).join(', ')}
              </p>
            </div>
            <button type="button" onClick={retry}>Retry</button>
          </div>
        )}
        {contextLoading && <div className="context-message" role="status">Loading local map context…</div>}
        {!contextLoading && !contextErrors.length && !hasContext && <div className="context-message">Local context files are empty.</div>}
        <details className="map-legend">
          <summary>Map legend</summary>
          <div className="legend-content">
            <span><i className="legend-line parcel-swatch" /> {isIllustrative ? 'Illustrative parcel' : 'Surveyed parcel'}</span>
            <span><i className="legend-line frontage-swatch" /> {roadStatus === 'unavailable' ? 'Selected edge · road alignment unavailable'
              : isIllustrative ? 'Selected frontage / assumed ROW' : 'Documented ROW'}</span>
            <span><i className="legend-line grid-swatch" /> 100 m metric grid</span>
            {view === 'envelope' && <span><i className="legend-line envelope-swatch" /> {fixture ? 'Fixture slices' : 'Low-rise screening slices'}</span>}
            {view === 'concept' && <span><i className="legend-line concept-swatch" /> Concept massing</span>}
            {hasContext && (
              <>
                {buildings.status === 'ready' && roads.status === 'ready' && (
                  <p>{formatNumber(buildings.data.features.length, 0)} building footprints · {formatNumber(roads.data.features.length, 0)} transport segments</p>
                )}
                <div className="provenance-swatches">
                  {Object.entries(CONTEXT_COLORS).map(([key, color]) => (
                    <span key={key}><i className="legend-line" style={{ background: color }} />{
                      { osm: 'OpenStreetMap', other: 'Other source', mixed: 'Mixed', unattributed: 'Unattributed' }[key]
                    }</span>
                  ))}
                </div>
                <p>Heights use recorded values, floor count × {FLOOR_HEIGHT_M} m, or a neutral {NEUTRAL_HEIGHT_M} m estimate. Select a building for details.</p>
                <p>Redevelopment views hide existing footprints that touch the parcel.</p>
              </>
            )}
          </div>
        </details>
        <nav className="map-attribution" aria-label="Map data attribution">
          {hasContext ? (
            <>
              <a href="https://overturemaps.org/" target="_blank" rel="noreferrer">Overture Maps</a>
              {isOsm && <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>}
            </>
          ) : <span>Local vector map</span>}
          <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">ODbL 1.0 (declared)</a>
          <a href={contextAssetUrl('ATTRIBUTION.md')} target="_blank" rel="noreferrer">Full data notice</a>
          <span>MapLibre</span>
        </nav>
      </div>
    </section>
  );
}
