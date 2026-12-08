import { useState } from 'react';
import type { CheckResult, Envelope, Range, ValidationIssue } from '../contracts';
import { PARAMS, RULE_MATRIX } from '../rules/matrix';
import { SourceLinks } from './Evidence';
import { formatNumber, formatRange } from './format';
import {
  conceptMetrics, screenedFarShare, SCREENING_AREA_CAP_M2, SCREENING_HEIGHT_CAP_M,
  type candidateOutcome, type CheckedConcept, type roadScreening,
} from './resultMetrics';

const CONCEPT_LABEL = {
  'broad-lower-block': 'Broad lower block',
  'stepped-block': 'Stepped block',
  tower: 'Tower',
};

const STATUS_LABEL = {
  'pass': 'Check passes',
  'fail': 'Fails check',
  'conditional': 'Conditional',
  'unknown': 'Unknown',
  'not-applicable': 'Not applicable',
};

export function Issues({ issues }: { issues: readonly ValidationIssue[] }) {
  if (!issues.length) return null;
  return <ul className="issues-list">
    {issues.map((issue, index) => <li key={`${issue.path}-${issue.code}-${index}`}>
      {issue.message}<small>{issue.path} · {issue.code}</small>
    </li>)}
  </ul>;
}

function measured(value: number | undefined, unit = ''): string {
  return value !== undefined ? `${formatNumber(value)}${unit ? ` ${unit}` : ''}` : '—';
}

