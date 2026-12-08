import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { CONTRACT_VERSION, type GeoPolygon, type LocalProjection, type UseType } from '../contracts';
import { BANGKOK_UI_PROJECTION, createCoordinates, parcelArea, segmentLength } from '../map/coordinates';
import { MapWorkspace, type Interaction, type MapView } from '../map/MapWorkspace';
import { PARAMS } from '../rules/matrix';
import { Evidence } from './Evidence';
import type { FeasibilityWorkerFactory } from './feasibilityClient';
import { formatNumber, formatRange } from './format';
import { Checks, Issues, ResultSummary } from './Results';
import { candidateOutcome, checkedConcepts, nominalFarCeilingM2, roadScreening } from './resultMetrics';
import {
  buildScenario, demoDraft, hasDocumentedEvidence, scenarioWidth, updatedFrontage, type DocumentedSite,
} from './scenario';
import { useFeasibility } from './useFeasibility';
import './workspace.css';

export interface AppProps {
  /** Supply a fresh transport for the frozen WorkerRequest/WorkerResponse protocol. */
  readonly workerFactory?: FeasibilityWorkerFactory;
  /** Must match the fixed projection used by the worker. */
  readonly projection?: LocalProjection;
  /** Surveyed, cited geometry and site evidence, supplied by the integration. */
  readonly documentedSite?: DocumentedSite;
  /** Test harnesses must visibly identify injected fixtures. */
  readonly fixtureLabel?: string;
}

