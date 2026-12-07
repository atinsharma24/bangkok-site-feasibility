import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { availableParallelism, cpus, freemem, release, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createServer, version as viteVersion } from 'vite';

const { values } = parseArgs({
  options: {
    warmups: { type: 'string', default: '10' },
    samples: { type: 'string', default: '50' },
    gate: { type: 'boolean', default: false },
    'envelope-ms': { type: 'string', default: '100' },
    'generation-ms': { type: 'string', default: '500' },
  },
});

function positiveNumber(name) {
  const value = Number(values[name]);
  assert(Number.isFinite(value) && value > 0, `--${name} must be a positive number`);
  return value;
}

const warmups = positiveNumber('warmups');
const samples = positiveNumber('samples');
assert(Number.isSafeInteger(warmups), '--warmups must be an integer');
assert(Number.isSafeInteger(samples) && samples >= 30, '--samples must be an integer of at least 30');
const targetsMs = { envelope: positiveNumber('envelope-ms'), generate: positiveNumber('generation-ms') };
const root = fileURLToPath(new URL('../../', import.meta.url));
const stages = ['normalize', 'envelope', 'generate', 'check', 'compute'];

// Synthetic, unrotated metric coordinates relative to the production projection origin.
const concaveOuter = [
  [0, 0], [76, 0], [76, 68], [62, 68], [62, 42], [50, 42],
  [50, 68], [30, 68], [30, 33], [16, 33], [16, 68], [0, 68],
];

const stressNotches = Array.from({ length: 14 }, (_, index) => {
  const right = 174 - index * 12;
  const bottom = 120 - (12 + (index % 4) * 4);
  return [[right, 120], [right, bottom], [right - 5, bottom], [right - 5, 120]];
});
const stressOuter = [[0, 0], [180, 0], [180, 120], ...stressNotches.flat(), [0, 120]];
const stressHoles = [[26, 40], [62, 77], [105, 37], [141, 73]].map(([x, y]) =>
  [[x, y], [x, y + 8], [x + 8, y + 8], [x + 8, y]]);

function percentiles(measurements) {
  const sorted = [...measurements].sort((a, b) => a - b);
  const at = (q) => sorted[Math.ceil(q * sorted.length) - 1];
  return { p50: at(0.5), p95: at(0.95) };
}

function run(computeFeasibility, scenario, revision, measured) {
  const site = { ...scenario.site, revision };
  const request = { type: 'compute', revision, site };
  const start = performance.now();
  const result = computeFeasibility(request);
  const elapsed = performance.now() - start;
  const label = `${scenario.name} revision ${revision}`;
  assert.equal(result.type, 'result', `${label}: ${JSON.stringify(result.issues ?? result.message ?? '')}`);
  assert.equal(result.revision, revision, label);
  assert.equal(result.envelope.inputHash, result.inputHash, label);
  assert(result.envelope.slices.some(({ allowed }) => allowed.length > 0), `${label}: empty envelope`);
  assert.deepEqual(result.concepts.map(({ kind }) => kind), ['broad-lower-block', 'stepped-block'], label);
  assert.equal(result.reports.length, result.concepts.length, label);
  const reports = result.concepts.map(({ id, buildings }, index) => {
    const report = result.reports[index];
    assert.equal(report.conceptId, id, label);
    assert.equal(report.revision, revision, label);
    assert.equal(report.inputHash, result.inputHash, label);
    assert.equal(report.overall.status, 'conditional', label);
    assert.deepEqual(report.overall.failing, [], label);
    return { id, storeys: buildings[0].storeys, openRules: report.overall.open.length };
  });
  const output = {
    inputHash: result.inputHash,
    envelopeBands: result.envelope.slices.length,
    envelopeAreaUpperBoundM2: result.envelope.areaUpperBoundM2,
    reports,
    warnings: result.warnings.length,
  };
  if (scenario.output) assert.deepEqual(output, scenario.output, `${label}: scenario output changed during the run`);
  else scenario.output = output;

  const timings = { ...result.timingsMs, compute: elapsed };
  for (const stage of stages) {
    const ms = timings[stage];
    assert(Number.isFinite(ms) && ms >= 0, `${label}: invalid ${stage} timing`);
    if (measured) (scenario.measurements[stage] ??= []).push(ms);
  }
}

