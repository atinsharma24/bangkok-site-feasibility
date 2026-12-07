/**
 * Coordinate, unit and ring conventions (frozen).
 *
 * GEOGRAPHIC (input / provenance only)
 *  - `LngLat` is WGS84 decimal degrees in GeoJSON axis order: [longitude, latitude].
 *  - Geographic values are never used for distance or area. They are converted once
 *    by the geometry normalizer into the fixed local metric plane.
 *
 * LOCAL METRIC (all computation)
 *  - `XY` is metres on a fixed WGS84 transverse Mercator plane (`LocalProjection`),
 *    x = east, y = north, relative to the projection's false origin.
 *  - Object shape `{x, y}` is deliberately different from the `[lng, lat]` tuple so the
 *    compiler rejects accidental mixing.
 *
 * RINGS
 *  - All rings in contracts are OPEN: the first vertex is NOT repeated at the end.
 *    GeoJSON closed rings must be opened at the import boundary.
 *  - A ring has >= 3 vertices, finite coordinates, no consecutive duplicate vertices
 *    and non-zero area.
 *  - Geographic input rings may have any orientation; the normalizer orients them.
 *  - Metric rings: outer ring counter-clockwise (positive signed shoelace area with
 *    x east / y north), hole rings clockwise (negative signed area).
 *  - Holes represent EXCLUDED land (not part of the building site). A hole touching
 *    the outer ring at more than one point is invalid; split the parcel instead.
 *  - Simple polygons only: no self-intersections; holes strictly inside outer, holes
 *    pairwise disjoint. These topological checks are owned by the geometry normalizer
 *    and independently re-done by the checker (codes in validation.ts).
 *
 * UNITS
 *  - Lengths and elevations: metres (m). Areas: square metres (m2). Ratios: unitless.
 *  - Contracts carry floating metres. Geometry may quantize internally (e.g. integer mm);
 *    the quantum and derived margins are reported, see `NormalizedSite.quantumM`.
 *
 * VERTICAL (z)
 *  - Every `z`/`...Z` field is an elevation in metres relative to the SITE DATUM,
 *    defined as construction ground level of the site = 0.000 m.
 *  - Road level is expressed in the same datum (e.g. -0.5 means road 0.5 m below
 *    construction ground). Height above road = z - roadDatumZ.
 *  - "Height" fields (suffix `HeightM`) are measured above construction ground (z = 0)
 *    unless the field name says otherwise.
 */

/** WGS84 [longitude, latitude] in decimal degrees (GeoJSON order). */
export type LngLat = readonly [lng: number, lat: number];

/** Open WGS84 ring (first vertex not repeated). Orientation free on input. */
export type GeoRing = readonly LngLat[];

export interface GeoPolygon {
  readonly outer: GeoRing;
  /** Exclusion rings: land inside the outer ring that is NOT part of the site. */
  readonly holes: readonly GeoRing[];
}

/** Finite straight segment. Endpoints delimit the authenticated valid extent. */
export interface GeoSegment {
  readonly a: LngLat;
  readonly b: LngLat;
}

/** Local metric point, metres, x east / y north. */
export interface XY {
  readonly x: number;
  readonly y: number;
}

/** Open metric ring. Outer: CCW. Hole: CW. */
export type XYRing = readonly XY[];

export interface XYPolygon {
  readonly outer: XYRing;
  readonly holes: readonly XYRing[];
}

/** Zero or more disjoint polygons. Empty array = empty region. */
export type XYMultiPolygon = readonly XYPolygon[];

export interface XYSegment {
  readonly a: XY;
  readonly b: XY;
}

/** Fixed local projection; one per supported zone, never per input. */
export interface LocalProjection {
  readonly id: string;
  readonly kind: 'tmerc';
  readonly ellipsoid: 'WGS84';
  readonly lon0Deg: number;
  readonly lat0Deg: number;
  readonly k0: number;
  readonly falseEastingM: number;
  readonly falseNorthingM: number;
}

/**
 * Closed numeric interval [min, max] in the unit named by the field.
 * Exact values use min === max. Used for both measurement error and evidence
 * uncertainty; rules evaluate the adverse bound per rule (see rules/compare.ts).
 */
export interface Range {
  readonly min: number;
  readonly max: number;
}

export function exact(value: number): Range {
  return { min: value, max: value };
}

export function range(min: number, max: number): Range {
  if (!(min <= max)) throw new RangeError(`Invalid range [${min}, ${max}]`);
  return { min, max };
}

/** value ± absError (absError >= 0). */
export function plusMinus(value: number, absError: number): Range {
  if (!(absError >= 0)) throw new RangeError(`Invalid absError ${absError}`);
  return { min: value - absError, max: value + absError };
}
