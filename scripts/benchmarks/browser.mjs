import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { arch, cpus, platform, release } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, expect as playwrightExpect } from '@playwright/test';
import { preview } from 'vite';

const root = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
const desktop = { width: 1440, height: 900 };
const mobile = { width: 390, height: 844 };
const actionTimeout = 25_000;
const expect = playwrightExpect.configure({ timeout: actionTimeout });
const stages = ['normalize', 'envelope', 'generate', 'check'];
const targets = { coldVisualReady: 3000, envelope: 100, generate: 500 };
const dataFiles = ['building', 'segment'];
const fullColdSamples = 5;
const fullWidths = [6, 8, 10, 12, 16, 18, 20, 24, 30, 34];
const usage = 'Usage: node scripts/benchmarks/browser.mjs --output-dir /absolute/private/directory [--smoke]';

function installProbe() {
  const widthSelector = '[aria-label="Scenario ROW width (m)"]';
  const useSelector = '[name="development-use"]';
  const resultSelector = '[aria-label="Current feasibility result"]';
  const sourceIds = new Set(['site', 'roads', 'buildings', 'concept', 'envelope']);
  const activeView = () => document.querySelector('.map-views [aria-pressed="true"]')?.textContent ?? null;
  const longTasksSupported = PerformanceObserver.supportedEntryTypes.includes('longtask');
  const state = window.__browserBenchmark = {
    edits: [], requests: [], responses: [], dom: [], frames: [], sources: {}, lastDrawAt: null,
    longTasks: longTasksSupported ? [] : null, contextLosses: [], renderer: null,
  };

  if (longTasksSupported) {
    new PerformanceObserver((list) => {
      for (const { startTime, duration } of list.getEntries()) state.longTasks.push({ startTime, duration });
    }).observe({ type: 'longtask', buffered: true });
  }

  function input() {
    return {
      row: document.querySelector(widthSelector)?.value ?? null,
      use: document.querySelector(useSelector + ':checked')?.value ?? null,
    };
  }

  for (const [eventName, selector] of [['input', widthSelector], ['click', useSelector]]) {
    window.addEventListener(eventName, (event) => {
      if (event.target.matches?.(selector)) state.edits.push({ ...input(), at: performance.now() });
    }, true);
  }

  const metric = (result, name) => [...result.querySelectorAll('dt')]
    .find((label) => label.textContent === name)?.nextElementSibling?.textContent ?? null;
  let lastDom;
  function recordDom() {
    const map = document.querySelector('.map-workspace');
    const result = document.querySelector(resultSelector);
    const select = result?.querySelector('select');
    const snapshot = {
      ...input(), mapReady: map?.dataset.mapReady === 'true', view: activeView(),
      contextReady: !!map && !map.querySelector('.context-message, .context-alert'),
      status: document.querySelector('[data-testid="compute-status"]')?.textContent ?? null,
      hasResult: !!result, options: select ? [...select.options].map(({ value }) => value) : [],
      selected: select?.value ?? null, highest: result ? metric(result, 'Highest point') : null,
      gfa: result ? metric(result, 'Counted GFA') : null,
    };
    const signature = JSON.stringify(snapshot);
    if (signature !== lastDom) {
      const milestone = { ...snapshot, index: state.dom.length, at: performance.now(), frameAt: null };
      state.dom.push(milestone);
      requestAnimationFrame(() => requestAnimationFrame(() => { milestone.frameAt = performance.now(); }));
      lastDom = signature;
    }
  }
  new MutationObserver(recordDom).observe(document, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ['data-map-ready', 'aria-pressed'],
  });
  window.addEventListener('change', (event) => {
    // A select can change its live value without mutating any HTML attributes.
    if (event.target.matches?.(resultSelector + ' select')) requestAnimationFrame(recordDom);
  }, true);

  const postMessage = Worker.prototype.postMessage;
  const observedWorkers = new WeakSet();
  const pendingLoads = new WeakMap();
  let loadOrder = 0;

  function receive({ data, currentTarget }) {
    if (!data || typeof data !== 'object') return;
    const at = performance.now();
    if (data.type === '<response>') {
      const pending = pendingLoads.get(currentTarget);
      const generation = pending?.get(data.id);
      pending?.delete(data.id);
      if (generation && state.sources[generation.source] === generation
          && !data.error && data.data && !data.data.abandoned) {
        generation.loadedAt = at;
        generation.loadOrder = ++loadOrder;
      }
      return;
    }
    if (!['result', 'invalid-input', 'error'].includes(data.type) || !Number.isInteger(data.revision)) return;
    const response = { at, type: data.type, revision: data.revision };
    if (data.type === 'result') {
      const reportByConcept = new Map(data.reports.map((report) => [report.conceptId, report]));
      Object.assign(response, {
        inputHash: data.inputHash,
        envelopeMatches: data.envelope.revision === data.revision && data.envelope.inputHash === data.inputHash,
        bands: data.envelope.slices.filter(({ allowed }) => allowed.length > 0).length,
        envelopeFeatureCount: data.envelope.slices.reduce((sum, { allowed }) => sum + allowed.length, 0),
        areaUpperBoundM2: data.envelope.areaUpperBoundM2,
        timingsMs: data.timingsMs,
        concepts: data.concepts.map((concept) => {
          const report = reportByConcept.get(concept.id);
          return {
            id: concept.id, kind: concept.kind, use: concept.use, revision: concept.revision,
            inputHash: concept.inputHash, buildingIds: concept.buildings.map(({ id }) => id),
            highest: Math.max(...concept.buildings.map(({ highestZ }) => highestZ)),
            massCount: concept.buildings.reduce((sum, { masses }) => sum + masses.length, 0),
            reportMatches: report?.revision === data.revision && report.inputHash === data.inputHash,
            overall: report?.overall.status, openRules: report?.overall.open,
            gfa: report?.results.find(({ ruleId, subject }) => ruleId === 'c5.far' && subject.kind === 'site')?.actual,
          };
        }),
        reportCount: data.reports.length,
      });
    } else {
      response.detail = data.issues ?? data.message;
    }
    state.responses.push(response);
  }

  Worker.prototype.postMessage = function (message, ...rest) {
    const payload = message?.data;
    const source = payload?.source;
    const sourceLoad = message?.type === 'LD' && payload?.type === 'geojson' && sourceIds.has(source);
    if (message?.type === 'compute' || sourceLoad) {
      if (!observedWorkers.has(this)) {
        this.addEventListener('message', receive, true);
        observedWorkers.add(this);
      }
      if (message.type === 'compute') {
        const { site, revision } = message;
        const ring = site.parcel.outer;
        const turns = ring.map(([x, y], index) => {
          const [px, py] = ring[(index + ring.length - 1) % ring.length];
          const [nx, ny] = ring[(index + 1) % ring.length];
          return (x - px) * (ny - y) - (y - py) * (nx - x);
        });
        const far = site.frontageRoad.farBoundary.value;
        state.requests.push({
          revision, at: performance.now(), row: String(site.frontageRoad.rowWidthM.value.min),
          use: site.use, vertices: ring.length, concave: turns.some((turn) => turn < 0) && turns.some((turn) => turn > 0),
          farKey: far ? JSON.stringify([far.a, far.b]) : null,
        });
      } else {
        // The pinned MapLibre build sends inline GeoJSON in LD. Its reply only
        // acknowledges source ingestion, so identify the data from the post.
        const postedAt = performance.now();
        const features = payload.data?.type === 'FeatureCollection' && Array.isArray(payload.data.features)
          ? payload.data.features : [];
        const generation = { source, postedAt, loadedAt: null, featureCount: features.length };
        if (source === 'site') {
          const far = features.find(({ properties }) => properties?.kind === 'far')?.geometry?.coordinates;
          generation.farKey = far ? JSON.stringify(far) : null;
          generation.hasParcel = features.some(({ properties }) => properties?.kind === 'parcel');
        }
        if (source === 'concept') {
          generation.buildingIds = [...new Set(features.map(({ properties }) => properties?.buildingId).filter(Boolean))];
        }
        if (!pendingLoads.has(this)) pendingLoads.set(this, new Map());
        pendingLoads.get(this).set(message.id, generation);
        // Invalidate the previous acknowledgement as soon as a newer load posts.
        state.sources[source] = generation;
      }
    }
    if (message?.type === '<cancel>') pendingLoads.get(this)?.delete(message.id);
    return Reflect.apply(postMessage, this, [message, ...rest]);
  };

  window.addEventListener('webglcontextlost', () => state.contextLosses.push(performance.now()), true);
  const drawElements = WebGL2RenderingContext.prototype.drawElements;
  let drawInCurrentTask = false;
  WebGL2RenderingContext.prototype.drawElements = function (...args) {
    const result = Reflect.apply(drawElements, this, args);
    if (!drawInCurrentTask && this.canvas.classList?.contains('maplibregl-canvas')) {
      if (!state.renderer) {
        const info = this.getExtension('WEBGL_debug_renderer_info');
        state.renderer = {
          version: this.getParameter(this.VERSION),
          renderer: this.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : this.RENDERER),
        };
      }
      const drawAt = performance.now();
      const view = activeView();
      // Preserve event order even if a source acknowledgement and a draw share a clock tick.
      const draw = { drawAt, view, loadOrder };
      state.lastDrawAt = drawAt;
      drawInCurrentTask = true;
      queueMicrotask(() => { drawInCurrentTask = false; });
      requestAnimationFrame(() => requestAnimationFrame(() => state.frames.push({ ...draw, at: performance.now() })));
    }
    return result;
  };
}

