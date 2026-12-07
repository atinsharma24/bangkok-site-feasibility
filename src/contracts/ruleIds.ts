/**
 * Stable rule identifiers. The full matrix (sources, status, applicability) lives in
 * src/rules/matrix.ts and must have exactly one entry per id (enforced by type).
 *
 * Prefixes: site.* evidence gates; c5.* / plan.* Bangkok Comprehensive Plan 2556;
 * bma.* BMA Building Control Ordinance 2544; mr33/mr55/mr69.* national ministerial
 * regulations; overlay.* / regime.* separate overlays and regimes.
 */
export const RULE_IDS = [
  'site.zone-membership',
  'site.area-reconciliation',
  'site.additional-frontage',
  'c5.use-permitted',
  'c5.office-large-operating-area-access',
  'c5.far',
  'c5.osr',
  'c5.planting',
  'c5.aggregate-after-subdivision',
  'plan.transport-reservation',
  'overlay.naradhiwas',
  'overlay.caat-height',
  'regime.eia-screening',
  'bma.large-building-class',
  'bma.road-height',
  'bma.road-height-wide-road-exception',
  'bma.road-setback',
  'bma.corner-chamfer',
  'bma.open-space-land',
  'bma.roadside-access',
  'bma.rear-walkway',
  'bma.private-side-openings',
  'bma.clear-ring',
  'mr55.road-setback',
  'mr55.road-height',
  'mr55.open-space-largest-floor',
  'mr55.building-separation',
  'mr33.trigger',
  'mr33.frontage-and-route',
  'mr33.site-access-strip',
  'mr33.traffic-loop',
  'mr33.clearance-6m',
  'mr33.far',
  'mr33.open-space',
  'mr69.emergency-systems',
] as const;

export type RuleId = (typeof RULE_IDS)[number];