const TABS = ['scenario', 'checks', 'evidence'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = { scenario: 'Scenario', checks: 'Checks', evidence: 'Evidence' };
const USES: readonly { id: UseType; label: string }[] = [{ id: 'condo', label: 'Condo' }, { id: 'office', label: 'Office' }];

export function App({
  workerFactory, projection = BANGKOK_UI_PROJECTION, documentedSite, fixtureLabel,
}: AppProps = {}) {
  const coordinates = useMemo(() => createCoordinates(projection), [projection]);
  const [draft, setDraft] = useState(() => demoDraft(coordinates));
  const [revision, setRevision] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [interaction, setInteraction] = useState<Interaction>('idle');
  const [view, setView] = useState<MapView>('site');
  const [tab, setTab] = useState<Tab>('scenario');
  const [wantsDocumented, setWantsDocumented] = useState(false);
  const [documentedUse, setDocumentedUse] = useState<UseType>();
  const [conceptId, setConceptId] = useState('');
  const [conceptCameraRequest, setConceptCameraRequest] = useState(0);
  const [focusRequest, setFocusRequest] = useState(0);
  const sidebarContent = useRef<HTMLDivElement>(null);
  const documented = hasDocumentedEvidence(documentedSite) ? documentedSite : undefined;
  const isIllustrative = !wantsDocumented || !documented;
  const parcel = isIllustrative ? draft.parcel : documented.site.parcel;
  const use = isIllustrative ? draft.use : documentedUse ?? documented.site.use;
  const editing = interaction === 'draw' || interaction === 'edit';
  const width = scenarioWidth(draft.rowWidth);
  const site = useMemo(() => isIllustrative ? buildScenario(draft, revision, coordinates)
    : { ...documented!.site, use, revision }, [isIllustrative, documented, draft, coordinates, revision, use]);
  const needsEdge = isIllustrative && draft.edgeIndex < 0;
  const delivery = useFeasibility(workerFactory, editing || needsEdge ? null : site, revision, attempt);
  const response = delivery.kind === 'response' ? delivery.response : undefined;
  const consistent = response?.type === 'result'
    && response.envelope.revision === response.revision && response.envelope.inputHash === response.inputHash;
  const result = consistent ? response : undefined;
  const checked = useMemo(() => result ? checkedConcepts(result) : [], [result]);
  const selected = checked.find(({ concept }) => concept.id === conceptId) ?? checked[0];
  const road = editing || needsEdge ? undefined : roadScreening(site, result?.envelope);
  const envelopeAvailable = road?.status !== 'unavailable' && !!result?.envelope.slices.some(({ allowed }) => allowed.length);
  const viewAvailable = view === 'concept' ? !!selected : view === 'envelope' ? envelopeAvailable : true;
  const displayedView = interaction === 'idle' && viewAvailable ? view : 'site';
  const traceArea = useMemo(() => parcelArea(parcel, coordinates), [parcel, coordinates]);
  const nominalFar = nominalFarCeilingM2(traceArea);

  const advance = () => setRevision((value) => value + 1);

  function changeInteraction(next: Interaction) {
    if (interaction === next) return;
    setInteraction(next);
    if (next === 'draw' || next === 'edit' || editing) advance();
  }

  function changeParcel(next: GeoPolygon, action: 'draw' | 'edit') {
    const changed = action === 'draw' || JSON.stringify(draft.parcel) !== JSON.stringify(next);
    if (changed) {
      setDraft((current) => ({
        ...current,
        parcel: next,
        parcelProvenance: 'user-drawn',
        edgeIndex: action === 'draw' ? -1 : updatedFrontage(current.parcel, next, current.edgeIndex),
      }));
    }
    setView('site');
    setInteraction('idle');
    advance();
  }

  function changeEdge(index: number) {
    setInteraction('idle');
    if (draft.edgeIndex === index) return;
    setDraft((current) => ({ ...current, edgeIndex: index }));
    advance();
  }

  function changeUse(next: UseType) {
    if (next === use) return;
    if (isIllustrative) setDraft((current) => ({ ...current, use: next }));
    else setDocumentedUse(next);
    advance();
  }

  function reset() {
    setDraft(demoDraft(coordinates));
    setInteraction('idle');
    setView('site');
    setFocusRequest((value) => value + 1);
    setConceptId('');
    advance();
  }

  function switchScenario(next: boolean) {
    if (next === wantsDocumented) return;
    setWantsDocumented(next);
    setInteraction('idle');
    setView('site');
    setFocusRequest((value) => value + 1);
    setConceptId('');
    advance();
  }

  function changeTab(next: Tab) {
    setTab(next);
    sidebarContent.current?.scrollTo({ top: 0 });
  }

  function tabKeyboard(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: Tab | undefined;
    if (event.key === 'ArrowRight') next = TABS[(index + 1) % TABS.length];
    if (event.key === 'ArrowLeft') next = TABS[(index + TABS.length - 1) % TABS.length];
    if (event.key === 'Home') next = TABS[0];
    if (event.key === 'End') next = TABS.at(-1);
    if (!next) return;
    event.preventDefault();
    changeTab(next);
    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`#workspace-tab-${next}`)?.focus();
  }

  function reviewChecks() {
    changeTab('checks');
    sidebarContent.current?.parentElement?.querySelector<HTMLButtonElement>('#workspace-tab-checks')?.focus();
  }

  useEffect(() => {
    document.title = 'Bangkok Feasibility | Illustrative Silom Parcel';
  }, []);

  const computeError = delivery.kind === 'failed' || response?.type === 'error' || (response?.type === 'result' && !consistent);
  const status = editing ? 'Editing parcel'
    : needsEdge || (isIllustrative && width === null) ? 'Scenario incomplete'
    : delivery.kind === 'unavailable' ? 'Worker unavailable'
    : computeError ? 'Compute error'
    : delivery.kind === 'pending' ? 'Computing scenario'
    : response?.type === 'invalid-input' ? 'Invalid scenario'
    : result ? (selected ? 'Checked concept available' : 'No checked concept') : 'Ready for input';
  const statusTone = computeError || delivery.kind === 'unavailable' || response?.type === 'invalid-input' ? 'error'
    : delivery.kind === 'pending' ? 'pending' : 'neutral';

  function selectConcept(id: string) {
    setConceptId(id);
    setView('concept');
  }

  function viewConceptIn3D(id: string) {
    setInteraction('idle');
    selectConcept(id);
    setConceptCameraRequest((value) => value + 1);
  }

  return (
    <main className="app">
      <header className="workspace-header">
        <div className="workspace-brand">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
          <div><div className="brand-title">Bangkok Feasibility</div><div className="brand-caption">3D site screening</div></div>
        </div>
        <div className="workspace-location">
          <h1>{isIllustrative ? 'Illustrative parcel near 313 Silom Road' : 'Surveyed site'}</h1>
          <p>{isIllustrative ? 'Bangkok, Thailand · Approximate reference location' : 'Bangkok, Thailand · C-5-6'}</p>
        </div>
        <div className="workspace-status">
          <span className="status-label" data-tone={statusTone} role="status" data-testid="compute-status">{status}</span>
        </div>
      </header>
      {fixtureLabel && <div className="fixture-label">{fixtureLabel}</div>}
      <div className="workspace-layout">
        <MapWorkspace coordinates={coordinates} parcel={parcel} site={site}
          isIllustrative={isIllustrative} edgeIndex={draft.edgeIndex} view={displayedView} interaction={interaction}
          envelope={envelopeAvailable ? result?.envelope : undefined} concept={selected?.concept}
          roadStatus={road?.status} fixture={!!fixtureLabel}
          focusRequest={focusRequest} conceptCameraRequest={conceptCameraRequest}
          onParcel={changeParcel} onEdge={changeEdge} onInteraction={changeInteraction} onView={setView} />
        <aside className="sidebar" aria-label="Feasibility panel">
          <div className="sidebar-tabs" role="tablist" aria-label="Feasibility panel sections">
            {TABS.map((id, index) => (
              <button type="button" key={id} role="tab" id={`workspace-tab-${id}`}
                aria-controls={`workspace-panel-${id}`} aria-selected={tab === id}
                tabIndex={tab === id ? 0 : -1} onClick={() => changeTab(id)}
                onKeyDown={(event) => tabKeyboard(event, index)}>{TAB_LABEL[id]}</button>
            ))}
          </div>
          {road?.status === 'unavailable' && (
            <div className="road-limitation" role="status">
              <strong>Road setback and height unsupported</strong>
              <p>{road.reason} Screening envelope unavailable.</p>
            </div>
          )}
          <div ref={sidebarContent} className="sidebar-scroll">
            <div id={`workspace-panel-${tab}`} role="tabpanel" aria-labelledby={`workspace-tab-${tab}`} tabIndex={0}>
              {tab === 'scenario' && (
                <div className="panel-content">
                  <div className="panel-heading">
                    <div className="heading-line">
                      <h2>Scenario setup</h2>
                      <span className="chip" data-grade={isIllustrative ? 'illustrative' : 'primary'}>
                        {isIllustrative ? 'Illustrative' : 'Documented site'}
                      </span>
                    </div>
                    <p>{isIllustrative
                      ? 'Test hypothetical redevelopment near the reported 313 Silom location.'
                      : 'Use the supplied surveyed parcel and cited frontage evidence.'}</p>
                  </div>
                  {documented && (
                    <label className="field mode-field">
                      <span>Site mode</span>
                      <select value={isIllustrative ? 'illustrative' : 'documented'}
                        onChange={(event) => switchScenario(event.target.value === 'documented')}>
                        <option value="illustrative">Illustrative scenario</option>
                        <option value="documented">Documented site</option>
                      </select>
                    </label>
                  )}
                  {isIllustrative && (
                    <div className="evidence-callout">
                      <strong>{draft.parcelProvenance === 'synthetic-fixture' ? 'Synthetic parcel & assumed ROW' : 'User-drawn parcel & assumed ROW'}</strong>
                      <p>The appraisal provides an approximate location. This parcel, the assumed C-5-6 zoning and the editable road geometry are scenario inputs. Survey and zoning verification are pending.</p>
                    </div>
                  )}
                  <div className="form-section">
                    <fieldset className="use-field" disabled={editing}>
                      <legend>Development use</legend>
                      <div className="segmented">
                        {USES.map(({ id, label }) => (
                          <label key={id}><input type="radio" value={id} name="development-use" checked={use === id}
                            onChange={() => changeUse(id)} /><span>{label}</span></label>
                        ))}
                      </div>
                    </fieldset>
                    {isIllustrative ? (
                      <div className="road-fields">
                        <label className="field">
                          <span>Frontage edge</span>
                          <select value={draft.edgeIndex} disabled={editing} onChange={(event) => changeEdge(Number(event.target.value))}>
                            <option value={-1}>Choose an edge</option>
                            {draft.parcel.outer.map((point, index) => (
                              <option key={index} value={index}>
                                Edge {index + 1} · {formatNumber(segmentLength(point, draft.parcel.outer[(index + 1) % draft.parcel.outer.length]!, coordinates))} m
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="field">
                          <span>Scenario ROW width</span>
                          <span className="unit-input">
                            <input type="number" step="any" min="0" inputMode="decimal" value={draft.rowWidth}
                              aria-label="Scenario ROW width (m)" aria-describedby={width === null ? 'row-error' : 'row-hint'}
                              aria-invalid={width === null} disabled={editing}
                              onChange={(event) => {
                                setDraft((current) => ({ ...current, rowWidth: event.target.value }));
                                advance();
                              }} />
                            <span aria-hidden="true">m</span>
                          </span>
                        </label>
                      </div>
                    ) : (
                      <div className="site-facts documented-road">
                        <div><span>Frontage road</span><strong>{documented.site.frontageRoad.name}</strong></div>
                        <div><span>Documented ROW</span><strong>
                          {formatRange(documented.site.frontageRoad.rowWidthM.state === 'known' ? documented.site.frontageRoad.rowWidthM.value : null, 'm')}
                        </strong></div>
                      </div>
                    )}
                    {isIllustrative && (
                      width === null ? <p className="field-error" id="row-error">Enter a finite ROW width greater than zero.</p>
                        : <p className="field-note" id="row-hint">ROW is the full boundary-to-boundary width, including sidewalks.</p>
                    )}
                    <div className="site-facts">
                      <div><span>{isIllustrative ? 'Assumed zone' : 'Cited zone'}</span><strong>C-5-6</strong></div>
                      <div><span>Drawn area</span><strong>{traceArea > 0 ? `${formatNumber(traceArea, 0)} m²` : '—'}</strong></div>
                    </div>
                    <div className="nominal-far">
                      <div><strong>Nominal C-5 FAR ceiling</strong><strong>{nominalFar === undefined ? '—' : `≈ ${formatNumber(nominalFar, 0)} m²`}</strong></div>
                      <p>{PARAMS.c5.farMax}× traced site area. Conditional on zoning and site-area verification. Legal capacity requires separate review.</p>
                    </div>
                    {isIllustrative && <button type="button" className="reset-button" onClick={reset}>Reset example</button>}
                  </div>
                  {result ? (
                    <ResultSummary checked={checked} selected={selected} envelope={result.envelope} warnings={result.warnings}
                      envelopeAvailable={envelopeAvailable} road={road} candidates={candidateOutcome(result, checked.length)} fixture={!!fixtureLabel}
                      nominalFar={nominalFar} activeConceptId={displayedView === 'concept' ? selected?.concept.id : undefined}
                      onSelect={selectConcept} onView3D={viewConceptIn3D}
                      showEnvelope={() => setView('envelope')} showConcept={() => setView('concept')} showChecks={reviewChecks} />
                  ) : (
                    <section className="result-placeholder" aria-label="Feasibility result">
                      <h3>Feasibility result</h3>
                      {editing ? <p>Finish editing to compute the updated parcel.</p>
                        : needsEdge ? <p>Choose a frontage edge to compute the new parcel.</p>
                        : width === null && isIllustrative ? <p>Enter a valid scenario ROW width to continue.</p>
                        : delivery.kind === 'unavailable' ? <p>The feasibility worker is unavailable in this build. Drawing, scenario inputs and context layers are available.</p>
                        : delivery.kind === 'pending' ? <p className="pending-text"><span aria-hidden="true" /> Computing the current scenario…</p>
                        : computeError ? (
                          <div role="alert">
                            <p>{delivery.kind === 'failed' ? delivery.message : response?.type === 'error' ? response.message
                              : 'The worker returned an envelope for a different input.'}</p>
                            <button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry computation</button>
                          </div>
                        ) : response?.type === 'invalid-input' ? (
                          <div role="alert"><p>Revise the inputs below before computing again.</p><Issues issues={response.issues} /></div>
                        ) : null}
                    </section>
                  )}
                </div>
              )}
              {tab === 'checks' && <Checks selected={selected} onBack={() => changeTab('scenario')} />}
              {tab === 'evidence' && <Evidence isIllustrative={isIllustrative} site={site}
                projection={projection} parcelCitations={documented?.parcelCitations} />}
            </div>
          </div>
          <footer className="sidebar-footer">
            <span>Concept screening</span><span>Contract {CONTRACT_VERSION.split('-')[0]}</span>
          </footer>
        </aside>
      </div>
    </main>
  );
}
