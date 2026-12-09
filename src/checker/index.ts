import {
  CONTRACT_VERSION, unknown,
  type CheckReport, type CheckResult, type Concept, type Evidenced, type NormalizedSite, type Range, type RuleId, type RuleMeasures,
} from '../contracts';
import {
  atLeast, atMost, buildReport, classifyBuilding, gate, gateByTrigger, mr55OpenSpaceCheck, mr55OpenSpaceFraction, PARAMS,
  RULE_MATRIX_VERSION, summarize, triggerAny,
} from '../rules';
import { accessContext, accessStrip, rearWalkway, roadsideAccess, trafficLoop } from './access';
import { boundaryClearances } from './clearance';
import { areaBounds, exactScale, finiteRange } from './exact';
import { area2 } from './geometry';
import {
  agreesWithClaim, buildingSubject, InvalidProposal, readConcept, readSite, SITE, validateIdentity,
  type BuildingGeometry, type ConceptGeometry, type SiteGeometry,
} from './model';
import { readRoad, roadHeight, roadSetback } from './road';

const checker = 'independent-checker';

function evidenceRange(evidence: Evidenced<Range>, label: string, lowerBound = 0): Evidenced<Range> {
  return evidence.state === 'known' && !finiteRange(evidence.value, lowerBound)
    ? unknown(`Invalid ${label} evidence interval.`, evidence.citations)
    : evidence;
}

function roofAreaLimits(geometry: ConceptGeometry, site: SiteGeometry) {
  if (geometry.roof !== null) {
    const roof = area2(geometry.roof);
    return { min: roof, max: roof };
  }
  // Inclusion bounds keep independently known data useful without treating an
  // unsupported union as a numerical measurement.
  const areas = geometry.buildings.flatMap((b) =>
    b.masses.filter(({ mass }) => mass.topZ > 0).map(({ region }) => area2(region)),
  );
  const larger = areas.reduce((best, area) => area > best ? area : best, 0n);
  const sum = areas.reduce((total, area) => total + area, 0n);
  const unoccupiedGround = area2(geometry.planting) + area2(geometry.hardscape);
  const limit = site.parcel.area2 - unoccupiedGround;
  return { min: larger, max: sum < limit ? sum : limit };
}

function claimFailures(concept: Concept, counted: Range, roof: Range, planting: Range): string[] {
  const summary = concept.producerSummary;
  if (summary == null) return ['The concept is missing its producer summary.'];
  const checks = [
    ['counted floor area', summary.countedAreaM2, counted],
    ['roofed projection', summary.roofedProjectionM2, roof],
    ['planting area', summary.plantingM2, planting],
  ] as const;
  return checks.flatMap(([label, claim, range]) => agreesWithClaim(claim, range) ? [] : [
    `Producer ${label} claim ${String(claim)} m² disagrees with the independent interval [${range.min}, ${range.max}] m².`,
  ]);
}

/**
 * MR55 §33: exterior open space >= 30/100 (collective residential) or 10/100
 * (non-residential) of the building's LARGEST FLOOR. The largest floor is measured
 * independently from the exact floor outlines (all counted plates, incl. below grade,
 * which can only enlarge the denominator). The limit is enclosed outward.
 */
function mr55OpenSpace(
  building: BuildingGeometry, geometry: ConceptGeometry, open: Range, use: Concept['use'], grade: RuleMeasures['geometryGrade'],
): CheckResult {
  const id = 'mr55.open-space-largest-floor';
  const subject = buildingSubject(building.measures.buildingId);
  if (geometry.roof === null) {
    return gate(id, subject, 'unknown', [grade], ['Overlapping non-nested roof footprints require a polygon union outside the modeled scope.'], checker);
  }
  if (geometry.buildings.length > 1) {
    return gate(id, subject, 'unknown', [grade], ['Allocation of shared open space between several buildings under MR55 §33 is not modeled.'], checker);
  }
  if (geometry.mixedUse) {
    return gate(id, subject, 'unknown', [grade], ['Mixed-use floors leave the residential / non-residential §33 fraction unresolved.'], checker);
  }
  const largest2 = building.floors.reduce((best, { region }) => {
    const a = area2(region);
    return a > best ? a : best;
  }, 0n);
  const largest = areaBounds(largest2);
  const rho = mr55OpenSpaceFraction(use);
  const limit = exactScale(largest, rho.num, rho.den);
  if (!finiteRange(largest, 0) || !finiteRange(limit, 0)) {
    return gate(id, subject, 'unknown', [grade], ['The largest-floor limit exceeds the finite numerical range.'], checker);
  }
  const scalar = mr55OpenSpaceCheck(subject, use, open, largest, [grade]);
  return {
    ...atLeast({
      ruleId: id, subject, actual: open, limit, units: 'm2', inputGrades: [grade],
      reasons: [
        scalar.reasons[0]!,
        `Largest floor outline of this building: [${largest.min}, ${largest.max}] m²; open space is parcel trace minus roofed projection.`,
      ],
    }),
    producedBy: checker,
  };
}

