import { describe, expect, it } from 'vitest';
import { CONTRACT_VERSION, exact, type CheckReport, type CheckResult, type Concept, type ResultResponse, type XYPolygon } from '../../src/contracts';
import { createCoordinates, BANGKOK_UI_PROJECTION } from '../../src/map/coordinates';
import { conceptFeatures, envelopeFeatures } from '../../src/map/features';
import { checkedConcepts, conceptMetrics } from '../../src/ui/resultMetrics';

const footprint: XYPolygon = {
  outer: [{ x: 0, y: 0 }, { x: 25, y: 0 }, { x: 25, y: 10 }, { x: 0, y: 10 }],
  holes: [],
};

const concept: Concept = {
  id: 'test-stepped-block',
  kind: 'stepped-block',
  revision: 3,
  inputHash: 'test-input',
  use: 'condo',
  buildings: [{
    id: 'test-building',
    floors: [
      { id: 'level-0', outline: [footprint], level: 0, floorZ: 0, counted: true, use: 'condo' },
      { id: 'level-1', outline: [footprint], level: 1, floorZ: 9, counted: true, use: 'condo' },
    ],
    storeys: 2,
    roofDeckZ: 18,
    highestZ: 19,
    masses: [
      { id: 'test-lower', kind: 'occupied', footprint: [footprint], baseZ: 0, topZ: 18 },
      { id: 'test-upper', kind: 'parapet', footprint: [footprint], baseZ: 18, topZ: 19 },
    ],
  }],
  ground: { planting: [], hardscape: [], access: [] },
  producerSummary: { countedAreaM2: 1, roofedProjectionM2: 250, plantingM2: 0 },
};

const far: CheckResult = {
  ruleId: 'c5.far', subject: { kind: 'site' }, comparator: '<=', units: 'm2', status: 'pass',
  actual: exact(500), limit: { min: 6000, max: 7500 }, margin: 5500, inputGrades: ['illustrative'],
  reasons: [], producedBy: 'rules-scalar',
};

const report: CheckReport = {
  contractVersion: CONTRACT_VERSION, ruleMatrixVersion: 'test-matrix', revision: 3, inputHash: 'test-input',
  conceptId: concept.id, classifications: [],
  results: [
    far,
    { ...far, ruleId: 'c5.osr', comparator: '>=', actual: exact(350), limit: exact(15), margin: 335 },
    { ...far, ruleId: 'c5.planting', comparator: '>=', status: 'fail', actual: exact(0), limit: exact(175), margin: -175 },
  ],
  overall: {
    status: 'fail', modeledChecksPass: false, failing: ['c5.planting'], open: [],
    unratifiedRules: ['c5.far', 'c5.osr', 'c5.planting'], statement: 'Test proposal fails planting.',
  },
};

const result: ResultResponse = {
  type: 'result', revision: 3, inputHash: 'test-input',
  envelope: {
    revision: 3, inputHash: 'test-input', computationalMarginM: .005,
    areaUpperBoundM2: exact(500), exclusions: [], unsupported: [],
    slices: [{ baseZ: 12, topZ: 21, allowed: [footprint] }],
  },
  concepts: [concept], reports: [report], warnings: [], timingsMs: { normalize: 0, envelope: 0, generate: 0, check: 0 },
};

describe('result display adapter', () => {
  it('requires the current report and retains an accurately labeled failing proposal', () => {
    expect(checkedConcepts(result)).toEqual([{ concept, report }]);
    expect(checkedConcepts({ ...result, reports: [{ ...report, revision: 2 }] })).toEqual([]);
    expect(checkedConcepts({ ...result, concepts: [{ ...concept, inputHash: 'other' }] })).toEqual([]);
  });

  it('uses checked GFA and the range of site areas in the FAR denominator', () => {
    const metrics = conceptMetrics({ concept, report });
    expect(metrics.gfa).toEqual(exact(500));
    expect(metrics.far!.min).toBeCloseTo(500 / 750);
    expect(metrics.far!.max).toBeCloseTo(500 / 600);
    expect(metrics.planOpen).toEqual(exact(350));
    expect(metrics.planting).toEqual(exact(0));
    expect(metrics.roof).toBe(18);
    expect(metrics.highest).toBe(19);
  });

  it('maps output bands and masses with their separate base and top elevations', () => {
    const coords = createCoordinates(BANGKOK_UI_PROJECTION);
    expect(envelopeFeatures(result.envelope, coords).features[0]).toMatchObject({
      properties: { base: 12, height: 21, slice: 0 },
      geometry: { type: 'Polygon' },
    });
    expect(conceptFeatures(concept, coords).features.map(({ properties }) => properties))
      .toMatchObject([{ base: 0, height: 18, kind: 'occupied' }, { base: 18, height: 19, kind: 'parapet' }]);
  });
});