const server = await createServer({
  root, configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, watch: null, ws: false },
});
try {
  const { BANGKOK_PROJECTION } = await server.ssrLoadModule('/src/geometry/projection.ts');
  const { createCoordinates, parcelArea } = await server.ssrLoadModule('/src/map/coordinates.ts');
  const { buildScenario, demoDraft } = await server.ssrLoadModule('/src/ui/scenario.ts');
  const { computeFeasibility } = await server.ssrLoadModule('/src/worker/computeFeasibility.ts');
  // src/main.tsx passes this projection to App, overriding its fallback.
  const coordinates = createCoordinates(BANGKOK_PROJECTION);
  const demo = demoDraft(coordinates);
  const geoRing = (ring) => ring.map(([x, y]) => coordinates.toLngLat({ x, y }));
  const synthetic = (outer, holes, use) => ({
    ...demo, use, rowWidth: '8', parcel: { outer: geoRing(outer), holes: holes.map(geoRing) },
  });
  const scenarios = [
    ['default-ui', demo],
    ['concave-12', synthetic(concaveOuter, [], 'office')],
    ['stress', synthetic(stressOuter, stressHoles, 'condo')],
  ].map(([name, draft]) => {
    const site = buildScenario(draft, 0, coordinates);
    assert(site, `Failed to construct ${name}`);
    return {
      name, site, measurements: {},
      input: {
        use: draft.use, outerVertices: draft.parcel.outer.length,
        holeSizes: draft.parcel.holes.map((ring) => ring.length),
        traceAreaM2: Number(parcelArea(draft.parcel, coordinates).toFixed(2)),
        frontageEdgeIndex: draft.edgeIndex,
        frontageLengthM: Number(site.frontageLengthM.value.min.toFixed(2)),
        assumedRowWidthM: Number(draft.rowWidth),
        assumedRoadDatumM: site.frontageRoad.roadDatumZ.value.min,
      },
    };
  });

  const runtime = {
    startedAtUtc: new Date().toISOString(),
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    node: process.version, v8: process.versions.v8, vite: viteVersion,
    platform: process.platform, osRelease: release(), arch: process.arch,
    cpu: cpus()[0]?.model, logicalCpus: cpus().length, availableParallelism: availableParallelism(),
    totalMemoryGiB: Number((totalmem() / 2 ** 30).toFixed(2)),
    freeMemoryGiBAtStart: Number((freemem() / 2 ** 30).toFixed(2)),
  };

  // One revision per interaction. Rotate scenario order to share the effects of
  // a single process warming up, compiling and collecting garbage.
  for (let round = 0; round < warmups + samples; round++) {
    for (let offset = 0; offset < scenarios.length; offset++) {
      run(computeFeasibility, scenarios[(round + offset) % scenarios.length], round, round >= warmups);
    }
  }

  const results = scenarios.map(({ name, input, output, measurements }) => {
    const timingsMs = Object.fromEntries(Object.entries(measurements).map(([stage, times]) =>
      [stage, percentiles(times)]));
    const overTarget = Object.keys(targetsMs).filter((stage) => timingsMs[stage].p95 > targetsMs[stage]);
    return { name, input, output, timingsMs, overTarget };
  });
  console.log(JSON.stringify({ runtime, warmups, samples, gate: values.gate, p95TargetsMs: targetsMs, results }, null, 2));
  if (values.gate && results.some(({ overTarget }) => overTarget.length > 0)) process.exitCode = 1;
} finally {
  await server.close();
}
