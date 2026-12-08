import { CONTRACT_VERSION, exact, validateSiteInput, type CheckReport, type CheckResult, type Concept, type WorkerRequest, type WorkerResponse, type XYPolygon } from '../../src/contracts';
import { BANGKOK_UI_PROJECTION, createCoordinates, parcelArea } from '../../src/map/coordinates';

/** Synthetic worker used exclusively by tests/e2e/fixture.html. */
const coords = createCoordinates(BANGKOK_UI_PROJECTION);
const result = ({ revision, site }: WorkerRequest, width: number): WorkerResponse => {
  const issues = validateSiteInput(site);
  if (width === 7) issues.push({
    code: 'road-alignment-unsupported', severity: 'error',
    path: 'frontageRoad', message: 'Synthetic invalid-alignment case from the test fixture.',
  });
  if (issues.some((issue) => issue.severity === 'error')) return { type: 'invalid-input', revision, issues };
  if (width === 8) return { type: 'error', revision, message: 'Synthetic computation error from the test fixture.' };
  const points = site.parcel.outer.map(coords.toXY);
  const center = {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  };
  const shape = (halfWidth: number, halfDepth: number): XYPolygon => ({
    outer: [
      { x: center.x - halfWidth, y: center.y - halfDepth },
      { x: center.x + halfWidth, y: center.y - halfDepth },
      { x: center.x + halfWidth, y: center.y + halfDepth },
      { x: center.x - halfWidth, y: center.y + halfDepth },
    ],
    holes: [],
  });
  const footprint = shape(9, 5);
  const storeys = Math.max(1, Math.floor(width / 4)) + (site.use === 'office' ? 1 : 0);
  const roofDeckZ = storeys * 3;
  const gfa = 180 * storeys;
  const land = parcelArea(site.parcel, coords);
  const open = Math.max(0, land - 180);
  const inputHash = `synthetic-fixture-${revision}`;
  const buildingId = 'fixture-building';
  const concept: Concept = {
    id: 'fixture-concept', kind: 'broad-lower-block', revision, inputHash, use: site.use,
    buildings: [{
      id: buildingId, storeys, roofDeckZ, highestZ: roofDeckZ + 1,
      floors: Array.from({ length: storeys }, (_, level) => ({
        id: `fixture-floor-${level}`, level, floorZ: level * 3, outline: [footprint], counted: true, use: site.use,
      })),
      masses: [
        { id: 'fixture-mass', kind: 'occupied', footprint: [footprint], baseZ: 0, topZ: roofDeckZ },
        { id: 'fixture-roof', kind: 'roof-structure', footprint: [shape(3, 2)], baseZ: roofDeckZ, topZ: roofDeckZ + 1 },
      ],
    }],
    ground: { hardscape: [], planting: [], access: [] },
    producerSummary: { countedAreaM2: 0, roofedProjectionM2: 180, plantingM2: 0 },
  };
  const far: CheckResult = {
    ruleId: 'c5.far', subject: { kind: 'site' }, producedBy: 'rules-scalar',
    actual: exact(gfa), limit: exact(land * 10), comparator: '<=', units: 'm2',
    margin: land * 10 - gfa, status: gfa <= land * 10 ? 'pass' : 'fail',
    reasons: ['Test fixture calculation.'], inputGrades: ['illustrative'],
  };
  const reports: CheckReport[] = [{
    contractVersion: CONTRACT_VERSION, ruleMatrixVersion: 'test-fixture',
    conceptId: concept.id, revision, inputHash: width === 10 ? 'different-fixture-input' : inputHash,
    classifications: [],
    results: [
      far,
      { ...far, ruleId: 'c5.osr', actual: exact(open), limit: exact(gfa * .03), comparator: '>=',
        margin: open - gfa * .03, status: open >= gfa * .03 ? 'pass' : 'fail' },
      { ...far, ruleId: 'c5.planting', actual: exact(0), limit: exact(open / 2), comparator: '>=',
        margin: -open / 2, status: 'fail' },
    ],
    overall: { status: 'fail', modeledChecksPass: false, failing: ['c5.planting'], open: [],
      unratifiedRules: ['c5.far', 'c5.osr', 'c5.planting'], statement: 'Test fixture only.' },
  }];
  return {
    type: 'result', revision, inputHash,
    envelope: {
      revision, inputHash, computationalMarginM: 0,
      slices: [
        { baseZ: 0, topZ: 12, allowed: [shape(16, 12)] },
        { baseZ: 12, topZ: Math.max(13, roofDeckZ), allowed: [shape(11, 7)] },
      ],
      exclusions: [],
      unsupported: [{ ruleId: 'site.zone-membership', reason: 'Synthetic fixture; zone membership unknown.' }],
      areaUpperBoundM2: exact(width === 6 ? 0 : land * 10),
    },
    concepts: width === 6 ? [] : [concept],
    reports: width === 6 ? [] : reports,
    warnings: issues,
    timingsMs: { normalize: 0, envelope: 0, generate: 0, check: 0 },
  };
};

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  const row = request.site.frontageRoad.rowWidthM;
  const width = row.state === 'known' ? row.value.min : 0;
  const delay = width === 16 ? 1100 : width === 24 ? 550 : 30;
  setTimeout(() => self.postMessage(result(request, width)), delay);
});