function watch(context, page, origin, label) {
  const seen = { label, console: [], pageErrors: [], networkFailures: [], httpErrors: [], external: [], data: [] };
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) {
      seen.console.push({ type: message.type(), text: message.text(), url: message.location().url });
    }
  });
  page.on('pageerror', (error) => seen.pageErrors.push(error.message));
  page.on('crash', () => seen.pageErrors.push('Page crashed'));
  function markExternal(address) {
    const url = new URL(address);
    if (['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) && url.origin !== origin) {
      seen.external.push(address);
    }
  }
  context.on('request', (request) => markExternal(request.url()));
  page.on('websocket', (socket) => markExternal(socket.url()));
  context.on('requestfailed', (request) => seen.networkFailures.push({ url: request.url(), error: request.failure()?.errorText }));
  context.on('response', (response) => {
    const url = new URL(response.url());
    if (response.status() >= 400) seen.httpErrors.push({ url: response.url(), status: response.status() });
    if (url.origin === origin && dataFiles.some((name) => url.pathname === `/data/${name}.geojson`)) {
      seen.data.push({ file: url.pathname, status: response.status() });
    }
  });
  return seen;
}

const map = (page) => page.getByRole('region', { name: 'Map workspace' });
const mapView = (page, name) => map(page).getByRole('button', { name, exact: true });
const result = (page) => page.getByRole('region', { name: 'Current feasibility result' });
const option = (page) => result(page).getByRole('combobox', { name: 'Checked concept' });
const width = (page) => page.getByRole('spinbutton', { name: 'Scenario ROW width (m)' });
const status = (page) => page.getByTestId('compute-status');
const drawnArea = (page) => page.locator('.site-facts').filter({ hasText: 'Drawn area' }).locator('strong').last();
const panel = (page, name) => page.getByRole('tabpanel', { name, exact: true });

