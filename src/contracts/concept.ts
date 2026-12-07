import type { Range, XYMultiPolygon } from './coords';
import type { RuleId } from './ruleIds';
import type { UseType } from './site';

/**
 * Concept (design alternative) contract (frozen).
 *
 * COUNTED FLOOR AREA (interpretation, see docs/adr/0002):
 *  - Every `FloorPlate` with `counted: true` contributes the area of its `outline`
 *    (outer minus holes) to the building's counted area and to site GFA.
 *  - The outline is drawn to the EXTERIOR LIMITS of the floor including terraces and
 *    balconies (MR33 §1 as amended). The roof deck is NOT a floor plate.
 *  - v0.1 counts all usable plates and any parking shown; no bonus, basement or
 *    plant exemptions are applied.
 *
 * MASSES:
 *  - A `Mass` is a vertical prism occupying footprint x [baseZ, topZ) in site datum.
 *  - Occupied slabs are sliced at their tops; parapets and roof structures are their
 *    own masses so height rules see them.
 *  - Roofed projection (for open space) = union of all mass footprints with topZ > 0.
 *  - Two masses of DIFFERENT buildings must not overlap in positive area over a
 *    positive vertical interval.
 */
export type ConceptKind = 'broad-lower-block' | 'stepped-block' | 'tower';

export type FloorUse = 'condo' | 'office' | 'lobby' | 'parking' | 'plant';

export interface FloorPlate {
  readonly id: string;
  /** 0 = ground storey. Unique per building. */
  readonly level: number;
  /** Finished floor elevation, site datum, m. */
  readonly floorZ: number;
  readonly outline: XYMultiPolygon;
  readonly counted: boolean;
  readonly use: FloorUse;
}

export type MassKind = 'occupied' | 'parapet' | 'roof-structure';

export interface Mass {
  readonly id: string;
  readonly kind: MassKind;
  readonly footprint: XYMultiPolygon;
  /** site datum, m; baseZ < topZ. */
  readonly baseZ: number;
  readonly topZ: number;
}

export interface Building {
  readonly id: string;
  readonly floors: readonly FloorPlate[];
  readonly masses: readonly Mass[];
  /** Roof deck elevation (MR33 / BMA height reference), site datum, m. */
  readonly roofDeckZ: number;
  /** Highest point of any mass incl. parapet, site datum, m. */
  readonly highestZ: number;
  readonly storeys: number;
}

/** Ground treatment polygons; all must lie inside the parcel and outside roofed projection. */
export interface GroundTreatment {
  /** Uncovered paved/hard surfaces (incl. traffic loop, entrances). */
  readonly hardscape: XYMultiPolygon;
  /** Permeable planting (C-5 §22 planting area). */
  readonly planting: XYMultiPolygon;
  /** Declared access corridors (MR33 §2 strip, §3 loop, BMA §53 front clear width). */
  readonly access: readonly { readonly ruleId: RuleId; readonly region: XYMultiPolygon }[];
}

/** Producer-side claims; the checker must recompute and never trust these. */
export interface ProducerSummary {
  readonly countedAreaM2: number;
  readonly roofedProjectionM2: number;
  readonly plantingM2: number;
}

export interface Concept {
  readonly id: string;
  readonly kind: ConceptKind;
  readonly revision: number;
  readonly inputHash: string;
  readonly use: UseType;
  readonly buildings: readonly Building[];
  readonly ground: GroundTreatment;
  readonly producerSummary: ProducerSummary;
}

/** One horizontal band of the allowed envelope. */
export interface EnvelopeSlice {
  readonly baseZ: number;
  readonly topZ: number;
  readonly allowed: XYMultiPolygon;
}

export interface RuleExclusion {
  readonly ruleId: RuleId;
  readonly region: XYMultiPolygon;
  readonly baseZ: number;
  readonly topZ: number;
}

export interface UnsupportedCondition {
  readonly ruleId: RuleId;
  readonly reason: string;
}

export interface Envelope {
  readonly revision: number;
  readonly inputHash: string;
  readonly slices: readonly EnvelopeSlice[];
  readonly exclusions: readonly RuleExclusion[];
  readonly unsupported: readonly UnsupportedCondition[];
  /** Computational clearance applied (offset sagitta + quantization), metres. */
  readonly computationalMarginM: number;
  /** Upper bound on counted area if every allowed plate were built, m2. */
  readonly areaUpperBoundM2: Range;
}
