import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CONTRACT_VERSION, exact, known, type CheckReport, type CheckResult, type Concept, type ResultResponse, type XYPolygon } from '../../src/contracts';
import { createCoordinates, BANGKOK_UI_PROJECTION, parcelArea } from '../../src/map/coordinates';
import { conceptFeatures, envelopeFeatures } from '../../src/map/features';
import { PARAMS } from '../../src/rules/matrix';
import { ResultSummary } from '../../src/ui/Results';
import {
  candidateOutcome, checkedConcepts, conceptMetrics, nominalFarCeilingM2, screenedFarShare, SCREENING_AREA_CAP_M2, SCREENING_HEIGHT_CAP_M,
} from '../../src/ui/resultMetrics';
import { buildScenario, demoDraft } from '../../src/ui/scenario';
import { computeFeasibility } from '../../src/worker/computeFeasibility';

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

  it('keeps the valid option when another report has a mismatched identity and withholds ambiguous reports', () => {
    const second = { ...concept, id: 'test-broad-block', kind: 'broad-lower-block' as const };
    const secondReport = { ...report, conceptId: second.id, inputHash: 'previous-input' };
    const partial = { ...result, concepts: [concept, second], reports: [report, secondReport] };
    expect(checkedConcepts(partial)).toEqual([{ concept, report }]);
    expect(candidateOutcome(partial, 1).generatedAndChecked).toBeUndefined();
    expect(checkedConcepts({ ...result, reports: [report, { ...report, results: [] }] })).toEqual([]);
    expect(checkedConcepts({ ...result, reports: [{ ...report, contractVersion: 'other-version' }] })).toEqual([]);
  });

  it('uses checked GFA and the range of site areas in the FAR denominator', () => {
    const metrics = conceptMetrics({ concept, report });
    expect(metrics.gfa).toEqual(exact(500));
    expect(metrics.far!.min).toBeCloseTo(500 / 750);
    expect(metrics.far!.max).toBeCloseTo(500 / 600);
    expect(metrics.planOpen).toEqual(exact(350));
    expect(metrics.footprint).toBe(25 * 10);
    expect(metrics.planting).toEqual(exact(0));
    expect(metrics.roof).toBe(18);
    expect(metrics.highest).toBe(19);
    expect(metrics.storeys).toBe(2);
    const failedClaim = { ...report, results: [], overall: { ...report.overall, failing: ['site.area-reconciliation' as const] } };
    expect(conceptMetrics({ concept, report: failedClaim })).toMatchObject({
      footprint: undefined, gfa: undefined, planOpen: undefined,
    });
  });

  it('compares the screened bound with the nominal traced FAR ceiling, retaining ranges and zeroes', () => {
    const ceiling = nominalFarCeilingM2(1_000);
    expect(screenedFarShare({ min: 2_500, max: 3_750 }, ceiling)).toEqual({ min: 25, max: 37.5 });
    expect(screenedFarShare(exact(0), ceiling)).toEqual(exact(0));
    expect(screenedFarShare(exact(1_500), 1_000)).toEqual(exact(150));
    expect(screenedFarShare(undefined, ceiling)).toBeUndefined();
    expect(screenedFarShare(exact(1_000), undefined)).toBeUndefined();
    expect(screenedFarShare(exact(1_000), 0)).toBeUndefined();
    expect(screenedFarShare({ min: 500, max: 100 }, ceiling)).toBeUndefined();
  });

  it('explains the capacity percentage and grid alignment without requiring a second concept', () => {
    const checked = checkedConcepts(result);
    const noop = () => {};
    const summary = {
      checked, selected: checked[0], envelope: result.envelope, envelopeAvailable: true, road: undefined,
      candidates: candidateOutcome(result, checked.length), warnings: [], fixture: false,
      onSelect: noop, onView3D: noop, showEnvelope: noop, showConcept: noop, showChecks: noop,
    };
    const markup = renderToStaticMarkup(createElement(ResultSummary, { ...summary, nominalFar: 12_500 }));
    expect(markup).toContain('4% of the nominal FAR ceiling.');
    expect(markup).toContain('Capacity above 22 m is outside this screening.');
    expect(markup).toContain('Concept footprints are grid-aligned regardless of frontage orientation.');
    expect(markup).toContain('Checked concept');
    expect(markup).not.toContain('Compare checked concepts');
    const missingCeiling = renderToStaticMarkup(createElement(ResultSummary, summary));
    expect(missingCeiling).toContain('The share of the nominal FAR ceiling requires a positive traced site area.');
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

  it('matches the production envelope caps and calculates nominal FAR separately from them', () => {
    const coords = createCoordinates(BANGKOK_UI_PROJECTION);
    const site = buildScenario(demoDraft(coords), 0, coords)!;
    const response = computeFeasibility({ type: 'compute', revision: 0, site });
    if (response.type !== 'result') throw new Error(JSON.stringify(response));
    const traced = parcelArea(site.parcel, coords);
    expect(traced).toBeCloseTo(64 * 76, 4);
    expect(nominalFarCeilingM2(traced)).toBeCloseTo(48_640, 3);
    expect(nominalFarCeilingM2(1_230)).toBe(12_300);
    expect(nominalFarCeilingM2(0)).toBeUndefined();
    expect(SCREENING_HEIGHT_CAP_M).toBe(22);
    expect(SCREENING_AREA_CAP_M2).toBe(9_995);
    expect(response.envelope.slices.at(-1)?.topZ).toBe(SCREENING_HEIGHT_CAP_M);
    expect(response.envelope.areaUpperBoundM2).toEqual(exact(SCREENING_AREA_CAP_M2));
    expect(screenedFarShare(response.envelope.areaUpperBoundM2, nominalFarCeilingM2(traced))?.max).toBeCloseTo(20.549, 3);
    expect(PARAMS.mr33.highRiseRoofDeckAtLeastM).toBe(23);
    expect(PARAMS.mr33.extraLargeAreaAtLeastM2).toBe(10_000);
    expect(candidateOutcome(response, checkedConcepts(response).length)).toEqual({
      generatedAndChecked: 2, rejected: [], intended: 2,
    });
  });

  it.each([[8, 1], [2, 0]] as const)('counts production layouts under a %s m scenario cap', (height, expected) => {
    const coords = createCoordinates(BANGKOK_UI_PROJECTION);
    const base = buildScenario(demoDraft(coords), 0, coords)!;
    const site = { ...base, overlays: { ...base.overlays, caatMaxHeightM: known(exact(height), 'illustrative') } };
    const response = computeFeasibility({ type: 'compute', revision: 0, site });
    if (response.type !== 'result') throw new Error(JSON.stringify(response));
    expect(response.concepts.map(({ kind }) => kind)).toEqual(expected === 1 ? ['broad-lower-block'] : []);
    expect(candidateOutcome(response, checkedConcepts(response).length)).toEqual({
      generatedAndChecked: expected, rejected: [], intended: 2,
    });
  });

  it('counts real checker exclusions even when no concept remains available', () => {
    const coords = createCoordinates(BANGKOK_UI_PROJECTION);
    const base = buildScenario({ ...demoDraft(coords), use: 'office', rowWidth: '8' }, 0, coords)!;
    const site = {
      ...base, officeOperatingAreaM2: known(exact(11_000), 'illustrative'),
      overlays: { ...base.overlays, massTransitStation500m: known('outside' as const, 'illustrative') },
    };
    const response = computeFeasibility({ type: 'compute', revision: 0, site });
    if (response.type !== 'result') throw new Error(JSON.stringify(response));
    expect(checkedConcepts(response)).toHaveLength(0);
    const outcome = candidateOutcome(response, 0);
    expect(outcome.generatedAndChecked).toBe(2);
    expect(outcome.rejected).toHaveLength(2);
    expect(outcome.rejected.every(({ message }) => message.includes('c5.office-large-operating-area-access'))).toBe(true);
  });
});