async function observation(page, predicate, data) {
  const handle = await page.waitForFunction(predicate, data, { timeout: actionTimeout });
  try {
    return await handle.jsonValue();
  } finally {
    await handle.dispose();
  }
}

async function waitForResult(page, expected) {
  return observation(page, ({ after, row, use }) => {
    const { requests, responses, dom } = window.__browserBenchmark;
    const request = requests.at(-1);
    if (!request || request.at < after || request.row !== row || request.use !== use) return false;
    const response = responses.findLast((entry) => entry.revision === request.revision);
    if (!response) return false;
    if (response.type !== 'result') return { request, response };
    const ids = response.concepts.map(({ id }) => id);
    const matches = (entry) => entry?.at >= response.at && entry.row === row && entry.use === use
      && entry.hasResult && entry.options.length === ids.length && ids.every((id, index) => entry.options[index] === id)
      && (ids.length ? ids.includes(entry.selected) : entry.selected === null)
      && entry.status === (ids.length ? 'Checked concept available' : 'No checked concept');
    if (!matches(dom.at(-1))) return false;
    const milestone = dom.find(matches);
    return milestone && { request, response, dom: milestone };
  }, expected);
}

function checkResult(observed) {
  const { request, response, dom } = observed;
  assert.equal(response.type, 'result', JSON.stringify(response));
  assert.equal(response.revision, request.revision);
  assert(response.envelopeMatches && response.inputHash, 'Envelope identity does not match the response');
  assert.equal(response.reportCount, response.concepts.length, 'Expected one independent report per concept');
  for (const key of stages) assert(Number.isFinite(response.timingsMs[key]) && response.timingsMs[key] >= 0);
  for (const concept of response.concepts) {
    assert(concept.revision === request.revision && concept.inputHash === response.inputHash && concept.reportMatches);
    assert.equal(concept.use, request.use);
    assert.equal(concept.overall, 'conditional');
    assert(concept.openRules.length > 0, 'Illustrative result should retain open rules');
    assert(concept.buildingIds.length > 0, 'Checked concept should contain a building');
    assert(concept.massCount > 0 && concept.highest > 0 && concept.highest <= 22.001, 'Invalid low-rise massing');
  }
  if (dom.selected) checkMetrics(dom, response.concepts.find(({ id }) => id === dom.selected));
}

const numberFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const heightText = ({ highest }) => `${numberFormat.format(highest)} m`;
function gfaText({ gfa }) {
  assert(gfa && gfa.min > 0 && gfa.max <= 10_000, 'Expected positive checked GFA within low-rise screening');
  const low = numberFormat.format(gfa.min);
  const high = numberFormat.format(gfa.max);
  return `${low === high ? low : `${low}–${high}`} m²`;
}

function checkMetrics(dom, concept) {
  assert(concept, 'Selected concept is missing from the current worker response');
  assert.equal(dom.highest, heightText(concept));
  assert.equal(dom.gfa, gfaText(concept));
}