function ConceptComparison({ checked, activeConceptId, onView }: {
  checked: readonly CheckedConcept[];
  activeConceptId?: string;
  onView: (id: string) => void;
}) {
  const options = checked.map((entry, index) => ({
    ...entry,
    label: `${CONCEPT_LABEL[entry.concept.kind]} · ${index + 1}`,
    metrics: conceptMetrics(entry),
  }));
  const [first, second] = options;
  const firstHeight = first?.metrics.highest;
  const secondHeight = second?.metrics.highest;
  let comparison: string | undefined;
  if (options.length === 2 && first && second && firstHeight !== undefined && secondHeight !== undefined
    && formatNumber(firstHeight) !== formatNumber(secondHeight)) {
    const [lower, taller] = firstHeight < secondHeight ? [first, second] : [second, first];
    const lowerArea = lower.metrics.gfa;
    const tallerArea = taller.metrics.gfa;
    const areaComparison = lowerArea && tallerArea
      ? lowerArea.max < tallerArea.min ? ' and less counted floor area'
        : lowerArea.min > tallerArea.max ? ' and more counted floor area' : ''
      : '';
    comparison = `${lower.label} has the lower top height${areaComparison}.`;
  }
  return (
    <table className="concept-comparison" aria-describedby={comparison ? 'concept-comparison-note' : undefined}>
      <caption>Compare checked concepts</caption>
      <thead>
        <tr>
          <th scope="col">Measure</th>
          {options.map(({ concept, label }) => (
            <th scope="col" key={concept.id}>
              {label}
              <button type="button" aria-label={`View 3D for ${label}`}
                aria-pressed={activeConceptId === concept.id} onClick={() => onView(concept.id)}>View 3D</button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr><th scope="row">Top height</th>{options.map(({ concept, metrics }) =>
          <td key={concept.id}>{measured(metrics.highest, 'm')}</td>)}</tr>
        <tr><th scope="row">Most storeys</th>{options.map(({ concept, metrics }) =>
          <td key={concept.id}>{measured(metrics.storeys)}</td>)}</tr>
        <tr><th scope="row">Counted floor area</th>{options.map(({ concept, metrics }) =>
          <td key={concept.id}>{formatRange(metrics.gfa, 'm²')}</td>)}</tr>
        <tr><th scope="row">Modeled roofed footprint</th>{options.map(({ concept, metrics }) =>
          <td key={concept.id}>{measured(metrics.footprint, 'm²')}</td>)}</tr>
        <tr><th scope="row">C-5 open space</th>{options.map(({ concept, metrics }) =>
          <td key={concept.id}>{formatRange(metrics.planOpen, 'm²')}</td>)}</tr>
        <tr><th scope="row">Assessment</th>{options.map(({ concept, report }) => (
          <td key={concept.id}>
            <span className="chip" data-grade={report.overall.status}>
              {report.overall.status === 'fail' ? 'Fails checks' : 'Conditional'}
            </span>
            {report.overall.failing.length > 0 && <div>{report.overall.failing.length} failing rules</div>}
          </td>
        ))}</tr>
        <tr><th scope="row">Open rules</th>{options.map(({ concept, report }) => (
          <td key={concept.id}>{report.overall.open.length === 0 ? '0' : (
            <details>
              <summary aria-label={`${report.overall.open.length} open rules for ${CONCEPT_LABEL[concept.kind]}`}>
                {report.overall.open.length} open
              </summary>
              <ul>{report.overall.open.map((id) => {
                const statuses = [...new Set(report.results.filter(({ ruleId, status }) =>
                  ruleId === id && (status === 'unknown' || status === 'conditional')).map(({ status }) => STATUS_LABEL[status]))];
                return <li key={id}>{RULE_MATRIX[id]?.title ?? id}{statuses.length > 0 && <small>{statuses.join(' · ')}</small>}</li>;
              })}</ul>
            </details>
          )}</td>
        ))}</tr>
      </tbody>
      {comparison && <tfoot><tr><td colSpan={options.length + 1} id="concept-comparison-note">{comparison}</td></tr></tfoot>}
    </table>
  );
}

function percentage(value: Range) {
  if (value.max > 0 && value.max < 0.05) return '<0.1%';
  return `${formatRange(value)}%`;
}

export function ResultSummary({
  checked, selected, envelope, envelopeAvailable, road, candidates, warnings, fixture, nominalFar,
  activeConceptId, onSelect, onView3D, showEnvelope, showConcept, showChecks,
}: {
  checked: readonly CheckedConcept[];
  selected?: CheckedConcept;
  envelope: Envelope;
  envelopeAvailable: boolean;
  road: ReturnType<typeof roadScreening>;
  candidates: ReturnType<typeof candidateOutcome>;
  warnings: readonly ValidationIssue[];
  fixture: boolean;
  nominalFar?: number;
  activeConceptId?: string;
  onSelect: (conceptId: string) => void;
  onView3D: (conceptId: string) => void;
  showEnvelope: () => void;
  showConcept: () => void;
  showChecks: () => void;
}) {
  const metrics = selected ? conceptMetrics(selected) : undefined;
  const otherWarnings = warnings.filter((issue) => !candidates.rejected.includes(issue));
  const upperBound = road?.status === 'unavailable' ? undefined : envelope.areaUpperBoundM2;
  const share = screenedFarShare(upperBound, nominalFar);
  return (
    <section className="result-summary" aria-label="Current feasibility result">
      <div className="result-heading">
        <h3>Feasibility result</h3>
        {selected && <span className="chip" data-grade={selected.report.overall.status}>
          {selected.report.overall.status === 'fail' ? 'Fails modeled checks' : 'Concept-stage conditional'}
        </span>}
      </div>
      <div className="candidate-outcome">
        <strong>{candidates.generatedAndChecked === undefined
          ? 'Generated and checked count unavailable'
          : `${candidates.generatedAndChecked} of ${candidates.intended} intended candidates generated and independently checked`}</strong>
        <p>{checked.length} available · {candidates.rejected.length} reported rejected.</p>
        {candidates.rejected.length > 0 && <ul className="issues-list">
          {candidates.rejected.map(({ path, message }) => <li key={path}>{message}</li>)}
        </ul>}
        {candidates.generatedAndChecked === undefined
          ? <p>Only concepts with a matching report for the current scenario are available.</p>
          : candidates.generatedAndChecked < candidates.intended && <p>Reasons for missing candidates are unknown.</p>}
      </div>
      <div className="envelope-note">
        <div>
          <div className="envelope-title">
            <strong>{fixture ? 'Fixture envelope' : 'Restricted low-rise screening envelope'}</strong>
            <button type="button" disabled={!envelopeAvailable} onClick={showEnvelope}>View envelope</button>
          </div>
          {road?.status === 'unavailable'
            ? <p>Envelope unavailable while road setback and height screening are unsupported.</p>
            : <p>Modeled counted floor-area upper bound {formatRange(upperBound, 'm²')}.</p>}
          <p className="screened-share">{share
            ? <><strong>{percentage(share)} of the nominal FAR ceiling.</strong>{share.max === 0
              ? ' The envelope allows zero counted floor area under the modeled limits.'
              : ' This bounds the low-rise search. Each checked concept has its own counted GFA.'}</>
            : road?.status === 'unavailable'
              ? 'The share of the nominal FAR ceiling is unavailable until road screening is supported.'
              : !nominalFar
                ? 'The share of the nominal FAR ceiling requires a positive traced site area.'
                : 'The share of the nominal FAR ceiling is unavailable without a usable screened area bound.'}</p>
          {!fixture && <>
            <p>Computational caps are {formatNumber(SCREENING_HEIGHT_CAP_M)} m above construction ground for the envelope top and {formatNumber(SCREENING_AREA_CAP_M2, 0)} m² of counted floor area. The site’s legal development maximum remains undetermined.</p>
            <p>Capacity above {formatNumber(SCREENING_HEIGHT_CAP_M)} m is outside this screening.</p>
            <p>MR33 thresholds are ≥{formatNumber(PARAMS.mr33.highRiseRoofDeckAtLeastM)} m for high-rise (roof deck above construction ground) and ≥{formatNumber(PARAMS.mr33.extraLargeAreaAtLeastM2, 0)} m² for extra-large (counted floor area in one building).</p>
          </>}
          {road?.status === 'conditional' && <p className="road-conditional">{road.reason}</p>}
        </div>
      </div>
      {selected ? (
        <>
          <p className="field-note">Concept footprints are grid-aligned regardless of frontage orientation. Heights are above construction ground.</p>
          {checked.length > 1 && <ConceptComparison checked={checked} activeConceptId={activeConceptId} onView={onView3D} />}
          <label className="field">
            <span>Checked concept</span>
            <select value={selected.concept.id} onChange={(event) => onSelect(event.target.value)}>
              {checked.map(({ concept }, index) => (
                <option key={concept.id} value={concept.id}>{CONCEPT_LABEL[concept.kind]} · {index + 1}</option>
              ))}
            </select>
          </label>
          <dl className="metrics">
            <div><dt>Counted GFA</dt><dd>{formatRange(metrics?.gfa, 'm²')}</dd></div>
            <div><dt>Floor area ratio</dt><dd>{formatRange(metrics?.far, '', 2)}{metrics?.far && ' : 1'}</dd></div>
            <div><dt>Highest point</dt><dd>{measured(metrics?.highest, 'm')}</dd></div>
            <div><dt>Roof deck</dt><dd>{measured(metrics?.roof, 'm')}</dd></div>
            <div><dt>Plan open space</dt><dd>{formatRange(metrics?.planOpen, 'm²')}</dd></div>
            <div><dt>Planting</dt><dd>{formatRange(metrics?.planting, 'm²')}</dd></div>
            <div><dt>BMA land open space</dt><dd>{formatRange(metrics?.landOpen, 'm²')}</dd></div>
            <div><dt>Most storeys</dt><dd>{measured(metrics?.storeys)}</dd></div>
          </dl>
          <div className="result-actions">
            <button type="button" onClick={showConcept}>View concept</button>
            <button type="button" onClick={showChecks}>Review checks</button>
          </div>
        </>
      ) : <div className="result-empty"><p>No checked concept found for this scenario.</p><p>Feasibility remains undetermined.</p></div>}
      {(envelope.unsupported.length > 0 || otherWarnings.length > 0) && (
        <details className="result-limitations">
          <summary>Model warnings and unsupported conditions ({envelope.unsupported.length + otherWarnings.length})</summary>
          <Issues issues={otherWarnings} />
          <ul className="issues-list">
            {envelope.unsupported.map(({ ruleId, reason }, index) => <li key={`${ruleId}-${index}`}>
              {RULE_MATRIX[ruleId]?.title ?? ruleId}<small>{reason}</small>
            </li>)}
          </ul>
        </details>
      )}
    </section>
  );
}

function RuleRow({ result }: { result: CheckResult }) {
  const rule = RULE_MATRIX[result.ruleId];
  const unit = result.units === 'm2' ? 'm²' : result.units === 'm' ? 'm' : '';
  return (
    <details className="rule-row">
      <summary>
        <span className="rule-heading">
          <strong>{rule?.title ?? result.ruleId}</strong>
          <span className="chip" data-grade={result.status}>{STATUS_LABEL[result.status]}</span>
        </span>
        <span className="rule-values">
          <span><small>Actual</small> {formatRange(result.actual, unit, 2)}</span>
          <span><small>Limit</small> {result.comparator === 'gate' ? '' : result.comparator === '>=' ? '≥ ' : '≤ '}{formatRange(result.limit, unit, 2)}</span>
        </span>
        {result.subject.kind === 'building' && <small className="rule-subject">Building {result.subject.buildingId}</small>}
      </summary>
      <div className="rule-detail">
        {rule && <p>{rule.requirement}</p>}
        {result.reasons.length > 0 && <ul>{result.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>}
        <p>{result.margin === null ? '' : `Worst-case margin ${formatNumber(result.margin, 3)} ${unit} · `}
          {result.inputGrades.length ? `Input evidence ${result.inputGrades.join(', ')} · ` : ''}{
            result.producedBy === 'placeholder' ? 'Check pending' : result.producedBy === 'independent-checker' ? 'Independent checker' : 'Scalar rule'
          }</p>
        {rule && <SourceLinks citations={rule.citations} />}
      </div>
    </details>
  );
}

export function Checks({ selected, onBack }: { selected?: CheckedConcept; onBack: () => void }) {
  const [showOnlyOpen, setShowOnlyOpen] = useState(false);
  const report = selected?.report;
  const needsReview = report?.results.filter((result) =>
    result.status === 'conditional' || result.status === 'unknown' || result.status === 'fail') ?? [];
  const visible = showOnlyOpen ? needsReview : report?.results ?? [];
  return (
    <div className="panel-content">
      <div className="panel-heading">
        <h2>Rule checks</h2>
        <p>Individual checks describe the modeled proposal and its input evidence.</p>
      </div>
      {report ? (
        <>
          <div className="check-overview">
            <strong>{CONCEPT_LABEL[selected.concept.kind]}</strong>
            <div>{report.overall.failing.length} failing · {report.overall.open.length} open rule IDs</div>
            <small>{report.ruleMatrixVersion} · {report.overall.unratifiedRules.length} unratified interpretations</small>
          </div>
          <label className="review-filter"><input type="checkbox" checked={showOnlyOpen} onChange={(event) => setShowOnlyOpen(event.target.checked)} /> Show checks needing review ({needsReview.length})</label>
          {visible.length > 0
            ? <div className="rule-list">{visible.map((result, index) => <RuleRow key={`${result.ruleId}-${index}`} result={result} />)}</div>
            : <p className="quiet">No checks in this view.</p>}
        </>
      ) : (
        <div className="empty-panel">
          <p>Rule checks appear when the worker returns a checked concept for the current scenario.</p>
          <button type="button" onClick={onBack}>Return to scenario</button>
        </div>
      )}
    </div>
  );
}
