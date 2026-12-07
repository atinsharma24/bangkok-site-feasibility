import {
  exact, known, unknown, validateSiteInput,
  type GeoPolygon, type GeoSegment, type LngLat, type SiteInput, type SourceCitation, type UseType, type XY,
  type Evidenced,
} from '../contracts';
import { SILOM_313_REPORTED } from '../rules/siteEvidence';
import { signedArea, type Coordinates } from '../map/coordinates';

const reportedPoint = SILOM_313_REPORTED.reportedLocation;
export const SITE_LOCATION: LngLat = reportedPoint.state === 'known'
  ? reportedPoint.value
  : [100.532573, 13.727728];

export function makeDemoParcel(coordinates: Coordinates): GeoPolygon {
  // Synthetic 64 x 76 m rectangle. Only its location is anchored to the reported point.
  const center = coordinates.toXY(SITE_LOCATION);
  const radians = 22 * Math.PI / 180;
  const east = Math.cos(radians);
  const north = Math.sin(radians);
  const outer = [[-32, -38], [32, -38], [32, 38], [-32, 38]].map(([x, y]) =>
    coordinates.toLngLat({ x: center.x + x! * east - y! * north, y: center.y + x! * north + y! * east }),
  );
  return { outer, holes: [] };
}

export interface ScenarioDraft {
  readonly parcel: GeoPolygon;
  readonly parcelProvenance: 'synthetic-fixture' | 'user-drawn';
  readonly edgeIndex: number;
  readonly rowWidth: string;
  readonly use: UseType;
}

export function demoDraft(coordinates: Coordinates): ScenarioDraft {
  return {
    parcel: makeDemoParcel(coordinates),
    parcelProvenance: 'synthetic-fixture',
    edgeIndex: 0,
    rowWidth: '34',
    use: 'condo',
  };
}

export function scenarioWidth(text: string): number | null {
  if (!text.trim()) return null;
  const width = Number(text);
  return Number.isFinite(width) && width > 0 ? width : null;
}

export function frontageGeometry(
  parcel: GeoPolygon, index: number, width: number | null, coordinates: Coordinates,
): {
  edge: GeoSegment; near?: GeoSegment; far?: GeoSegment; center?: GeoSegment; lengthM: number; unsupported?: string;
} | null {
  const a = parcel.outer[index];
  const b = parcel.outer[(index + 1) % parcel.outer.length];
  if (!a || !b) return null;
  const edge = { a, b };
  const start = coordinates.toXY(a);
  const end = coordinates.toXY(b);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthM = Math.hypot(dx, dy);
  const vertices = parcel.outer.map(coordinates.toXY);
  const area = signedArea(vertices);
  if (width === null || !Number.isFinite(lengthM) || lengthM <= 0 || !area) return { edge, lengthM };

  // Exterior is right of a CCW edge and left of a CW edge.
  const orientation = Math.sign(area);
  // The straight road must lie outside the entire parcel. Allow for the
  // millimetre geometry grid when comparing vertices to the frontage line.
  if (vertices.some((p) => orientation * (dx * (p.y - start.y) - dy * (p.x - start.x)) / lengthM < -.002)) {
    return { edge, lengthM, unsupported: 'The selected frontage is an inner edge. The straight alignment would cross the parcel or place it on the road side.' };
  }
  const offset = ({ x, y }: XY, along: number, out: number) => coordinates.toLngLat({
    x: x + along * dx / lengthM + out * orientation * dy / lengthM,
    y: y + along * dy / lengthM - out * orientation * dx / lengthM,
  });
  // The straight scenario road covers lateral projections across the entire parcel.
  const along = vertices.map((p) => ((p.x - start.x) * dx + (p.y - start.y) * dy) / lengthM);
  const low = Math.min(0, ...along) - 30;
  const high = Math.max(lengthM, ...along) + 30;
  const line = (out: number): GeoSegment => ({ a: offset(start, low, out), b: offset(start, high, out) });
  try {
    const near = line(0);
    const far = line(width);
    const center = line(width / 2);
    if ([near, far, center].every(validSegment)) return { edge, lengthM, near, far, center };
  } catch {
    // The declared width can be unprojectable. Preserve it as a scenario value.
  }
  return { edge, lengthM };
}

