import type { Building, Concept, ConceptKind, Envelope, GroundTreatment, Mass } from '../contracts/concept';
import type { XYMultiPolygon, XYRing } from '../contracts/coords';
import type { NormalizedSite } from '../contracts/site';
import { COUNTED_AREA_CAP_M2, landOpenFraction, MIN_STOREY_HEIGHT_M } from '../geometry/envelope';
import { MM_PER_M, toMetres } from '../geometry/projection';
import { polygonToMm } from '../geometry/regions';
import { containsRectangle, rectangle, type BoundsMm, type PolygonMm } from '../geometry/topology';
import { bmaClearRingWidthM } from '../rules/evaluate';
import { PARAMS } from '../rules/matrix';
import { centredBox, expand, findRectangle, footprintArea, MIN_HALF_WIDTH_MM } from './rectangles';

const PARAPET_HEIGHT_M = 0.6;
const PARAPET_THICKNESS_MM = 200;
const REAR_WALK_M = 2;
const WALK_ALLOWANCE_MM = 25;
const TERRACE_MM = 1250;
const AREA_ALLOWANCE_M2 = 0.05;
const osr = PARAMS.c5.osrOfGfa.num / PARAMS.c5.osrOfGfa.den;
const plantingFraction = PARAMS.c5.plantingOfOpen.num / PARAMS.c5.plantingOfOpen.den;

interface DesignSlice {
  readonly baseZ: number;
  readonly topZ: number;
  readonly polygons: readonly PolygonMm[];
}

interface FootprintDomain {
  readonly top: readonly PolygonMm[];
  readonly fitsBelowTop: (box: BoundsMm) => boolean;
  readonly fits: (box: BoundsMm) => boolean;
}

function footprintDomain(slices: readonly DesignSlice[], baseZ: number, topZ: number): FootprintDomain | undefined {
  const relevant: DesignSlice[] = [];
  let coveredTo = baseZ;
  for (const slice of slices) {
    if (slice.topZ <= coveredTo) continue;
    if (slice.baseZ > coveredTo || slice.polygons.length === 0) return undefined;
    relevant.push(slice);
    coveredTo = slice.topZ;
    if (coveredTo >= topZ) break;
  }
  if (coveredTo < topZ || relevant.length === 0) return undefined;
  const top = relevant.at(-1)!.polygons;
  const lower = new Set(relevant.slice(0, -1).map(slice => slice.polygons));
  lower.delete(top);
  const lowerRegions = [...lower];
  const fitsBelowTop = (box: BoundsMm) => lowerRegions.every(region => region.some(p => containsRectangle(p, box)));
  return { top, fitsBelowTop, fits: box => top.some(p => containsRectangle(p, box)) && fitsBelowTop(box) };
}

interface Layout {
  readonly kind: 'broad-lower-block' | 'stepped-block';
  readonly lower: BoundsMm;
  readonly upper?: BoundsMm;
  readonly lowerLevels: number;
  readonly levels: number;
  readonly pavingMm: number;
}

interface DesignContext {
  readonly site: NormalizedSite;
  readonly slices: readonly DesignSlice[];
  readonly storeyHeightM: number;
  readonly parcel: PolygonMm;
  readonly floorBudget: number;
  readonly roofBudget: number;
}

function pavingMm(ctx: DesignContext, highestZ: number): number {
  const clearance = bmaClearRingWidthM({ min: highestZ, max: highestZ });
  const walk = ctx.site.input.use === 'office' ? Math.max(clearance, REAR_WALK_M) : clearance;
  return walk * MM_PER_M + WALK_ALLOWANCE_MM;
}

function groundFits(ctx: DesignContext, base: BoundsMm, walkMm: number): boolean {
  const pavedExtent = expand(base, walkMm);
  const open = ctx.site.traceAreaM2 - footprintArea(base);
  const planting = ctx.site.traceAreaM2 - footprintArea(pavedExtent);
  return planting >= open * plantingFraction + AREA_ALLOWANCE_M2
    && containsRectangle(ctx.parcel, pavedExtent);
}