function withOutwardLimits(report: CheckReport, m: RuleMeasures): CheckReport {
  // The scalar helpers specify the ratios and trigger semantics. Enclose the
  // same limits when binary64 multiplication/division rounds an endpoint inward.
  const rho = m.use === 'condo' ? PARAMS.bma.openLandResidential : PARAMS.bma.openLandNonResidential;
  const limits: Partial<Record<RuleId, Range>> = {
    'c5.far': exactScale(m.siteAreaM2, PARAMS.c5.farMax),
    'c5.osr': exactScale(m.totalCountedAreaM2, PARAMS.c5.osrOfGfa.num, PARAMS.c5.osrOfGfa.den),
    'c5.planting': exactScale(m.openSpacePlanM2, PARAMS.c5.plantingOfOpen.num, PARAMS.c5.plantingOfOpen.den),
    'bma.open-space-land': exactScale(m.siteAreaM2, rho.num, rho.den),
    'mr33.far': exactScale(m.siteAreaM2, PARAMS.mr33.farMax),
  };
  const results = report.results.map((r) => {
    const limit = limits[r.ruleId];
    if (limit === undefined || r.actual === null || r.limit === null || r.producedBy !== 'rules-scalar') return r;
    if (!finiteRange(limit)) {
      return gate(r.ruleId, r.subject, 'unknown', r.inputGrades, ['The rule limit exceeds the finite numerical range.'], checker);
    }
    if (r.limit.min === limit.min && r.limit.max === limit.max) return r;
    const compare = r.comparator === '<=' ? atMost : atLeast;
    const checked = compare({
      ...r, units: 'm2', actual: r.actual, limit,
      reasons: r.reasons.filter((reason) => !reason.startsWith('Indeterminate:') && !reason.startsWith('MR33 trigger')),
    });
    return r.ruleId === 'mr33.far'
      ? gateByTrigger(triggerAny(...report.classifications.map((c) => c.mr33)), checked, 'MR33')
      : checked;
  });
  return { ...report, results, overall: summarize(results, m.scenario) };
}

