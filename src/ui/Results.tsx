import { useState } from 'react';
import type { CheckResult, Envelope, ValidationIssue } from '../contracts';
import { RULE_MATRIX } from '../rules/matrix';
import { SourceLinks } from './Evidence';
import { formatNumber, formatRange } from './format';
import { conceptMetrics, type CheckedConcept } from './resultMetrics';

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

export function ResultSummary({ checked, selected, envelope, warnings, onSelect, showEnvelope, showConcept, showChecks }: {
  checked: readonly CheckedConcept[];
  selected?: CheckedConcept;
  envelope: Envelope;
  warnings: readonly ValidationIssue[];
  onSelect: (conceptId: string) => void;
  showEnvelope: () => void;
  showConcept: () => void;
  showChecks: () => void;
}) {
  const metrics = selected ? conceptMetrics(selected) : undefined;
  return (
    <section className="result-summary" aria-label="Current feasibility result">
      <div className="result-heading">
        <h3>Feasibility result</h3>
        <span className="chip" data-grade={selected?.report.overall.status === 'fail' ? 'fail' : 'assumption'}>
          {selected?.report.overall.status === 'fail' ? 'Fails modeled checks' : 'Concept-stage conditional'}
        </span>
      </div>
      {selected ? (
        <>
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
      ) : <p className="result-empty">No checked concept found for this scenario.</p>}
      <div className="envelope-note">
        <div><strong>Modeled envelope</strong><small>Area upper bound {formatRange(envelope.areaUpperBoundM2, 'm²')}</small></div>
        <button type="button" disabled={!envelope.slices.some((slice) => slice.allowed.length)} onClick={showEnvelope}>View envelope</button>
      </div>
      {(envelope.unsupported.length > 0 || warnings.length > 0) && (
        <details className="result-limitations">
          <summary>Model warnings and unsupported conditions ({envelope.unsupported.length + warnings.length})</summary>
          <Issues issues={warnings} />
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
        <p>Concept-stage conditional. Individual checks describe the modeled proposal and its input evidence.</p>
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