function broadLayout(ctx: DesignContext): Layout | undefined {
  for (let levels = 3; levels >= 1; levels--) {
    const highestZ = levels * ctx.storeyHeightM + PARAPET_HEIGHT_M;
    const domain = footprintDomain(ctx.slices, 0, highestZ);
    if (!domain) continue;
    const walkMm = pavingMm(ctx, highestZ);
    // Open area remains trace area minus the single roofed footprint.
    const areaCapM2 = Math.min(
      ctx.roofBudget, ctx.floorBudget / levels,
      (ctx.site.traceAreaM2 - AREA_ALLOWANCE_M2) / (1 + levels * osr),
    );
    if (!(areaCapM2 > 0)) continue;
    const lower = findRectangle({
      components: domain.top, areaCapM2,
      accept: box => groundFits(ctx, box, walkMm) && domain.fitsBelowTop(box),
    });
    if (lower) return { kind: 'broad-lower-block', lower, lowerLevels: levels, levels, pavingMm: walkMm };
  }
  return undefined;
}

function steppedLayout(ctx: DesignContext, broad: Layout | undefined): Layout | undefined {
  const lowerLevels = 2;
  const terraceZ = lowerLevels * ctx.storeyHeightM;
  const base = footprintDomain(ctx.slices, 0, terraceZ + PARAPET_HEIGHT_M);
  if (!base) return undefined;
  const minUpperArea = (2 * MIN_HALF_WIDTH_MM / MM_PER_M) ** 2;
  const maxBaseArea = broad ? 0.78 * footprintArea(broad.lower) : Infinity;
  const steppedBudget = broad
    ? Math.min(ctx.floorBudget, broad.levels * footprintArea(broad.lower) - AREA_ALLOWANCE_M2)
    : ctx.floorBudget;
  for (let levels = 5; levels >= Math.max(3, (broad?.levels ?? 0) + 1); levels--) {
    const highestZ = levels * ctx.storeyHeightM + PARAPET_HEIGHT_M;
    const upperDomain = footprintDomain(ctx.slices, terraceZ, highestZ);
    if (!upperDomain) continue;
    const upperLevels = levels - lowerLevels;
    const walkMm = pavingMm(ctx, highestZ);
    const reserved = upperLevels * minUpperArea;
    const areaCapM2 = Math.min(
      maxBaseArea, ctx.roofBudget, (steppedBudget - reserved) / lowerLevels,
      (ctx.site.traceAreaM2 - AREA_ALLOWANCE_M2 - reserved * osr) / (1 + lowerLevels * osr),
    );
    if (!(areaCapM2 > 0)) continue;
    const lower = findRectangle({
      components: base.top, areaCapM2, minimumWidthMm: 2 * (TERRACE_MM + MIN_HALF_WIDTH_MM),
      // Keep a buildable upper core even where the road plane makes taller
      // slabs recede. The final upper plate can move anywhere within the terrace.
      acceptCentre: (x, y) => upperDomain.fits(centredBox(x, y, MIN_HALF_WIDTH_MM, MIN_HALF_WIDTH_MM)),
      accept: box => groundFits(ctx, box, walkMm) && base.fitsBelowTop(box),
    });
    if (!lower) continue;
    const baseArea = footprintArea(lower);
    const upperCapM2 = Math.min(
      baseArea * 0.64,
      (steppedBudget - lowerLevels * baseArea) / upperLevels,
      ((ctx.site.traceAreaM2 - baseArea - AREA_ALLOWANCE_M2) / osr - lowerLevels * baseArea) / upperLevels,
    );
    if (upperCapM2 < minUpperArea) continue;
    const upper = findRectangle({
      components: upperDomain.top, areaCapM2: upperCapM2, limits: expand(lower, -TERRACE_MM),
      accept: upperDomain.fitsBelowTop,
    });
    if (upper) return { kind: 'stepped-block', lower, upper, lowerLevels, levels, pavingMm: walkMm };
  }
  return undefined;
}

function outline(box: BoundsMm): XYRing {
  return rectangle(box).map(toMetres);
}

function plate(box: BoundsMm): XYMultiPolygon {
  return [{ outer: outline(box), holes: [] }];
}

