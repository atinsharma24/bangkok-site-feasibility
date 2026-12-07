import { checkConcept } from '../checker';
import type { CheckReport } from '../contracts/check';
import type { Concept } from '../contracts/concept';
import type { SiteInput } from '../contracts/site';
import type { ValidationCode, ValidationIssue } from '../contracts/validation';
import type { WorkerRequest, WorkerResponse } from '../contracts/worker';
import { generateConcepts } from '../designs';
import { buildEnvelope, normalizeSite, normalizationWarnings } from '../geometry';

function invalid(revision: number, code: ValidationCode, path: string, message: string): WorkerResponse {
  return { type: 'invalid-input', revision, issues: [{ code, path, message, severity: 'error' }] };
}

function validateModel(input: SiteInput): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (input.scenario !== 'documented-site' && input.scenario !== 'illustrative') {
    issues.push({
      code: 'unsupported-use', severity: 'error', path: 'scenario', message: 'Expected a documented-site or illustrative scenario.',
    });
  }
  if (!['surveyed', 'approximate-trace', 'user-drawn', 'synthetic-fixture'].includes(input.parcelProvenance)) {
    issues.push({
      code: 'deed-area-discrepancy', severity: 'error', path: 'parcelProvenance', message: 'Expected a supported parcel provenance.',
    });
  }
  if (input.retainedBuildings !== 'none-existing-assumed-removed') {
    issues.push({
      code: 'unsupported-use', severity: 'error', path: 'retainedBuildings',
      message: 'The redevelopment model requires any existing buildings to be assumed removed.',
    });
  }
  if (input.frontageRoad && (typeof input.frontageRoad.id !== 'string' || !input.frontageRoad.id.trim()
    || typeof input.frontageRoad.name !== 'string')) {
    issues.push({
      code: 'road-alignment-unsupported', severity: 'error', path: 'frontageRoad', message: 'Expected a road identifier and name.',
    });
  }
  return issues;
}

/** Compute one request. The transport owns scheduling and deciding which revision to display. */
export function computeFeasibility(message: unknown, now: () => number = () => performance.now()): WorkerResponse {
  // A missing or nonnumeric revision cannot identify a valid request.
  let revision = -1;
  try {
    if (!message || typeof message !== 'object') {
      return { type: 'error', revision, message: 'Expected a compute request.' };
    }
    const { type, revision: requestRevision, site: input } = message as Partial<WorkerRequest>;
    if (typeof requestRevision === 'number') revision = requestRevision;
    if (type !== 'compute') return { type: 'error', revision, message: 'Expected a compute request.' };
    if (!Number.isSafeInteger(revision) || revision < 0) {
      return invalid(revision, 'revision-invalid', 'revision', 'Request revision must be a non-negative safe integer.');
    }
    if (!input || typeof input !== 'object') {
      return invalid(revision, 'too-few-vertices', 'site.parcel', 'Expected site input with a parcel.');
    }
    if (input.revision !== revision) {
      return invalid(revision, 'revision-invalid', 'site.revision', 'Site revision must match the request revision.');
    }

    const start = now();
    const issues = validateModel(input);
    if (issues.length > 0) return { type: 'invalid-input', revision, issues };
    const normalized = normalizeSite(input);
    if (!normalized.ok) return { type: 'invalid-input', revision, issues: normalized.issues };
    const { site } = normalized;
    const { inputHash } = site;
    const normalizedAt = now();

    const envelope = buildEnvelope(site);
    if (site.revision !== revision || envelope.revision !== revision || envelope.inputHash !== inputHash) {
      throw new Error('Envelope identity does not match the request and normalized site.');
    }
    const envelopeAt = now();
    const candidates = generateConcepts(site, envelope);
    const generatedAt = now();

    const concepts: Concept[] = [];
    const reports: CheckReport[] = [];
    const warnings = normalizationWarnings(site);
    for (const concept of candidates) {
      if (concept.revision !== revision || concept.inputHash !== inputHash) {
        throw new Error(`Concept ${concept.id} has a mismatched revision or input hash.`);
      }
      const report = checkConcept(site, concept);
      if (report.conceptId !== concept.id || report.revision !== revision || report.inputHash !== inputHash) {
        throw new Error(`Check report does not match concept ${concept.id}.`);
      }
      if (report.overall.status === 'fail') {
        warnings.push({
          code: 'unsupported-use', severity: 'warning', path: `concepts.${concept.id}`,
          message: `Excluded ${concept.kind} after definite check failures (${report.overall.failing.join(', ')}).`,
        });
        continue;
      }
      concepts.push(concept);
      reports.push(report);
    }
    const checkedAt = now();
    return {
      type: 'result', revision, inputHash, envelope, concepts, reports, warnings,
      timingsMs: {
        normalize: normalizedAt - start, envelope: envelopeAt - normalizedAt,
        generate: generatedAt - envelopeAt, check: checkedAt - generatedAt,
      },
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unexpected failure.';
    return { type: 'error', revision, message: `Feasibility calculation failed. ${detail}` };
  }
}