async function mapCheckpoint(page, observed, { view = 'Site', minAt = 0, siteSince = 0, cold = false } = {}) {
  const { request, response, dom: milestone } = observed;
  const buildingIds = view === 'Concept'
    ? response.concepts.find(({ id }) => id === milestone.selected)?.buildingIds : [];
  assert(view !== 'Concept' || buildingIds?.length, 'Concept checkpoint requires the selected worker building IDs');
  assert(request.farKey, 'Map checkpoint requires the worker request’s far ROW boundary');
  return observation(page, ({ view, minAt, siteSince, cold, revision, responseAt, farKey, buildingIds,
    envelopeFeatureCount, domIndex }) => {
    const { requests, sources, dom, frames, renderer } = window.__browserBenchmark;
    const result = dom[domIndex];
    const latest = dom.at(-1);
    if (requests.at(-1)?.revision !== revision || !result?.frameAt || !renderer || !latest?.mapReady
        || latest.view !== view || !latest.hasResult || latest.status !== result.status || latest.row !== result.row
        || latest.use !== result.use || latest.selected !== result.selected
        || latest.highest !== result.highest || latest.gfa !== result.gfa
        || latest.options.length !== result.options.length
        || !result.options.every((id, index) => latest.options[index] === id)) return false;
    const ready = cold ? dom.find((entry) => entry.mapReady && entry.contextReady) : null;
    if (cold && (!latest.contextReady || !ready?.frameAt)) return false;
    const site = sources.site;
    if (!site?.hasParcel || site.farKey !== farKey || site.postedAt < siteSince) return false;
    const relevant = [site];
    if (cold) relevant.push(sources.roads, sources.buildings);
    if (view === 'Envelope') {
      const envelope = sources.envelope;
      if (!envelope || envelope.postedAt < Math.max(minAt, responseAt)
          || envelope.featureCount !== envelopeFeatureCount) return false;
      relevant.push(envelope);
    }
    if (view === 'Concept') {
      const concept = sources.concept;
      if (!concept || concept.postedAt < Math.max(minAt, responseAt) || concept.buildingIds.length !== buildingIds.length
          || !buildingIds.every((id) => concept.buildingIds.includes(id))) return false;
      relevant.push(concept);
    }
    if (relevant.some((source) => !Number.isFinite(source?.loadedAt) || source.featureCount <= 0)) return false;
    const after = Math.max(minAt, ...relevant.map(({ loadedAt }) => loadedAt));
    const requiredLoadOrder = Math.max(...relevant.map(({ loadOrder }) => loadOrder));
    const frame = frames.find((entry) => entry.view === view && entry.drawAt >= after && entry.loadOrder >= requiredLoadOrder);
    return frame && { drawAt: frame.drawAt, at: Math.max(frame.at, result.frameAt, ready?.frameAt ?? 0),
      renderer, sources: relevant };
  }, { view, minAt, siteSince, cold, revision: request.revision, responseAt: response.at, farKey: request.farKey,
    buildingIds, envelopeFeatureCount: response.envelopeFeatureCount, domIndex: milestone.index }).catch((error) => {
    throw new Error(`${view} source-load/draw checkpoint for revision ${request.revision} failed. ${error.message}`, { cause: error });
  });
}

function timings(observed, start, visual) {
  const { request, response, dom } = observed;
  return {
    start, revision: request.revision, row: request.row, use: request.use, inputHash: response.inputHash,
    geometry: { vertices: request.vertices, concave: request.concave, bands: response.bands,
      areaUpperBoundM2: response.areaUpperBoundM2, alternatives: response.concepts.map(({ kind, highest, massCount, overall, openRules }) => (
        { kind, highest, massCount, overall, openRules })) },
    ms: {
      toRequest: request.at - start, requestToResponse: response.at - request.at, responseToResultDom: dom.at - response.at,
      toResultDom: dom.at - start, toMapDraw: visual.drawAt - start, toVisualCheckpoint: visual.at - start,
      ...response.timingsMs, workerStageSum: Object.values(response.timingsMs).reduce((sum, time) => sum + time, 0),
    },
    mapSources: visual.sources,
  };
}

async function checkLayout(page, viewport) {
  const box = await map(page).boundingBox();
  const canvas = await page.getByLabel('Interactive 3D site map').boundingBox();
  const overflow = await page.evaluate(() => ({
    viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth,
    sidebar: document.querySelector('.sidebar-scroll').scrollWidth - document.querySelector('.sidebar-scroll').clientWidth,
  }));
  assert(box && box.height >= 340 && box.width > viewport.width * 0.6 && canvas?.width > 0 && canvas.height > 0);
  assert(overflow.document <= overflow.viewport && overflow.body <= overflow.viewport && overflow.sidebar <= 1,
    `Horizontal layout overflow at ${viewport.width}px: ${JSON.stringify(overflow)}`);
  return { viewport, map: box, canvas, overflow };
}

async function verifyContext(page, manifest) {
  await mapView(page, 'Existing').click();
  await expect(mapView(page, 'Existing')).toHaveAttribute('aria-pressed', 'true');
  const legend = map(page).getByText('Map legend', { exact: true });
  await legend.click();
  const counts = dataFiles.map((name) => manifest.files[name].feature_count.toLocaleString('en'));
  await expect(map(page).getByText(`${counts[0]} building footprints · ${counts[1]} transport segments`, { exact: true })).toBeVisible();
  await legend.click();
}

async function alternatives(page, observed, requireTwo = false) {
  const { response } = observed;
  if (requireTwo) assert.deepEqual(response.concepts.map(({ kind }) => kind), ['broad-lower-block', 'stepped-block']);
  const comparison = result(page).getByRole('table', { name: 'Compare checked concepts', exact: true });
  const compare = response.concepts.length > 1;
  await expect(comparison).toHaveCount(compare ? 1 : 0);
  if (!response.concepts.length) return [];
  const labels = { 'broad-lower-block': 'Broad lower block', 'stepped-block': 'Stepped block', tower: 'Tower' };
  const choices = response.concepts.map((concept, index) => {
    const name = `${labels[concept.kind]} · ${index + 1}`;
    const button = compare ? comparison.getByRole('button', { name: `View 3D for ${name}`, exact: true })
      : result(page).getByRole('button', { name: 'View concept', exact: true });
    return { concept, name, button };
  });
  if (compare) {
    const cells = (name) => comparison.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) })
      .getByRole('cell');
    await expect(cells('Top height')).toHaveText(response.concepts.map(heightText));
    await expect(cells('Counted floor area')).toHaveText(response.concepts.map(gfaText));
    await expect(cells('Assessment')).toHaveText(response.concepts.map(() => 'Conditional'));
  }
  // Switch away from the current choice first, then finish on the original choice.
  const current = await option(page).inputValue();
  const order = [...choices.filter(({ concept }) => concept.id !== current), ...choices.filter(({ concept }) => concept.id === current)];
  const selected = [];
  for (const { concept, name, button } of order) {
    const start = await page.evaluate(() => performance.now());
    await button.click();
    await expect(option(page)).toHaveValue(concept.id);
    await expect(option(page).locator('option:checked')).toHaveText(name);
    if (compare) {
      await expect(comparison.getByRole('button', { pressed: true })).toHaveCount(1);
      await expect(button).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(mapView(page, 'Concept')).toHaveAttribute('aria-pressed', 'true');
    await expect(map(page).getByRole('button', { name: 'Switch to plan camera', exact: true })).toBeEnabled();
    const dom = await observation(page, (id) => {
      const latest = window.__browserBenchmark.dom.at(-1);
      return latest?.selected === id && latest;
    }, concept.id);
    checkMetrics(dom, concept);
    const frame = await mapCheckpoint(page, { ...observed, dom }, { view: 'Concept', minAt: start });
    selected.push({ kind: concept.kind, highest: concept.highest, mapSources: frame.sources });
  }
  return selected;
}

