import type { LngLat, Range } from '../contracts/coords';
import { known, unknown, type Evidenced } from '../contracts/evidence';

/**
 * REPORTED site evidence (not parcel geometry).
 *
 * Values below are as reported by the private 2026-12-07 research report, citing the
 * listed documents; they were NOT opened from this worktree. No parcel boundary or
 * legal ROW alignment exists in this repository: those fields are explicitly unknown.
 * Illustrative/scenario parcels must be built elsewhere with scenario: 'illustrative'.
 */
export interface ReportedSiteEvidence {
  readonly label: string;
  readonly scenarioNote: string;
  readonly zone: Evidenced<'C-5-6'>;
  readonly aggregateParcelAreaM2: Evidenced<Range>;
  readonly frontageLengthM: Evidenced<Range>;
  readonly rowWidthM: Evidenced<Range>;
  readonly carriagewayWidthM: Evidenced<Range>;
  /** Reported building location point. NOT a parcel vertex. */
  readonly reportedLocation: Evidenced<LngLat>;
  readonly parcelBoundary: Evidenced<never>;
  readonly legalRowAlignment: Evidenced<never>;
  readonly roadDatumZ: Evidenced<Range>;
  readonly connectingRoute: Evidenced<never>;
  readonly transportReservation: Evidenced<never>;
  readonly caatMaxHeightM: Evidenced<Range>;
  readonly eiaScreening: Evidenced<never>;
}

const APPRAISAL = 'appraisal2026';

export const SILOM_313_REPORTED: ReportedSiteEvidence = {
  label: '313 Silom Road (C.P. Tower 1 site)',
  scenarioNote: 'Hypothetical redevelopment assuming the existing building is removed.',
  zone: known<'C-5-6'>('C-5-6','secondary', [{ sourceId: APPRAISAL, page: '74', clause: 'appraisal zoning map' }], 'Confirm against district sheet 1007 and C-5-6 schedule.'),
  aggregateParcelAreaM2: known({ min: 5212, max: 5212 }, 'secondary', [{ sourceId: APPRAISAL, page: '30', clause: 'Table 2' }], 'Two parcels, aggregate as published.'),
  frontageLengthM: known({ min: 64, max: 64 }, 'secondary', [{ sourceId: APPRAISAL, page: '30', clause: 'Table 2 / Appendix J-4' }], 'Reported as approximately 64 m; exact figure unverified.'),
  rowWidthM: known({ min: 34, max: 34 }, 'secondary', [{ sourceId: APPRAISAL, page: '30', clause: 'Table 2' }], 'Reported ROW; legal boundary lines not verified.'),
  carriagewayWidthM: known({ min: 24, max: 24 }, 'secondary', [{ sourceId: APPRAISAL, page: '30', clause: 'Table 2' }]),
  reportedLocation: known([100.532573, 13.727728] as const, 'secondary', [{ sourceId: APPRAISAL, page: '30', clause: 'location' }], 'Point location of the property; not a boundary.'),
  parcelBoundary: unknown('No surveyed or traced parcel boundary in repository.'),
  legalRowAlignment: unknown('Legal ROW lines of Silom Road not obtained.'),
  roadDatumZ: unknown('Road level relative to construction ground not surveyed.'),
  connectingRoute: unknown('MR33 route continuity not verified.'),
  transportReservation: unknown('ข 56 Convent Rd corridor is nearby; parcel-level overlap unverified.', [{ sourceId: 'transportAnnex', page: '16', clause: 'ข 56' }]),
  caatMaxHeightM: unknown('CAAT height screening not performed.', [{ sourceId: 'caat', clause: 'height inspection' }]),
  eiaScreening: unknown('EIA screening not performed.'),
};

/** Narrow-road stress case. Road width is evidence; any parcel on it is illustrative. */
export const SALA_DAENG_ROAD_REPORTED = {
  label: 'Sala Daeng Road, North Sathon to Silom (mid-block)',
  rowWidthM: known({ min: 9, max: 9 }, 'secondary', [{ sourceId: 'bmaRoadStudy', page: '74', clause: 'Sala Daeng segment' }], 'Official study, not the legal ROW record; segment-level value.'),
  carriagewayWidthM: known({ min: 5, max: 5 }, 'secondary', [{ sourceId: 'bmaRoadStudy', page: '74', clause: 'Sala Daeng segment' }]),
  parcelBoundary: unknown('Scenario parcel must be illustrative; no real parcel selected.'),
} as const;

/** Convent Road: illustrates why carriageway must never stand in for ROW. */
export const CONVENT_ROAD_REPORTED = {
  label: 'Convent Road',
  rowWidthM: known({ min: 15.2, max: 15.2 }, 'secondary', [{ sourceId: 'bmaRoadStudy', page: '74', clause: 'Convent segment' }]),
  carriagewayWidthM: known({ min: 9.2, max: 9.2 }, 'secondary', [{ sourceId: 'bmaRoadStudy', page: '74', clause: 'Convent segment' }]),
} as const;