export function buildScenario(draft: ScenarioDraft, revision: number, coordinates: Coordinates): SiteInput | null {
  const width = scenarioWidth(draft.rowWidth);
  if (width === null) return null;
  const road = frontageGeometry(draft.parcel, draft.edgeIndex, width, coordinates);
  const alignment = (segment?: GeoSegment) => segment
    ? known(segment, 'illustrative', [], 'Straight line generated from the selected parcel edge and assumed width.')
    : unknown(road?.unsupported ?? 'A finite road alignment could not be generated for this edge and width.');
  return {
    revision,
    scenario: 'illustrative',
    zone: 'C-5-6',
    use: draft.use,
    parcel: draft.parcel,
    parcelProvenance: draft.parcelProvenance,
    zoneMembership: unknown('Parcel containment within C-5-6 has not been established.'),
    deedAreaM2: unknown('A deed area is unavailable for this scenario polygon.'),
    frontageRoad: {
      id: 'scenario-frontage',
      name: 'Assumed frontage road',
      nearBoundary: alignment(road?.near),
      farBoundary: alignment(road?.far),
      centreline: alignment(road?.center),
      rowWidthM: known(exact(width), 'illustrative', [], 'Editable legal right-of-way scenario width.'),
      carriagewayWidthM: unknown('Paved carriageway width is unavailable.'),
      roadDatumZ: known(exact(0), 'assumption', [], 'Road surface assumed level with construction ground.'),
      publicStatus: known('public', 'assumption', [], 'Public road assumed for modeling.'),
      connectingRoute: unknown('Public road route continuity and minimum width have not been established.'),
    },
    frontageLengthM: road && road.lengthM > 0
      ? known(exact(road.lengthM), 'illustrative', [], 'Length of the selected scenario edge.')
      : unknown('Choose a non-degenerate parcel edge.'),
    additionalRoadFrontage: known('none', 'assumption', [], 'A single frontage is assumed.'),
    officeOperatingAreaM2: unknown('Office operating area under Plan §4 has not been specified.'),
    overlays: {
      transportReservation: SILOM_313_REPORTED.transportReservation,
      naradhiwasCorridor: unknown('Parcel overlap with the Naradhiwas corridor has not been established.'),
      caatMaxHeightM: SILOM_313_REPORTED.caatMaxHeightM,
      massTransitStation500m: unknown('Parcel-level station proximity has not been established.'),
      eiaScreening: SILOM_313_REPORTED.eiaScreening,
      priorSubdivisionAggregate: unknown('Parcel subdivision and prior use history have not been established.'),
    },
    retainedBuildings: 'none-existing-assumed-removed',
  };
}

/** Opt-in integration for surveyed sites. The demo has no such record. */
export interface DocumentedSite {
  readonly site: SiteInput;
  readonly parcelCitations: readonly SourceCitation[];
}

function validSegment({ a, b }: GeoSegment): boolean {
  return (a[0] !== b[0] || a[1] !== b[1])
    && [a, b].every(([lng, lat]) => Number.isFinite(lng) && Math.abs(lng) <= 180
      && Number.isFinite(lat) && Math.abs(lat) <= 90);
}

function citedPrimary(value: Evidenced<unknown>): boolean {
  return value.state === 'known' && value.grade === 'primary' && value.citations.some((cite) => cite.sourceId.trim());
}

export function hasDocumentedEvidence(documented?: DocumentedSite): documented is DocumentedSite {
  if (!documented) return false;
  const { site, parcelCitations } = documented;
  const road = site.frontageRoad;
  const width = road.rowWidthM.state === 'known' ? road.rowWidthM.value : undefined;
  const alignments = [road.nearBoundary, road.farBoundary, road.centreline];
  return site.scenario === 'documented-site'
    && site.parcelProvenance === 'surveyed'
    && parcelCitations.some((cite) => cite.sourceId.trim())
    && site.zoneMembership.state === 'known' && site.zoneMembership.value === 'inside'
    && road.publicStatus.state === 'known' && road.publicStatus.value === 'public'
    && width !== undefined && width.min > 0 && width.max >= width.min && Number.isFinite(width.max)
    && alignments.every((evidence) => evidence.state === 'known' && validSegment(evidence.value))
    && [site.zoneMembership, road.publicStatus, ...alignments, road.rowWidthM].every(citedPrimary)
    && validateSiteInput(site).every((issue) => issue.severity !== 'error');
}

/** Retain the chosen frontage only if an edit leaves a clear edge correspondence. */
export function updatedFrontage(previous: GeoPolygon, edited: GeoPolygon, index: number): number {
  if (index < 0) return -1;
  if (previous.outer.length === edited.outer.length) return index;
  const start = previous.outer[index];
  const end = previous.outer[(index + 1) % previous.outer.length];
  const same = (a: LngLat, b?: LngLat) => !!b
    && Math.abs(a[0] - b[0]) < 1e-8 && Math.abs(a[1] - b[1]) < 1e-8;
  return edited.outer.findIndex((vertex, i) => same(vertex, start)
    && same(edited.outer[(i + 1) % edited.outer.length]!, end));
}