async function capture(page, directory, viewport) {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.querySelector('.sidebar-scroll').scrollTop = 0;
    document.activeElement?.blur();
  });
  await observation(page, () => {
    const { lastDrawAt } = window.__browserBenchmark;
    return Number.isFinite(lastDrawAt) && performance.now() - lastDrawAt >= 150;
  });
  await expect(page.getByLabel('Interactive 3D site map', { exact: true })).toBeInViewport({ ratio: 0.9 });
  const name = `app-${viewport.width}x${viewport.height}.png`;
  const png = await page.screenshot({ fullPage: false, scale: 'css', timeout: actionTimeout });
  assert.equal(png.readUInt32BE(16), viewport.width, 'Unexpected PNG width');
  assert.equal(png.readUInt32BE(20), viewport.height, 'Unexpected PNG height');
  await writeFile(join(directory, name), png, { flag: 'wx', mode: 0o600 });
  return name;
}

async function verifyConditional(page) {
  await expect(result(page).getByText('Concept-stage conditional', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Checks' }).click();
  const checks = panel(page, 'Checks');
  const zone = checks.locator('.rule-row > summary').filter({
    has: page.getByText('Parcel lies wholly inside C-5-6', { exact: true }),
  });
  await expect(zone.getByText('Unknown', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Evidence' }).click();
  await expect(panel(page, 'Evidence').getByText('Parcel containment within C-5-6 has not been established.', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Scenario' }).click();
}

async function load(page, origin) {
  const navigation = await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: actionTimeout });
  assert.equal(navigation?.status(), 200);
  const observed = await waitForResult(page, { after: 0, row: '34', use: 'condo' });
  checkResult(observed);
  assert.equal(observed.request.revision, 0);
  assert(!observed.request.concave && observed.request.vertices === 4 && observed.response.bands > 0);
  assert.equal(observed.response.concepts.length, 2);
  const visual = await mapCheckpoint(page, observed, { cold: true });
  const navigationEntry = await page.evaluate(() => {
    const { startTime, responseStart, domContentLoadedEventEnd } = performance.getEntriesByType('navigation')[0];
    return { startTime, responseStart, domContentLoadedEventEnd };
  });
  const sample = timings(observed, navigationEntry.startTime, visual);
  sample.ms.navigationResponseStart = navigationEntry.responseStart;
  sample.ms.domContentLoaded = navigationEntry.domContentLoadedEventEnd;
  const milestones = await page.evaluate(() => {
    const { dom } = window.__browserBenchmark;
    return { mapReady: dom.find((entry) => entry.mapReady)?.at, contextReady: dom.find((entry) => entry.contextReady)?.at };
  });
  Object.assign(sample.ms, milestones);
  return { observed, sample, renderer: visual.renderer };
}

async function withPage(browser, origin, viewport, label, report, run) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(actionTimeout);
  page.setDefaultNavigationTimeout(actionTimeout);
  await context.addInitScript(installProbe);
  const diagnostics = watch(context, page, origin, label);
  report.diagnostics.push(diagnostics);
  try {
    await run(page);
    for (const file of dataFiles) {
      assert(diagnostics.data.some((entry) => entry.file === `/data/${file}.geojson` && entry.status === 200),
        `Expected a successful local response for ${file}.geojson`);
    }
    await expect(map(page).getByRole('alert')).toHaveCount(0);
  } catch (error) {
    diagnostics.failure = error.message;
    throw error;
  } finally {
    if (!page.isClosed()) {
      try {
        Object.assign(diagnostics, await page.evaluate(() => {
          const probe = window.__browserBenchmark;
          return probe ? { longTasks: probe.longTasks, contextLosses: probe.contextLosses, renderer: probe.renderer,
            lastStatus: probe.dom.at(-1)?.status, lastRequest: probe.requests.at(-1), lastResponse: probe.responses.at(-1),
            lastDom: probe.dom.at(-1), sources: probe.sources, lastDrawAt: probe.lastDrawAt,
            lastFrame: probe.frames.at(-1) } : {};
        }));
        const { longTasks } = diagnostics;
        if (longTasks) {
          diagnostics.longTaskSummary = {
            count: longTasks.length,
            totalMs: longTasks.reduce((sum, task) => sum + task.duration, 0),
            maxMs: Math.max(0, ...longTasks.map(({ duration }) => duration)),
          };
        }
      } catch (error) {
        diagnostics.probeError = error.message;
      }
    }
    await context.close();
  }
}

async function drawConcave(page, desktopInitial) {
  await map(page).getByRole('button', { name: 'Draw parcel', exact: true }).click();
  await expect(status(page)).toHaveText('Editing parcel');
  await expect(result(page)).toHaveCount(0);
  await expect(map(page).getByRole('button', { name: 'Cancel' })).toBeVisible();
  const canvas = await page.getByLabel('Interactive 3D site map').boundingBox();
  assert(canvas && canvas.width > 350 && canvas.height > 350);
  const cx = canvas.x + canvas.width / 2;
  const cy = canvas.y + canvas.height / 2;
  const vertices = [[-112, 70], [112, 70], [112, -70], [35, -70], [35, 8], [-35, 8], [-35, -70], [-112, -70]];
  for (const [x, y] of vertices) await page.mouse.click(cx + x, cy + y);
  await page.keyboard.press('Enter');
  await expect(panel(page, 'Scenario').getByText('User-drawn parcel & assumed ROW', { exact: true })).toBeVisible();
  await expect(status(page)).toHaveText('Scenario incomplete');
  await expect(result(page)).toHaveCount(0);
  const area = await drawnArea(page).textContent();
  assert.match(area, /^[1-9][\d,]* m²$/);
  assert.notEqual(area, '4,864 m²');

  const frontage = page.getByLabel('Frontage edge');
  await frontage.selectOption('4');
  await expect(map(page).getByText('Road setback and height unsupported', { exact: true })).toBeVisible();
  await expect(mapView(page, 'Envelope')).toBeDisabled();
  await expect(result(page).getByRole('button', { name: 'View envelope' })).toBeDisabled();

  const after = await page.evaluate(() => performance.now());
  await frontage.selectOption('0');
  const observed = await waitForResult(page, { after, row: desktopInitial.request.row, use: desktopInitial.request.use });
  checkResult(observed);
  assert(observed.request.concave && observed.request.vertices === vertices.length && observed.response.bands > 0);
  assert.notEqual(observed.response.inputHash, desktopInitial.response.inputHash);
  await expect(mapView(page, 'Envelope')).toBeEnabled();
  const beforeEnvelope = await page.evaluate(() => performance.now());
  await mapView(page, 'Envelope').click();
  await expect(page.getByRole('combobox', { name: 'Envelope height band' })).toBeVisible();
  await mapCheckpoint(page, observed, { view: 'Envelope', minAt: beforeEnvelope });
  if (!observed.response.concepts.length) await mapView(page, 'Site').click();
  return { area, observed, vertices };
}

async function checkStale(page, after, initial) {
  const history = await page.evaluate((at) => {
    const { edits, requests, responses, dom } = window.__browserBenchmark;
    return {
      edits: edits.filter((event) => event.at >= at),
      requests: requests.filter((entry) => entry.at >= at),
      responses: responses.filter((entry) => entry.at >= at),
      dom: dom.filter((entry) => entry.at >= at),
    };
  }, after);
  for (const snapshot of history.dom.filter(({ hasResult }) => hasResult)) {
    if (!history.edits.some((edit) => edit.at <= snapshot.at)) continue;
    const request = history.requests.findLast(({ at }) => at <= snapshot.at);
    assert(request && request.row === snapshot.row && request.use === snapshot.use,
      `Displayed a result before a matching request: ${JSON.stringify(snapshot)}`);
    const response = history.responses.find(({ revision, at }) => revision === request.revision && at <= snapshot.at);
    assert(response?.type === 'result', `Displayed a result before the matching response for revision ${request.revision}`);
    assert.deepEqual(snapshot.options, response.concepts.map(({ id }) => id), 'Displayed stale concept options');
    if (snapshot.selected) checkMetrics(snapshot, response.concepts.find(({ id }) => id === snapshot.selected));
  }
  assert(history.requests.every((entry, index) =>
    entry.revision > (history.requests[index - 1]?.revision ?? initial.revision)), 'Non-monotonic worker revisions');
  return history;
}

async function liveEdits(page, initial, samples, widths) {
  // Ten distinct widths, each paired with a use switch and a return to the original use.
  // The width bands exercise the road rules on both sides of their discontinuities.
  const measureConcept = initial.response.concepts.length > 0;
  let previous = initial;
  const sequenceStart = await page.evaluate(() => performance.now());
  for (const row of widths.map(String)) {
    const middleUse = previous.request.use === 'condo' ? 'office' : 'condo';
    for (const edit of [{ row, use: previous.request.use }, { row, use: middleUse }, { row, use: previous.request.use }]) {
      const after = await page.evaluate(() => performance.now());
      if (edit.row !== previous.request.row) {
        await width(page).fill(edit.row);
      } else {
        const label = edit.use === 'office' ? 'Office' : 'Condo';
        const use = panel(page, 'Scenario').getByRole('group', { name: 'Development use', exact: true });
        await use.getByText(label, { exact: true }).click();
        await expect(use.getByRole('radio', { name: label, exact: true })).toBeChecked();
      }
      const observed = await waitForResult(page, { after, ...edit });
      checkResult(observed);
      assert.equal(observed.request.vertices, initial.request.vertices, 'A ROW/use edit changed parcel topology');
      assert.notEqual(observed.response.inputHash, previous.response.inputHash);
      const start = await page.evaluate(({ after, row, use }) =>
        window.__browserBenchmark.edits.find((entry) => entry.at >= after && entry.row === row && entry.use === use)?.at,
      { after, ...edit });
      assert(Number.isFinite(start) && start <= observed.request.at, 'Edit event was not observed before the worker post');
      const selected = measureConcept && observed.dom.selected;
      const visual = await mapCheckpoint(page, observed, { view: selected ? 'Concept' : 'Site', minAt: start, siteSince: start });
      samples.push({ ...timings(observed, start, visual), mapView: selected ? 'concept' : 'site' });
      previous = observed;
    }
  }
  const sequential = await checkStale(page, sequenceStart, initial.request);
  assert.equal(sequential.edits.length, widths.length * 3, 'Expected three observed input changes per width');
  assert.equal(sequential.requests.length, sequential.edits.length, 'Expected one worker request per serial edit');
  return previous;
}

async function checkBurstAndInvalid(page, previous) {
  const after = await page.evaluate(() => performance.now());
  const burst = ['16', '9', '24'];
  for (const row of burst) await width(page).fill(row);
  const final = await waitForResult(page, { after, row: burst.at(-1), use: previous.request.use });
  checkResult(final);
  const history = await checkStale(page, after, previous.request);
  assert.deepEqual(history.edits.map(({ row }) => row), burst);
  assert.equal(history.requests.at(-1)?.revision, final.request.revision);

  const invalidStart = await page.evaluate(() => performance.now());
  await width(page).fill('0');
  await expect(status(page)).toHaveText('Scenario incomplete');
  await expect(width(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(result(page)).toHaveCount(0);
  await expect(mapView(page, 'Concept')).toBeDisabled();
  const recoveryStart = await page.evaluate(() => performance.now());
  await width(page).fill('24');
  const recovery = await waitForResult(page, { after: recoveryStart, row: '24', use: previous.request.use });
  checkResult(recovery);
  const invalidRequests = await page.evaluate(({ from, to }) =>
    window.__browserBenchmark.requests.filter(({ at }) => at >= from && at < to).length,
  { from: invalidStart, to: recoveryStart });
  assert.equal(invalidRequests, 0, 'Incomplete zero-ROW input reached the worker');
  assert.equal(recovery.response.inputHash, final.response.inputHash, 'The same scenario did not recover the same input hash');
  return { editedWidths: burst, sentWidths: history.requests.map(({ row }) => row),
    observedResultCommits: history.dom.filter(({ hasResult }) => hasResult).length, invalidRow: 0, recoveredRevision: recovery.request.revision };
}

function summarize(samples) {
  const output = {};
  const nearestRank = (numbers, q) => numbers[Math.ceil(q * numbers.length) - 1];
  if (!samples.length) return output;
  for (const key of Object.keys(samples[0].ms)) {
    const values = samples.map(({ ms }) => ms[key]).filter(Number.isFinite).sort((a, b) => a - b);
    if (values.length) output[key] = { n: values.length, p50: nearestRank(values, 0.5), p95: nearestRank(values, 0.95) };
  }
  return output;
}

function outcome(metrics, key, targetMs, expectedSamples) {
  const { n = 0, p95 = null } = metrics[key] ?? {};
  return { targetMs, p95, n, met: n === expectedSamples ? p95 <= targetMs : null };
}

async function runBenchmark(browser, origin, directory, report, manifest) {
  const smoke = report.mode === 'smoke';
  const coldRuns = smoke ? 1 : fullColdSamples;
  const widths = smoke ? fullWidths.slice(0, 1) : fullWidths;
  for (let index = 0; index < coldRuns; index++) {
    await withPage(browser, origin, desktop, `cold-desktop-${index + 1}`, report, async (page) => {
      const { observed: baseline, sample, renderer } = await load(page, origin);
      report.samples.cold.push(sample);
      report.webgl = renderer;
      if (index !== coldRuns - 1) return;
      await expect(drawnArea(page)).toHaveText('4,864 m²');
      await verifyContext(page, manifest);
      report.layout.push(await checkLayout(page, desktop));
      report.qa.defaultAlternatives = await alternatives(page, baseline, true);
      await verifyConditional(page);
      report.screenshots.push(await capture(page, directory, desktop));

      await liveEdits(page, baseline, report.samples.default, widths);

      const beforeReset = await page.evaluate(() => performance.now());
      await page.getByRole('button', { name: 'Reset example' }).click();
      const reset = await waitForResult(page, { after: beforeReset, row: '34', use: 'condo' });
      checkResult(reset);
      const concave = await drawConcave(page, reset);
      report.qa.concave = { area: concave.area, canvasOffsets: concave.vertices,
        alternatives: await alternatives(page, concave.observed) };
      const lastConcave = await liveEdits(page, concave.observed, report.samples.concave, widths);
      report.qa.burstAndInvalid = await checkBurstAndInvalid(page, lastConcave);
    });
  }
  await withPage(browser, origin, mobile, 'mobile-layout', report, async (page) => {
    const { observed: baseline } = await load(page, origin);
    report.layout.push(await checkLayout(page, mobile));
    await alternatives(page, baseline, true);
    report.screenshots.push(await capture(page, directory, mobile));
  });
  for (const seen of report.diagnostics) {
    const optionalIcon = (entry) => entry.url === origin + '/favicon.ico';
    assert(!seen.console.some((entry) => entry.type === 'error' && !optionalIcon(entry)) && !seen.pageErrors.length
      && !seen.external.length && !seen.networkFailures.some((entry) => !optionalIcon(entry))
      && !seen.httpErrors.some((entry) => !optionalIcon(entry))
      && !seen.contextLosses?.length, `Browser errors in ${seen.label}. See report.json diagnostics.`);
  }
}

async function outputDirectory(value) {
  assert(value && isAbsolute(value), usage);
  const parent = await realpath(value);
  const pathFromRepo = relative(root, parent);
  assert(pathFromRepo === '..' || pathFromRepo.startsWith(`..${sep}`) || isAbsolute(pathFromRepo),
    'Choose an output directory outside the checkout');
  return mkdtemp(join(parent, 'gm-browser-'));
}

async function main() {
  const { values } = parseArgs({ options: {
    'output-dir': { type: 'string' }, smoke: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    process.stdout.write(usage + '\n');
    return;
  }
  assert(values['output-dir'] && isAbsolute(values['output-dir']), usage);

  const dist = join(root, 'dist');
  await Promise.all(['index.html', 'data/manifest.json', ...dataFiles.map((name) => `data/${name}.geojson`)].map(async (file) => {
    await access(join(dist, file), constants.R_OK).catch(() => { throw new Error(`Missing dist/${file}. Run npm run build first.`); });
  }));
  const manifest = JSON.parse(await readFile(join(dist, 'data/manifest.json'), 'utf8'));
  const directory = await outputDirectory(values['output-dir']);
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  const report = {
    startedAt: new Date().toISOString(), outputDir: directory, mode: values.smoke ? 'smoke' : 'full',
    visualCheckpointBasis: 'Source-load/draw proxy using GeoJSON acknowledgements, WebGL and animation frames',
    environment: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model,
      logicalCpus: cpus().length, node: process.version, executableOverride: Boolean(executablePath),
      headless: true, requestedRenderer: 'ANGLE SwiftShader (software WebGL)' },
    dataRelease: manifest.release, samples: { cold: [], default: [], concave: [] },
    qa: {}, layout: [], screenshots: [], diagnostics: [],
  };
  let server;
  let browser;
  let shuttingDown = false;
  let stop;
  const interrupted = new Promise((_, reject) => { stop = reject; });
  const onInterrupt = () => stop(new Error('Interrupted'));
  process.once('SIGINT', onInterrupt);
  const deadline = setTimeout(() => stop(new Error('Browser benchmark exceeded its 20-minute deadline')), 20 * 60_000);
  const running = (async () => {
    server = await preview({ root, configFile: false, envFile: false, logLevel: 'silent',
      preview: { host: '127.0.0.1', port: 0, strictPort: true, open: false } });
    if (shuttingDown) {
      await server.close();
      return;
    }
    const { port } = server.httpServer.address();
    const origin = `http://127.0.0.1:${port}`;
    browser = await chromium.launch({
      executablePath, headless: true, timeout: actionTimeout, handleSIGINT: false,
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
        '--proxy-server=http://127.0.0.1:1', `--proxy-bypass-list=<-loopback>;127.0.0.1:${port}`],
    });
    if (shuttingDown) {
      await browser.close();
      return;
    }
    report.environment.chromium = browser.version();
    await runBenchmark(browser, origin, directory, report, manifest);
  })();
  try {
    await Promise.race([running, interrupted]);
    report.status = 'passed';
  } catch (error) {
    report.status = 'failed';
    report.failure = error.stack ?? String(error);
    process.exitCode = 1;
  } finally {
    shuttingDown = true;
    clearTimeout(deadline);
    process.removeListener('SIGINT', onInterrupt);
    const cleanup = await Promise.allSettled([browser?.close(), server?.close()]);
    await running.catch(() => {});
    const shutdownErrors = cleanup.filter(({ status }) => status === 'rejected');
    if (shutdownErrors.length) {
      report.status = 'failed';
      report.shutdownErrors = shutdownErrors.map(({ reason }) => String(reason));
      process.exitCode = 1;
    }
    report.finishedAt = new Date().toISOString();
    if (!values.smoke) {
      report.percentilesMs = Object.fromEntries(Object.entries(report.samples).map(([name, samples]) => [name, summarize(samples)]));
      report.targets = {
        coldVisualReady: outcome(report.percentilesMs.cold, 'toVisualCheckpoint', targets.coldVisualReady, fullColdSamples),
        compute: Object.fromEntries(Object.entries(report.percentilesMs).map(([name, metrics]) => {
          const expected = name === 'cold' ? fullColdSamples : fullWidths.length * 3;
          return [name, {
            envelope: outcome(metrics, 'envelope', targets.envelope, expected),
            generate: outcome(metrics, 'generate', targets.generate, expected),
          }];
        })),
      };
    }
    const path = join(directory, 'report.json');
    await writeFile(path, JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    process.stdout.write(JSON.stringify({ mode: report.mode, status: report.status, report: path, screenshots: report.screenshots,
      visualCheckpointBasis: report.visualCheckpointBasis, percentilesMs: report.percentilesMs, targets: report.targets,
      ...(report.failure ? { failure: report.failure.split('\n')[0] } : {}) }, null, 2) + '\n');
  }
}

await main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