function ring(outer: BoundsMm, inner: BoundsMm): XYMultiPolygon {
  return [{ outer: outline(outer), holes: [[...outline(inner)].reverse()] }];
}

function buildConcept(ctx: DesignContext, layout: Layout): Concept {
  const { site } = ctx;
  const id = `${site.inputHash}-${layout.kind}`;
  const buildingId = `${id}-building`;
  const step = ctx.storeyHeightM;
  const lowerPlate = plate(layout.lower);
  const upperPlate = layout.upper ? plate(layout.upper) : lowerPlate;
  const floors: Building['floors'] = Array.from({ length: layout.levels }, (_, level) => ({
    id: `${buildingId}-floor-${level}`,
    level,
    floorZ: level * step,
    outline: level < layout.lowerLevels ? lowerPlate : upperPlate,
    counted: true,
    use: site.input.use,
  }));
  const masses: Mass[] = floors.map(floor => ({
    id: `${buildingId}-occupied-${floor.level}`,
    kind: 'occupied',
    footprint: floor.outline,
    baseZ: floor.floorZ,
    topZ: (floor.level + 1) * step,
  }));
  const roofDeckZ = layout.levels * step;
  const highestZ = roofDeckZ + PARAPET_HEIGHT_M;
  const parapet = (label: string, box: BoundsMm, baseZ: number): Mass => ({
    id: `${buildingId}-${label}`,
    kind: 'parapet',
    footprint: ring(box, expand(box, -PARAPET_THICKNESS_MM)),
    baseZ, topZ: baseZ + PARAPET_HEIGHT_M,
  });
  if (layout.upper) masses.push(parapet('terrace-parapet', layout.lower, layout.lowerLevels * step));
  masses.push(parapet('roof-parapet', layout.upper ?? layout.lower, roofDeckZ));

  const pavedExtent = expand(layout.lower, layout.pavingMm);
  const ground: GroundTreatment = {
    hardscape: ring(pavedExtent, layout.lower),
    planting: [{
      outer: site.parcel.outer,
      holes: [...site.parcel.holes, [...outline(pavedExtent)].reverse()],
    }],
    access: [],
  };
  const lowerArea = footprintArea(layout.lower);
  const upperArea = layout.upper ? footprintArea(layout.upper) : lowerArea;
  return {
    id, kind: layout.kind, revision: site.revision, inputHash: site.inputHash, use: site.input.use,
    buildings: [{ id: buildingId, floors, masses, roofDeckZ, highestZ, storeys: floors.length }],
    ground,
    producerSummary: {
      countedAreaM2: layout.lowerLevels * lowerArea + (layout.levels - layout.lowerLevels) * upperArea,
      roofedProjectionM2: lowerArea,
      plantingM2: site.traceAreaM2 - footprintArea(pavedExtent),
    },
  };
}

export function generateConcepts(site: NormalizedSite, envelope: Envelope): Concept[] {
  if (site.inputHash !== envelope.inputHash || site.revision !== envelope.revision) return [];
  const floorBudget = Math.min(COUNTED_AREA_CAP_M2, envelope.areaUpperBoundM2.min) - AREA_ALLOWANCE_M2;
  const roofBudget = site.traceAreaM2 - landOpenFraction(site) * site.siteAreaM2.max - AREA_ALLOWANCE_M2;
  if (!(floorBudget > 0 && roofBudget > 0)) return [];
  const byRegion = new Map<XYMultiPolygon, PolygonMm[]>();
  const ctx: DesignContext = {
    site,
    slices: envelope.slices.map(({ baseZ, topZ, allowed }) => {
      const polygons = byRegion.get(allowed) ?? allowed.map(polygonToMm);
      byRegion.set(allowed, polygons);
      return { baseZ, topZ, polygons };
    }),
    storeyHeightM: site.input.use === 'office' ? 3.5 : MIN_STOREY_HEIGHT_M,
    parcel: polygonToMm(site.parcel), floorBudget, roofBudget,
  };
  const broad = broadLayout(ctx);
  const stepped = steppedLayout(ctx, broad);
  return [broad, stepped].flatMap(layout => layout ? [buildConcept(ctx, layout)] : []);
}
