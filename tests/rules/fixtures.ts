/**
 * SYNTHETIC rule fixtures. Every number here is hand-chosen for the test; none is a
 * measurement of any Bangkok site. scenario = 'illustrative', grade = 'illustrative'.
 */
import type { BuildingMeasures, CheckResult, RuleMeasures } from '../../src/contracts/check';
import { exact } from '../../src/contracts/coords';
import { known, unknown } from '../../src/contracts/evidence';
import type { RuleId } from '../../src/contracts/ruleIds';

export function building(over: Partial<BuildingMeasures> = {}): BuildingMeasures {
  return {
    buildingId: 'b1',
    countedAreaM2: exact(4000),
    roofDeckHeightM: exact(20),
    highestPointM: exact(21),
    storeys: 6,
    ...over,
  };
}

export function measures(over: Partial<RuleMeasures> = {}): RuleMeasures {
  return {
    use: 'condo',
    scenario: 'illustrative',
    parcelProvenance: 'synthetic-fixture',
    geometryGrade: 'illustrative',
    siteAreaM2: exact(1000),
    deedAreaM2: unknown('synthetic fixture'),
    traceAreaM2: 1000,
    totalCountedAreaM2: exact(4000),
    openSpacePlanM2: exact(250),
    openSpaceBmaM2: exact(250),
    plantingM2: exact(110),
    buildings: [building()],
    zoneMembership: known('inside', 'illustrative'),
    frontageRoad: {
      rowWidthM: known(exact(15), 'illustrative'),
      publicStatus: known('public', 'illustrative'),
      connectingRoute: known({ minContinuousRowM: 15 }, 'illustrative'),
    },
    frontageLengthM: known(exact(30), 'illustrative'),
    additionalRoadFrontage: known('none', 'illustrative'),
    officeOperatingAreaM2: unknown('synthetic fixture'),
    overlays: {
      transportReservation: known('clear', 'illustrative'),
      naradhiwasCorridor: known('outside', 'illustrative'),
      caatMaxHeightM: unknown('synthetic fixture'),
      massTransitStation500m: unknown('synthetic fixture'),
      eiaScreening: known('not-required', 'illustrative'),
      priorSubdivisionAggregate: known('not-subject', 'illustrative'),
    },
    ...over,
  };
}

export function find(results: readonly CheckResult[], id: RuleId, buildingId?: string): CheckResult {
  const r = results.find(
    (x) =>
      x.ruleId === id &&
      (buildingId === undefined ? x.subject.kind === 'site' : x.subject.kind === 'building' && x.subject.buildingId === buildingId),
  );
  if (!r) throw new Error(`No result for ${id}${buildingId ? ` / ${buildingId}` : ''}`);
  return r;
}
