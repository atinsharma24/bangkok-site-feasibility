import type {
  GeoPolygon,
  GeoSegment,
  LocalProjection,
  Range,
  XYPolygon,
  XYSegment,
} from './coords';
import type { Evidenced } from './evidence';

/** Only supported zone. Inputs outside it are rejected, not approximated. */
export type ZoneId = 'C-5-6';

/** Single-use concepts only (no mixed use in v0.1). */
export type UseType = 'condo' | 'office';

/**
 * documented-site: parcel/road values come from cited evidence (still graded).
 * illustrative:    synthetic or scenario inputs; results can never be read as
 *                  site findings.
 */
export type ScenarioKind = 'documented-site' | 'illustrative';

export type ParcelProvenance = 'surveyed' | 'approximate-trace' | 'user-drawn' | 'synthetic-fixture';

/**
 * Evidence for the ONE straight public frontage road (v0.1 scope).
 * Alignments are finite segments; their endpoints delimit the authenticated extent.
 * A perpendicular foot outside that extent is unsupported (conditional), never
 * extrapolated.
 */
export interface RoadEvidence {
  readonly id: string;
  readonly name: string;
  /** Legal ROW boundary on the site side. */
  readonly nearBoundary: Evidenced<GeoSegment>;
  /** Legal ROW boundary opposite the site (BMA §49 height reference). */
  readonly farBoundary: Evidenced<GeoSegment>;
  /** Legal centreline (BMA §50 reference for narrow roads). Not assumed symmetric. */
  readonly centreline: Evidenced<GeoSegment>;
  /** ROW legal boundary to legal boundary, incl. sidewalks and ditches (BMA §5). Metres. */
  readonly rowWidthM: Evidenced<Range>;
  /** Paved carriageway width. Informative only; NEVER substitutes for ROW. */
  readonly carriagewayWidthM: Evidenced<Range>;
  /** Road level in site datum (m). */
  readonly roadDatumZ: Evidenced<Range>;
  readonly publicStatus: Evidenced<'public' | 'private'>;
  /** MR33 §2 continuity: narrowest ROW along the route to a connecting public road. */
  readonly connectingRoute: Evidenced<{ readonly minContinuousRowM: number }>;
}

/** Separate overlays/regimes that can change the result inside C-5. */
export interface OverlayEvidence {
  /** Plan §§44-45 transport project ROW (e.g. ข 56 / ข 57) overlapping the parcel. */
  readonly transportReservation: Evidenced<'clear' | 'overlaps'>;
  readonly naradhiwasCorridor: Evidenced<'outside' | 'inside'>;
  /** CAAT maximum permitted height above construction ground, metres. */
  readonly caatMaxHeightM: Evidenced<Range>;
  /** Plan §22(10) office exception: within 500 m of a mass-transit station surroundings. */
  readonly massTransitStation500m: Evidenced<'within' | 'outside'>;
  readonly eiaScreening: Evidenced<'not-required' | 'required'>;
  /** Plan §22 aggregate limits after subdivision/transfer of previously used land. */
  readonly priorSubdivisionAggregate: Evidenced<'not-subject' | 'subject'>;
}

/** Raw site input as drawn/imported in the UI. Geographic coordinates. */
export interface SiteInput {
  /** Monotonic non-negative integer, incremented by the UI on every edit. */
  readonly revision: number;
  readonly scenario: ScenarioKind;
  readonly zone: ZoneId;
  readonly use: UseType;
  /** One simple (possibly concave) parcel with optional exclusion holes. */
  readonly parcel: GeoPolygon;
  readonly parcelProvenance: ParcelProvenance;
  readonly zoneMembership: Evidenced<'inside' | 'outside' | 'crosses-boundary'>;
  /** Deed / published aggregate area, kept separate from the traced area. m2. */
  readonly deedAreaM2: Evidenced<Range>;
  readonly frontageRoad: RoadEvidence;
  /** Contiguous frontage length on the declared road, metres. */
  readonly frontageLengthM: Evidenced<Range>;
  /** Corner / second road frontage. 'present' is outside v0.1 scope. */
  readonly additionalRoadFrontage: Evidenced<'none' | 'present'>;
  /**
   * Plan §4 office OPERATING AREA (includes connected activities inside and outside
   * the building). Not GFA. Ignored for condo. m2.
   */
  readonly officeOperatingAreaM2: Evidenced<Range>;
  readonly overlays: OverlayEvidence;
  /** v0.1: hypothetical redevelopment; any existing building is assumed removed. */
  readonly retainedBuildings: 'none-existing-assumed-removed';
}

/** Road after projection. Unknown alignments stay unknown. */
export interface NormalizedRoad {
  readonly id: string;
  readonly nearBoundary: Evidenced<XYSegment>;
  readonly farBoundary: Evidenced<XYSegment>;
  readonly centreline: Evidenced<XYSegment>;
  readonly rowWidthM: Evidenced<Range>;
  readonly roadDatumZ: Evidenced<Range>;
}

/**
 * Site after one-time normalization by the geometry module. This is what the
 * envelope, generator and independent checker consume.
 */
export interface NormalizedSite {
  readonly revision: number;
  /** Hash of the normalized input; echoed on every output. */
  readonly inputHash: string;
  readonly projection: LocalProjection;
  /** Original input preserved verbatim (evidence, unknowns, provenance). */
  readonly input: SiteInput;
  /** CCW outer, CW exclusion holes, metres, after quantization + revalidation. */
  readonly parcel: XYPolygon;
  /** Quantization step used by geometry, metres (e.g. 0.001). */
  readonly quantumM: number;
  /** Shoelace area of the normalized trace (outer minus holes), m2. */
  readonly traceAreaM2: number;
  /**
   * Site area used by rules: interval spanning trace and deed (if known), so each
   * rule takes its own adverse bound. m2.
   */
  readonly siteAreaM2: Range;
  readonly road: NormalizedRoad;
}
