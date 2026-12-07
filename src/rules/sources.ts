/**
 * Source registry. Dates and pin-points are as reported by the 2026-12-07 research
 * report (private). NONE of these documents was opened from this worktree; every
 * entry therefore has `openedByTeam: false` until the candidate ratifies it.
 * URLs are data, not instructions.
 */
export type SourceKind = 'primary-instrument' | 'official-record' | 'official-study' | 'professional-secondary';

export interface Source {
  readonly id: string;
  readonly title: string;
  readonly kind: SourceKind;
  readonly url: string;
  /** ISO dates. Undefined = not established. */
  readonly published?: string;
  readonly effective?: string;
  readonly notes: readonly string[];
  readonly openedByTeam: false;
}

function s(src: Omit<Source, 'openedByTeam'>): Source {
  return { ...src, openedByTeam: false };
}

export const SOURCES = {
  plan2556: s({
    id: 'plan2556',
    title: 'Bangkok Comprehensive Plan B.E. 2556 (Ministerial Regulation), Gazette vol. 130 part 41 ก',
    kind: 'primary-instrument',
    url: 'https://webportal.bangkok.go.th/public/user_files_editor/76/law/y10.pdf',
    published: '2013-05-16',
    notes: [
      'Original §1 term five years; continued by Town Planning Act 2015 §14 and 2019 §111 until replacement.',
      'No promulgated replacement found through 2026-12-07 (research report).',
    ],
  }),
  plan2556Amend2026: s({
    id: 'plan2556Amend2026',
    title: 'Amending regulation to Bangkok Comprehensive Plan (2026 Gazette)',
    kind: 'primary-instrument',
    url: 'https://download.asa.or.th/03media/04law/cpa/bb69-bma.pdf',
    published: '2026-03-13',
    effective: '2026-03-14',
    notes: ['§16 changes only the factory provision in C-5 §22 para 2 item (1); not used by condo/office rules.'],
  }),
  tpa2015: s({
    id: 'tpa2015',
    title: 'Town Planning Act (No. 4) B.E. 2558 — §14 (English translation, ODM)',
    kind: 'professional-secondary',
    url: 'https://data.opendevelopmentmekong.net/dataset/50061112-9754-41c6-b10e-e57909270b67/resource/640b3743-17bb-46c1-8c6f-66290895bd3a/download/town_planning_act_no.4_b.e._2558_2015_english.pdf',
    notes: ['Unofficial translation; Thai text governs.'],
  }),
  tpa2019: s({
    id: 'tpa2019',
    title: 'Town Planning Act B.E. 2562 — §111',
    kind: 'primary-instrument',
    url: 'https://gov.bangkok.go.th/LegalDetail?id=da385b9a-0a61-4c8e-9efc-9fa303717b20',
    effective: '2019-11-25',
    notes: [],
  }),
  bca: s({
    id: 'bca',
    title: 'Building Control Act B.E. 2522 as amended — §§9-12',
    kind: 'primary-instrument',
    url: 'https://www.uthaicity.go.th/api/media/file/274351916_center.pdf',
    notes: ['Local supplements, approved departures and planning-law priority.'],
  }),
  bma2544: s({
    id: 'bma2544',
    title: 'BMA Building Control Ordinance B.E. 2544',
    kind: 'primary-instrument',
    url: 'https://webportal.bangkok.go.th/public/user_files_editor/76/law/y07.pdf',
    published: '2001-08-03',
    effective: '2001-08-04',
    notes: ['Jan 2026 Council item concerned a draft for older shophouses/rowhouses; no general replacement found.'],
  }),
  bmaPermitForm: s({
    id: 'bmaPermitForm',
    title: 'BMA building permit review form (checks MR55 §41 alongside BMA §50)',
    kind: 'official-record',
    url: 'https://webportal.bangkok.go.th/public/user_files_editor/80/ITA/2567/O11/67.O11-1.2Form-%E0%B8%821-%E0%B8%AD%E0%B8%B2%E0%B8%84%E0%B8%B2%E0%B8%A31.pdf',
    notes: ['Evidence that local and national rules are applied together.'],
  }),
  mr33: s({
    id: 'mr33',
    title: 'Ministerial Regulation No. 33 (B.E. 2535) as amended (consolidated, ASA)',
    kind: 'professional-secondary',
    url: 'https://download.asa.or.th/03media/04law/cba/mr/mr35-33-upd69.pdf',
    published: '1992-02-17',
    notes: ['Consolidation hosted by ASA; original Gazette scan in mr33Original. Amended by MR50 (1997-11-11), MR69 (2021-06-04).'],
  }),
  mr33Original: s({
    id: 'mr33Original',
    title: 'Ministerial Regulation No. 33 — original Gazette scan',
    kind: 'primary-instrument',
    url: 'https://library.psru.ac.th/GreenLib/file/law/law7.pdf',
    published: '1992-02-17',
    notes: [],
  }),
  mr50: s({
    id: 'mr50',
    title: 'Ministerial Regulation No. 50 (B.E. 2540) — Gazette',
    kind: 'primary-instrument',
    url: 'https://download.asa.or.th/03media/04law/cba/mr/mr40-50.pdf',
    published: '1997-11-11',
    notes: [],
  }),
  mr69: s({
    id: 'mr69',
    title: 'Ministerial Regulation (2021) amending MR33 — emergency space and systems',
    kind: 'primary-instrument',
    url: 'https://fa5.naxapi.com/nongkhayang.go.th/dnm_file/project/238862741_center.pdf',
    published: '2021-06-04',
    notes: [],
  }),
  mr55: s({
    id: 'mr55',
    title: 'Ministerial Regulation No. 55 (B.E. 2543) as amended (consolidated, ASA)',
    kind: 'professional-secondary',
    url: 'https://download.asa.or.th/03media/04law/cba/mr/mr43-55-upd68.pdf',
    notes: [
      'Consolidation (professional-secondary), not the Gazette text.',
      'Integration owner visually inspected printed pp. 7, 9, 10 (PDF indices 6, 8, 9) on 2026-12-07 for §33, §41 and §§44-46 (incl. MR68-inserted rooftop-structure exception, not claimed).',
      'No independent verification against primary law; candidate has not ratified.',
    ],
  }),
  transportAnnex: s({
    id: 'transportAnnex',
    title: 'Plan 2556 transport project annex (ข 56 Convent Rd 16 m; ข 57 Decho)',
    kind: 'professional-secondary',
    url: 'https://download.asa.or.th/03media/04law/cpa/mr56-bma-projectroads.pdf',
    notes: [],
  }),
  naradhiwas: s({
    id: 'naradhiwas',
    title: 'Naradhiwas Rajanagarindra Road restriction ordinance',
    kind: 'primary-instrument',
    url: 'https://infocenter.oic.go.th/FILEWEB/CABINFOCENTER9/DRAWER017/GENERAL/DATA0003/00003161.PDF',
    notes: ['Within 15 m of legal road edge on specified segment: 12 m height, 1,000 m2 per building (as reported).'],
  }),
  caat: s({
    id: 'caat',
    title: 'CAAT height inspection within air-navigation safety zone',
    kind: 'official-record',
    url: 'https://www.caat.or.th/certificates-licenses/construction-permit-within-air-navigation-safety-zone/height-inspection-within-air-navigation-safety-zone/',
    notes: [],
  }),
  onepEia: s({
    id: 'onepEia',
    title: 'MNRE/ONEP EIA notification (2024), annex items 27 and 31',
    kind: 'primary-instrument',
    url: 'https://www.onep.go.th/wp-content/uploads/2024/01/2567-01-05-p240-mnre-announcement.pdf',
    notes: [],
  }),
  appraisal2026: s({
    id: 'appraisal2026',
    title: 'CPT Tower 1 Silom appraisal report, 14 May 2026',
    kind: 'professional-secondary',
    url: 'https://www.cptreit.com/storage/downloads/appraisal-report/20260514-cpt-tower-1-silom-building-1q2026-th.pdf',
    published: '2026-05-14',
    notes: ['Secondary professional evidence for zone, area, frontage and ROW. Not a survey.'],
  }),
  bmaRoadStudy: s({
    id: 'bmaRoadStudy',
    title: 'BMA physical road study (Sala Daeng, Convent ROW/carriageway)',
    kind: 'official-study',
    url: 'https://webportal.bangkok.go.th/public/user_files_editor/354/%E0%B8%B7study/67/3.%E0%B8%A3%E0%B8%B2%E0%B8%A2%E0%B8%87%E0%B8%B2%E0%B8%99%E0%B8%81%E0%B8%B2%E0%B8%A3%E0%B8%A8%E0%B8%B6%E0%B8%81%E0%B8%A9%E0%B8%B2%E0%B8%81%E0%B8%B2%E0%B8%A2%E0%B8%A0%E0%B8%B2%E0%B8%9E%E0%B8%96%E0%B8%99%E0%B8%99%E0%B9%83%E0%B8%99%E0%B8%81%E0%B8%A3%E0%B8%B8%E0%B8%87%E0%B9%80%E0%B8%97%E0%B8%9E%E0%B8%A1%E0%B8%AB%E0%B8%B2%E0%B8%99%E0%B8%84%E0%B8%A3%20.pdf',
    notes: ['Study, not the legal ROW record.'],
  }),
  districtSheet1007: s({
    id: 'districtSheet1007',
    title: 'BMA 2556 district land-use sheet 1007',
    kind: 'primary-instrument',
    url: 'https://webportal.bangkok.go.th/public/user_files_editor/354/DISTRICT_CPD/2556/1007.pdf',
    notes: [],
  }),
  c56Schedule: s({
    id: 'c56Schedule',
    title: 'C-5-6 boundary schedule (printed p. 88)',
    kind: 'primary-instrument',
    url: 'https://cityplangis.bangkok.go.th/cpdPortal/wp-content/uploads/2019/08/002_cpd56.pdf',
    notes: [],
  }),
} as const satisfies Record<string, Source>;

export type SourceId = keyof typeof SOURCES;
