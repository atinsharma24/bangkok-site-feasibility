/**
 * Evidence model (frozen). Evidence grade and legal uncertainty are kept separate
 * from numerical error: numbers carry a `Range`, provenance carries an `EvidenceGrade`.
 *
 * - primary:      official instrument / official record (Gazette, ordinance, BMA record).
 * - secondary:    professional or derivative report (e.g. appraisal) or official study
 *                 that is not the legal record itself.
 * - assumption:   value declared by the project for modelling; must be visible in UI.
 * - unverified:   claimed somewhere, not yet checked against a source.
 * - illustrative: synthetic / scenario input. NEVER site evidence.
 */
export type EvidenceGrade = 'primary' | 'secondary' | 'assumption' | 'unverified' | 'illustrative';

/** Pointer into the source registry (rules/sources.ts) with optional pin-point. */
export interface SourceCitation {
  readonly sourceId: string;
  /** PDF page as linked (e.g. "48") or printed page (prefix "printed "). */
  readonly page?: string;
  readonly clause?: string;
  readonly note?: string;
}

export interface Known<T> {
  readonly state: 'known';
  readonly value: T;
  readonly grade: EvidenceGrade;
  readonly citations: readonly SourceCitation[];
  readonly note?: string;
}

/** Explicitly unknown. Must be preserved end-to-end; never defaulted silently. */
export interface Unknown {
  readonly state: 'unknown';
  readonly reason: string;
  readonly citations: readonly SourceCitation[];
}

export type Evidenced<T> = Known<T> | Unknown;

/** `const T` keeps literal values (e.g. 'inside') without call-site annotations. */
export function known<const T>(
  value: T,
  grade: EvidenceGrade,
  citations: readonly SourceCitation[] = [],
  note?: string,
): Known<T> {
  return note === undefined
    ? { state: 'known', value, grade, citations }
    : { state: 'known', value, grade, citations, note };
}

export function unknown(reason: string, citations: readonly SourceCitation[] = []): Unknown {
  return { state: 'unknown', reason, citations };
}

export function isKnown<T>(e: Evidenced<T>): e is Known<T> {
  return e.state === 'known';
}
