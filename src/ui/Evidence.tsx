import type { Evidenced, LocalProjection, Range, SiteInput, SourceCitation } from '../contracts';
import { RULE_MATRIX_AS_OF, RULE_MATRIX_VERSION } from '../rules/matrix';
import { SILOM_313_REPORTED } from '../rules/siteEvidence';
import { SOURCES, type SourceId } from '../rules/sources';
import { formatRange } from './format';

export function SourceLinks({ citations }: { citations: readonly SourceCitation[] }) {
  if (!citations.length) return null;
  return (
    <ul className="source-links">
      {citations.map(({ sourceId, page, clause, note }, index) => {
        const source = Object.hasOwn(SOURCES, sourceId) ? SOURCES[sourceId as SourceId] : undefined;
        const title = [clause || source?.title || sourceId, page && `p. ${page}`].filter(Boolean).join(' · ');
        const url = source && page && /^\d+$/.test(page) ? `${source.url}#page=${page}` : source?.url;
        return <li key={`${sourceId}-${index}`}>
          {url ? <a href={url} target="_blank" rel="noreferrer" title={source?.title}>{title} ↗</a> : title}
          {note && <span className="source-note">{note}</span>}
        </li>;
      })}
    </ul>
  );
}

const metres = (value: Range) => formatRange(value, 'm');
const area = (value: Range) => formatRange(value, 'm²');

function Item<T>({ label, evidence, format }: {
  label: string; evidence: Evidenced<T>; format?: (value: T) => string;
}) {
  return (
    <li className="evidence-item">
      <div className="evidence-item-title">
        <strong>{label}</strong>
        <span className="chip" data-grade={evidence.state === 'known' ? evidence.grade : 'unknown'}>
          {evidence.state === 'known' ? evidence.grade : 'unknown'}
        </span>
      </div>
      {evidence.state === 'known' ? (
        <p>{format ? format(evidence.value) : String(evidence.value)}{evidence.note && ` · ${evidence.note}`}</p>
      ) : <p>{evidence.reason}</p>}
      <SourceLinks citations={evidence.citations} />
    </li>
  );
}

export function Evidence({ isIllustrative, site, projection, parcelCitations }: {
  isIllustrative: boolean;
  site: SiteInput | null;
  projection: LocalProjection;
  parcelCitations?: readonly SourceCitation[];
}) {
  const reported = SILOM_313_REPORTED;
  return (
    <div className="panel-content evidence-content">
      <div className="panel-heading">
        <h2>Evidence &amp; limitations</h2>
        <p>Concept-stage conditional. Site evidence, modeled assumptions, and open regulatory conditions are shown below.</p>
      </div>
      {isIllustrative ? (
        <section className="evidence-group">
          <h3>313 Silom · reported reference</h3>
          <p>The secondary appraisal locates the study. Its reported area, frontage and zoning describe the property referenced by that source.</p>
          <ul className="evidence-list">
            <Item label="Property point" evidence={reported.reportedLocation} format={([lng, lat]) => `${lat}° N, ${lng}° E · approximate`} />
            <Item label="Reported zoning" evidence={reported.zone} />
            <Item label="Reported aggregate area" evidence={reported.aggregateParcelAreaM2} format={area} />
            <Item label="Reported frontage length" evidence={reported.frontageLengthM} format={metres} />
            <Item label="Reported right-of-way" evidence={reported.rowWidthM} format={metres} />
            <Item label="Reported carriageway" evidence={reported.carriagewayWidthM} format={metres} />
            <Item label="Parcel boundary" evidence={reported.parcelBoundary} />
            <Item label="Legal ROW alignment" evidence={reported.legalRowAlignment} />
          </ul>
        </section>
      ) : (
        <section className="evidence-group">
          <h3>Documented parcel</h3>
          <p>Surveyed boundary supplied with the site record.</p>
          <SourceLinks citations={parcelCitations ?? []} />
        </section>
      )}
      {site && (
        <section className="evidence-group">
          <h3>Inputs used in the model</h3>
          {isIllustrative && <p>The parcel shape and zone are scenario assumptions. The selected edge and editable ROW determine the straight road geometry where the model supports it.</p>}
          <ul className="evidence-list">
            <Item label="Zone membership" evidence={site.zoneMembership} />
            <Item label="Deed area" evidence={site.deedAreaM2} format={area} />
            <Item label="Frontage length" evidence={site.frontageLengthM} format={metres} />
            <Item label="Right-of-way width" evidence={site.frontageRoad.rowWidthM} format={metres} />
            <Item label="Near ROW boundary" evidence={site.frontageRoad.nearBoundary} format={() => 'Finite segment'} />
            <Item label="Far ROW boundary" evidence={site.frontageRoad.farBoundary} format={() => 'Finite segment'} />
            <Item label="Road centreline" evidence={site.frontageRoad.centreline} format={() => 'Finite segment'} />
            <Item label="Road level (site datum)" evidence={site.frontageRoad.roadDatumZ} format={metres} />
            <Item label="Public road status" evidence={site.frontageRoad.publicStatus} />
            <Item label="Route continuity" evidence={site.frontageRoad.connectingRoute} format={({ minContinuousRowM }) => `${minContinuousRowM} m minimum ROW`} />
            <Item label="Additional frontage" evidence={site.additionalRoadFrontage} />
            {site.use === 'office' && <Item label="Office operating area" evidence={site.officeOperatingAreaM2} format={area} />}
          </ul>
        </section>
      )}
      <section className="evidence-group">
        <h3>Overlays and separate reviews</h3>
        {site ? (
          <ul className="evidence-list">
            <Item label="Transport reservation" evidence={site.overlays.transportReservation} />
            <Item label="Naradhiwas corridor" evidence={site.overlays.naradhiwasCorridor} />
            <Item label="CAAT height limit" evidence={site.overlays.caatMaxHeightM} format={metres} />
            <Item label="Station proximity" evidence={site.overlays.massTransitStation500m} />
            <Item label="EIA screening" evidence={site.overlays.eiaScreening} />
            <Item label="Prior subdivision" evidence={site.overlays.priorSubdivisionAggregate} />
          </ul>
        ) : <p>Complete the scenario to review the evidence gates sent to the worker.</p>}
      </section>
      <section className="evidence-group scope-note">
        <h3>Scope</h3>
        <p>One C-5-6 parcel, one straight public frontage and one use. Existing buildings are assumed removed in the redevelopment model. Local context geometry is for orientation.</p>
        <p>Rule matrix {RULE_MATRIX_VERSION} ({RULE_MATRIX_AS_OF}). The source registry records unratified interpretations and references pending review.</p>
        <p>Geometry uses fixed WGS84 transverse Mercator in metres ({projection.id}). Heights are relative to construction ground.</p>
      </section>
    </div>
  );
}
