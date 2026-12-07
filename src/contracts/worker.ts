import type { CheckReport } from './check';
import type { Concept, Envelope } from './concept';
import type { SiteInput } from './site';
import type { ValidationIssue } from './validation';

/**
 * Worker protocol (frozen). Latest-only semantics:
 *  - At most one compute job in flight. A new `compute` while busy REPLACES any
 *    pending (not yet started) input; it does not queue behind it.
 *  - Every response echoes the request `revision`. The UI must drop any response
 *    whose revision !== its latest sent revision (`isCurrentResponse`).
 *  - `invalid-input` returns no envelope/concepts. `result` with zero concepts means
 *    "no checked concept found" and must be shown as such.
 */
export interface ComputeRequest {
  readonly type: 'compute';
  readonly revision: number;
  readonly site: SiteInput;
}

export type WorkerRequest = ComputeRequest;

export interface TimingsMs {
  readonly normalize: number;
  readonly envelope: number;
  readonly generate: number;
  readonly check: number;
}

export interface ResultResponse {
  readonly type: 'result';
  readonly revision: number;
  readonly inputHash: string;
  readonly envelope: Envelope;
  /** Only concepts that were independently checked; one report per concept. */
  readonly concepts: readonly Concept[];
  readonly reports: readonly CheckReport[];
  readonly warnings: readonly ValidationIssue[];
  readonly timingsMs: TimingsMs;
}

export interface InvalidInputResponse {
  readonly type: 'invalid-input';
  readonly revision: number;
  readonly issues: readonly ValidationIssue[];
}

export interface ErrorResponse {
  readonly type: 'error';
  readonly revision: number;
  readonly message: string;
}

export type WorkerResponse = ResultResponse | InvalidInputResponse | ErrorResponse;

export function isCurrentResponse(resp: WorkerResponse, latestRevision: number): boolean {
  return resp.revision === latestRevision;
}
