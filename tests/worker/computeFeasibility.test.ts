import { describe, expect, it, vi } from 'vitest';
import * as checker from '../../src/checker';
import { exact } from '../../src/contracts/coords';
import { known } from '../../src/contracts/evidence';
import type { SiteInput } from '../../src/contracts/site';
import { isCurrentResponse, type ComputeRequest, type ResultResponse } from '../../src/contracts/worker';
import * as designs from '../../src/designs';
import { buildEnvelope } from '../../src/geometry';
import { computeFeasibility } from '../../src/worker/computeFeasibility';
import { box, documentedFixture, fixture, fixtureRoad, missing, missingRoad, normalized, segment } from '../geometry/fixtures';

function request(site: SiteInput): ComputeRequest {
  return { type: 'compute', revision: site.revision, site };
}

function result(input: SiteInput): ResultResponse {
  let tick = 0;
  const response = computeFeasibility(request(input), () => tick++);
  if (response.type !== 'result') throw new Error(JSON.stringify(response));
  return response;
}

// These values belong only to the synthetic scenarios used in this test file.
function scenario(use: SiteInput['use']): SiteInput {
  const base = fixture({ use });
  return {
    ...base,
    overlays: { ...base.overlays, caatMaxHeightM: known(exact(45), 'illustrative') },
    officeOperatingAreaM2: use === 'office' ? known(exact(4000), 'illustrative') : base.officeOperatingAreaM2,
  };
}