function makeReport(site: NormalizedSite, concept: Concept, parcel: SiteGeometry, geometry: ConceptGeometry): CheckReport {
  const computedRoof = roofAreaLimits(geometry, parcel);
  const roofed = { min: areaBounds(computedRoof.min).min, max: areaBounds(computedRoof.max).max };
  const open = {
    min: areaBounds(parcel.parcel.area2 - computedRoof.max).min,
    max: areaBounds(parcel.parcel.area2 - computedRoof.min).max,
  };
  const planting = areaBounds(area2(geometry.planting));
  const counted = areaBounds(geometry.buildings.reduce((sum, b) => sum + b.countedArea2, 0n));
  const grade = parcel.grade;
  if (![roofed, open, planting, counted].every((r) => finiteRange(r, 0))) {
    throw new InvalidProposal('c5.far', SITE, 'Combined area exceeds the finite numerical range.');
  }
  const evidence = site.input;
  const road = readRoad(site, parcel.parcel);
  const route = evidence.frontageRoad.connectingRoute;
  let frontageLengthM = evidenceRange(evidence.frontageLengthM, 'contiguous frontage length');
  if (evidence.scenario === 'documented-site' && frontageLengthM.state === 'known') {
    if ('reason' in road.near) frontageLengthM = unknown(road.near.reason, frontageLengthM.citations);
    else if (frontageLengthM.grade !== 'primary') {
      frontageLengthM = unknown(`The declared frontage length grade (${frontageLengthM.grade}) does not authenticate the length.`,
        frontageLengthM.citations);
    } else if (road.near.contactLengthUpperM !== undefined && frontageLengthM.value.max > road.near.contactLengthUpperM) {
      // Contact bounds the declaration. It does not supply a legal frontage length or establish route continuity.
      frontageLengthM = unknown('Declared frontage length exceeds the longest contiguous contact with the finite near ROW boundary.',
        frontageLengthM.citations);
    }
  }
  const measures: RuleMeasures = {
    use: concept.use,
    scenario: evidence.scenario,
    parcelProvenance: evidence.parcelProvenance,
    geometryGrade: grade,
    siteAreaM2: parcel.siteArea,
    deedAreaM2: evidence.deedAreaM2,
    traceAreaM2: parcel.trace.min,
    totalCountedAreaM2: counted,
    openSpacePlanM2: open,
    openSpaceBmaM2: open,
    plantingM2: planting,
    buildings: geometry.buildings.map((b) => b.measures),
    zoneMembership: evidence.zoneMembership,
    frontageRoad: {
      rowWidthM: road.width,
      publicStatus: evidence.frontageRoad.publicStatus,
      connectingRoute: route.state === 'known' &&
          (!Number.isFinite(route.value?.minContinuousRowM) || route.value.minContinuousRowM <= 0)
        ? unknown('Invalid connecting public ROW width.', route.citations)
        : route,
    },
    frontageLengthM,
    additionalRoadFrontage: evidence.additionalRoadFrontage,
    officeOperatingAreaM2: evidenceRange(evidence.officeOperatingAreaM2, 'office operating area'),
    overlays: { ...evidence.overlays, caatMaxHeightM: evidenceRange(evidence.overlays.caatMaxHeightM, 'CAAT height', -Infinity) },
  };
  const results: CheckResult[] = [];
  const messages = claimFailures(concept, counted, roofed, planting);
  const deed = site.input.deedAreaM2;
  if (messages.length > 0) {
    results.push(gate('site.area-reconciliation', SITE, 'fail', [grade], messages, checker));
  } else if (evidence.scenario === 'documented-site' && evidence.parcelProvenance === 'surveyed' &&
      deed.state === 'known' && (parcel.trace.min < deed.value.min || parcel.trace.max > deed.value.max)) {
    results.push(gate('site.area-reconciliation', SITE, 'conditional', [grade, deed.grade], [
      'The independently enclosed trace area is not wholly inside the deed interval.',
    ], checker));
  }
  if (geometry.roof === null) {
    for (const id of ['c5.osr', 'bma.open-space-land', 'c5.planting'] as const) {
      results.push(gate(id, SITE, 'unknown', [grade], ['Overlapping non-nested roof footprints require a polygon union outside the modeled scope.'], checker));
    }
  }
  if (geometry.buildings.length > 1) {
    results.push(gate('mr55.building-separation', SITE, 'unknown', [grade], [
      'No positive-volume overlap was found. The façade-dependent MR55 separation branch and shared clearances are unresolved.',
    ], checker));
  }
  if (geometry.mixedUse || evidence.retainedBuildings !== 'none-existing-assumed-removed') {
    const reason = geometry.mixedUse
      ? 'Mixed-use floors are outside the frozen single-use scope.'
      : 'Existing retained buildings are outside the redevelopment scope.';
    results.push(gate('c5.use-permitted', SITE, 'unknown', [grade], [reason], checker));
    for (const id of ['bma.open-space-land', 'c5.office-large-operating-area-access'] as const) {
      if (!results.some((r) => r.ruleId === id)) results.push(gate(id, SITE, 'unknown', [grade], [reason], checker));
    }
  }
  for (const b of geometry.buildings) {
    const subject = buildingSubject(b.measures.buildingId);
    const access = accessContext(b, geometry, parcel.parcel, road, grade);
    const boundary = boundaryClearances(b, parcel.parcel, road, grade, geometry.buildings.length);
    const classification = classifyBuilding(b.measures);
    let setback = roadSetback(b, road, grade);
    let mr55Setback = roadSetback(b, road, grade, 'mr55');
    let privateSides = boundary.privateSides;
    if (b.storeyScope.length > 0) {
      results.push(gate('c5.far', subject, 'unknown', [grade], b.storeyScope, checker));
    }
    if (b.floors.some(({ floor }) => floor.level < 0)) {
      const reason = 'Below-grade storeys make the legal storey-count qualification uncertain.';
      if (setback.status === 'pass' || setback.status === 'fail') setback = { ...setback, status: 'conditional', reasons: [...setback.reasons, reason] };
      if (mr55Setback.status === 'pass' || mr55Setback.status === 'fail') {
        mr55Setback = { ...mr55Setback, status: 'conditional', reasons: [...mr55Setback.reasons, reason] };
      }
      if (privateSides.status === 'pass' || privateSides.status === 'fail') {
        privateSides = { ...privateSides, status: 'conditional', reasons: [...privateSides.reasons, reason] };
      }
    }
    results.push(roadHeight(b, road, grade), setback, roadsideAccess(access), boundary.ring, privateSides);
    results.push(roadHeight(b, road, grade, 'mr55'), mr55Setback, mr55OpenSpace(b, geometry, open, concept.use, grade));
    if (concept.use === 'office') results.push(rearWalkway(access));
    if (classification.mr33 !== 'not-triggered') {
      results.push(...[accessStrip(access), trafficLoop(access), boundary.mr33Clearance()].map((r) =>
        gateByTrigger(classification.mr33, r, 'MR33'),
      ));
    }
  }
  return withOutwardLimits(buildReport({
    revision: site.revision,
    inputHash: site.inputHash,
    conceptId: concept.id,
    measures,
    checkerResults: results,
  }), measures);
}

/** Independently validate and measure a concept in the frozen normalized metric model. */
export function checkConcept(site: NormalizedSite, concept: Concept): CheckReport {
  try {
    validateIdentity(site, concept);
    const parcel = readSite(site);
    return makeReport(site, concept, parcel, readConcept(concept, parcel.parcel));
  } catch (error) {
    if (!(error instanceof InvalidProposal)) throw error;
    const results = [gate(error.ruleId, error.subject, 'fail', [], [error.message], checker)];
    return {
      contractVersion: CONTRACT_VERSION,
      ruleMatrixVersion: RULE_MATRIX_VERSION,
      revision: typeof site?.revision === 'number' ? site.revision : -1,
      inputHash: typeof site?.inputHash === 'string' ? site.inputHash : '',
      conceptId: typeof concept?.id === 'string' ? concept.id : '',
      classifications: [],
      results,
      overall: summarize(results, site?.input?.scenario),
    };
  }
}
