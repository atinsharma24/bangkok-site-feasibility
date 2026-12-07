import { exact, type CheckResult, type EvidenceGrade, type Range, type RuleId } from '../contracts';
import { atLeast, bmaClearRingWidthM, gate, gateByTrigger, PARAMS, privateSideClearance } from '../rules';
import { distanceBounds, finiteRange } from './exact';
import { boundaryDistance, type Edge, type Polygon, type Region } from './geometry';
import { privateBoundary } from './access';
import { buildingSubject, type BuildingGeometry } from './model';
import type { RoadGeometry } from './road';

function clearance(
  id: RuleId, building: BuildingGeometry, occupied: Region, edges: readonly Edge[], limit: Range,
  grades: readonly EvidenceGrade[], reason: string,
): CheckResult {
  const subject = buildingSubject(building.measures.buildingId);
  const distance = boundaryDistance(occupied, edges);
  if (distance === null) return gate(id, subject, 'unknown', grades, ['No supported boundary distance.'], 'independent-checker');
  const actual = distanceBounds(distance);
  if (!finiteRange(actual)) return gate(id, subject, 'unknown', grades, ['Boundary distance exceeds the finite numerical range.'], 'independent-checker');
  return {
    ...atLeast({ ruleId: id, subject, actual, limit, units: 'm', inputGrades: grades, reasons: [reason] }),
    producedBy: 'independent-checker',
  };
}

export function boundaryClearances(
  building: BuildingGeometry, parcel: Polygon, road: RoadGeometry, grade: EvidenceGrade, buildingCount: number,
) {
  const aboveGrade = [
    ...building.masses.filter(({ mass }) => mass.topZ > 0).flatMap(({ region }) => region),
    ...building.floors.filter(({ floor }) => floor.floorZ >= 0).flatMap(({ region }) => region),
  ];
  const allLevels = [...building.masses.flatMap(({ region }) => region), ...building.floors.flatMap(({ region }) => region)];
  const b = building.measures;
  const subject = buildingSubject(b.buildingId);
  const height = { min: b.roofDeckHeightM.min, max: b.highestPointM.max };
  const clearRingRequired = {
    min: bmaClearRingWidthM(exact(height.min)),
    max: bmaClearRingWidthM(height),
  };
  let ring = clearance('bma.clear-ring', building, aboveGrade, parcel.edges, clearRingRequired, [grade],
    'Minimum above-grade distance to all parcel boundaries, including exclusions, using whole-building height.');
  if (buildingCount > 1 && ring.status !== 'fail') {
    ring = { ...ring, status: 'unknown', reasons: [...ring.reasons, 'Other buildings may obstruct the clear ring. Shared clear rings are outside the modeled scope.'] };
  }
  const requirement = privateSideClearance(height, b.storeys);
  const privateId = 'bma.private-side-openings';
  const privateEdges = privateBoundary(parcel, road);
  let privateSides: CheckResult;
  if (requirement.state === 'not-extracted') {
    privateSides = gate(privateId, subject, 'unknown', [grade], ['Lower-building side clearance content is not extracted.'], 'independent-checker');
  } else if (privateEdges === null) {
    privateSides = gate(privateId, subject, 'unknown', [grade], ['The authenticated public frontage cannot be distinguished from private boundaries.'], 'independent-checker');
  } else {
    privateSides = clearance(
      privateId, building, aboveGrade, privateEdges.privateEdges, exact(requirement.clearanceM), [grade, privateEdges.grade],
      'The declared conservative private-side/opening model measures from all above-grade extents to non-frontage boundaries and exclusions.',
    );
    if (privateEdges.extentIncomplete && privateSides.status !== 'fail') {
      privateSides = { ...privateSides, status: 'conditional',
        reasons: [...privateSides.reasons, 'Some collinear parcel boundary lies outside the authenticated frontage extent.'] };
    }
    if (requirement.state === 'indeterminate') privateSides = gateByTrigger('indeterminate', privateSides, 'Private-side threshold');
  }
  const mr33Clearance = () => clearance(
    'mr33.clearance-6m', building, allLevels, parcel.edges, exact(PARAMS.mr33.clearanceM), [grade],
    'Minimum distance from the outermost building extent at any elevation to parcel boundaries and exclusions. No foundation exception was applied.',
  );
  return { ring, privateSides, mr33Clearance };
}