describe('computeFeasibility', () => {
  it.each(['condo', 'office'] as const)('returns independently checked %s options with matching identities', use => {
    const input = scenario(use);
    const site = normalized(input);
    const response = result(input);
    const identity = { revision: 7, inputHash: site.inputHash };
    expect(response).toMatchObject(identity);
    expect(response.envelope).toMatchObject(identity);
    expect(response.concepts.map(concept => concept.kind)).toEqual(['broad-lower-block', 'stepped-block']);
    expect(response.reports).toEqual(response.concepts.map(concept => checker.checkConcept(site, concept)));
    for (const [i, concept] of response.concepts.entries()) {
      expect(concept).toMatchObject({ ...identity, use });
      const report = response.reports[i]!;
      expect(report).toMatchObject({ ...identity, conceptId: concept.id });
      expect(report.overall).toMatchObject({ status: 'conditional', modeledChecksPass: true, failing: [] });
      expect(report.overall.statement).toContain('Illustrative scenario');
    }
    expect(response.timingsMs).toEqual({ normalize: 1, envelope: 1, generate: 1, check: 1 });
  });

  it('returns input issues and no geometry for a malformed coordinate', () => {
    const site = fixture({ parcel: { outer: [[Number.NaN, 13.7], [100.53, 13.7], [100.53, 13.8]], holes: [] } });
    const response = computeFeasibility(request(site));
    expect(response).toEqual({
      type: 'invalid-input', revision: site.revision,
      issues: [expect.objectContaining({ code: 'non-finite-coordinate', path: 'parcel.outer[0]', severity: 'error' })],
    });
  });

  it.each([-1, 3.5, Number.MAX_SAFE_INTEGER + 1])('rejects invalid request revision %s', revision => {
    expect(computeFeasibility({ ...request(fixture()), revision })).toEqual({
      type: 'invalid-input', revision,
      issues: [expect.objectContaining({ code: 'revision-invalid', path: 'revision' })],
    });
  });

  it('rejects a site from a different revision before computing', () => {
    const site = fixture();
    const now = vi.fn(() => 0);
    expect(computeFeasibility({ ...request(site), revision: site.revision + 1 }, now)).toEqual({
      type: 'invalid-input', revision: site.revision + 1,
      issues: [expect.objectContaining({ code: 'revision-invalid', path: 'site.revision' })],
    });
    expect(now).not.toHaveBeenCalled();
  });

  it('echoes each submitted revision and hashes only its own normalized content', () => {
    const previous = scenario('condo');
    const latest = { ...previous, revision: previous.revision + 1, parcel: { outer: box(0, 0, 52, 40), holes: [] } };
    const latestResponse = result(latest);
    const delayedResponse = result(previous);
    expect(isCurrentResponse(latestResponse, latest.revision)).toBe(true);
    expect(isCurrentResponse(delayedResponse, latest.revision)).toBe(false);
    expect(latestResponse.inputHash).toBe(normalized(latest).inputHash);
    expect(delayedResponse.inputHash).toBe(normalized(previous).inputHash);
    expect(latestResponse.inputHash).not.toBe(delayedResponse.inputHash);
    expect(result({ ...previous, revision: latest.revision + 1 }).inputHash).toBe(delayedResponse.inputHash);
  });

  it('discloses missing legal evidence and returns conditional reports for options without definite failures', () => {
    const input = fixture({ use: 'office', frontageRoad: missingRoad() });
    const response = result(input);
    expect(response.concepts).toHaveLength(2);
    expect(response.reports).toHaveLength(2);
    const open = ['mr55.road-height', 'mr55.road-setback', 'overlay.caat-height', 'c5.office-large-operating-area-access'];
    for (const report of response.reports) {
      expect(report.overall).toMatchObject({
        status: 'conditional', modeledChecksPass: false, failing: [], open: expect.arrayContaining(open),
      });
      for (const ruleId of open) expect(report.results).toContainEqual(expect.objectContaining({ ruleId, status: 'unknown' }));
    }
    expect(response.envelope.unsupported.map(condition => condition.ruleId)).toEqual(expect.arrayContaining(open));
  });

  it('retains nonfatal normalization warnings', () => {
    const response = result(fixture({
      zoneMembership: known('crosses-boundary', 'illustrative'), deedAreaM2: known(exact(1900), 'illustrative'),
    }));
    expect(response.concepts.length).toBeGreaterThan(0);
    expect(response.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'crosses-zone-boundary', severity: 'warning' }),
      expect.objectContaining({ code: 'deed-area-discrepancy', severity: 'warning' }),
    ]));
  });

  it('excludes proposals that fail independently checked office access and warns for each', () => {
    const base = scenario('office');
    const input: SiteInput = {
      ...base,
      officeOperatingAreaM2: known(exact(11_000), 'illustrative'),
      overlays: { ...base.overlays, massTransitStation500m: known('outside', 'illustrative') },
    };
    const site = normalized(input);
    const candidates = designs.generateConcepts(site, buildEnvelope(site));
    expect(candidates).toHaveLength(2);
    for (const concept of candidates) {
      expect(checker.checkConcept(site, concept).overall.failing).toContain('c5.office-large-operating-area-access');
    }
    const response = result(input);
    expect(response.concepts).toEqual([]);
    expect(response.reports).toEqual([]);
    expect(response.warnings).toEqual(candidates.map(concept => expect.objectContaining({
      severity: 'warning', path: `concepts.${concept.id}`,
      message: expect.stringContaining('c5.office-large-operating-area-access'),
    })));
  });

  it('returns an empty result when no design can be generated', () => {
    const input = fixture({ parcel: { outer: box(0, 0, 5, 5), holes: [] } });
    const response = result(input);
    expect(response).toMatchObject({ type: 'result', revision: input.revision, concepts: [], reports: [], warnings: [] });
    expect(response.envelope.areaUpperBoundM2).toEqual(exact(0));
  });

  it('returns an error for a mismatched report instead of returning the candidate', () => {
    const input = scenario('condo');
    const site = normalized(input);
    const [concept] = designs.generateConcepts(site, buildEnvelope(site));
    const report = checker.checkConcept(site, concept!);
    const spy = vi.spyOn(checker, 'checkConcept').mockReturnValueOnce({ ...report, inputHash: 'stale' });
    try {
      expect(computeFeasibility(request(input))).toEqual({
        type: 'error', revision: input.revision, message: expect.stringContaining('Check report does not match concept'),
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('reports a thrown pipeline error and can compute the next revision', () => {
    const input = scenario('condo');
    const spy = vi.spyOn(designs, 'generateConcepts').mockImplementationOnce(() => {
      throw new Error('Geometry generation interrupted.');
    });
    try {
      expect(computeFeasibility(request(input))).toEqual({
        type: 'error', revision: input.revision, message: expect.stringContaining('Geometry generation interrupted.'),
      });
      expect(result({ ...input, revision: input.revision + 1 }).concepts).toHaveLength(2);
    } finally {
      spy.mockRestore();
    }
  });
});

it('withholds all geometry for a documented road detached from the parcel', () => {
  const site = documentedFixture({
    nearBoundary: known(segment(-10, -20, 70, -20), 'primary'),
    centreline: known(segment(-10, -25, 70, -25), 'primary'),
    farBoundary: known(segment(-10, -32, 70, -32), 'primary'),
  });
  expect(computeFeasibility(request(site))).toEqual({
    type: 'invalid-input', revision: site.revision, issues: expect.arrayContaining([
      expect.objectContaining({ code: 'road-alignment-unsupported', path: 'frontageRoad.nearBoundary', severity: 'error' }),
    ]),
  });
});

it.each([
  [missing, /unavailable/i],
  [known(segment(-10, -20, 70, -20), 'unverified'), /does not authenticate/],
  [known(segment(-10, 0.001, 70, 0.001), 'primary'), /signed parcel side/],
] as const)('returns documented concepts with unknown road checks for unavailable near frontage (%#)', (nearBoundary, reason) => {
  const response = result(documentedFixture({
    nearBoundary, centreline: known(segment(-10, -25, 70, -25), 'primary'),
    farBoundary: known(segment(-10, -32, 70, -32), 'primary'),
    rowWidthM: known(exact(8), 'primary'),
  }));
  expect(response.concepts).toHaveLength(2);
  expect(response.envelope.slices).toHaveLength(1);
  for (const report of response.reports) {
    for (const ruleId of ['bma.road-height', 'mr55.road-height', 'bma.road-setback', 'mr55.road-setback']) {
      expect(report.results.find(check => check.ruleId === ruleId)).toMatchObject({
        status: 'unknown', reasons: expect.arrayContaining([expect.stringMatching(reason)]),
      });
    }
  }
});

it.each([false, true])('keeps both worker concepts at the 2 mm frontage limit (reversed: %s)', reversed => {
  const site = (y: number) => documentedFixture({
    nearBoundary: known(segment(reversed ? 70 : -10, y, reversed ? -10 : 70, y), 'primary'),
    farBoundary: known(segment(-10, y - 12, 70, y - 12), 'primary'),
    centreline: known(segment(-10, y - 5, 70, y - 5), 'primary'),
  }, { parcel: { outer: box(0, 10, 60, 60), holes: [] } });
  const response = result(site(9.998));
  expect(response.concepts).toHaveLength(2);
  for (const report of response.reports) {
    expect(report.results).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: 'bma.road-height', status: 'pass' }),
      expect.objectContaining({ ruleId: 'mr55.road-height', status: 'pass' }),
    ]));
  }
  expect(computeFeasibility(request(site(9.997)))).toMatchObject({ type: 'invalid-input' });
});
