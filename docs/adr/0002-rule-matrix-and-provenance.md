# ADR 0002 — Rule matrix, conditional gates and source provenance

Decision date 2026-12-07. This ADR describes matrix version `rules-2026-12-07.1`. The verified baseline `3fa19d8` uses `rules-2026-12-07.2`, which incorporates the MR55 decision. Regulatory interpretations remain unratified. [ADR 0003](0003-mr55-road-and-open-space.md)

## Provenance
The initial source registry and matrix took pages, clauses, and publication and effective dates **as reported** in the 2026-12-07 research report, without independent inspection of the cited documents. Consolidations hosted by ASA are graded `professional-secondary`. The registry lists Gazette scans separately where available. ADR 0003 records the later inspection of selected MR55 pages. [Source registry](../../src/rules/sources.ts) · [Rule matrix](../../src/rules/matrix.ts) · [ADR 0003](0003-mr55-road-and-open-space.md)

Baseline as reported: Bangkok Comprehensive Plan 2556, published 2013-05-16 and continued by TPA 2015 §14 and TPA 2019 §111 (effective 2019-11-25). The 2026 amendment (effective 2026-03-14) changes only the factory item, which condo and office do not use. The BMA Building Control Ordinance 2544 took effect 2001-08-04. Local and national rules are applied **together**, as the BMA permit form does. MR55 is not treated as warning-only.

## Encoded rules (scalar, `rules/evaluate.ts`)
- C-5 FAR `G <= 10A`. OSR `O_plan >= 3/100·G`. Planting `T >= 1/2·O_plan`. All thresholds are inclusive, and fractions use exact integer ratios.
- BMA §52 land open space `O_bma >= 30/100·A` (condo) or `10/100·A` (office). This denominator is kept distinct from the C-5 OSR (GFA) and from MR55 §33 (largest floor, content not extracted).
- C-5 §22(10): office operating area strictly > 10,000 m² (operating area, not GFA). It then needs public ROW >= 12 m or the station exception. Unknown station evidence stays open.
- MR33 §1 triggers: roof deck >= 23.00 m or counted area >= 10,000 m² per building. §2 frontage >= 12 m and ROW/route >= 10 m (<= 30,000 m²) or >= 18 m. §5 FAR applies only when MR33 is triggered and is a separate entry from C-5 FAR.
- BMA large class (> 2,000 m², or >= 15 m and > 1,000 m²) and MR33 are classifications, not checks.
- Helpers for checker geometry: §49 limit `roadDatumZ + 2·d_far`. §50 branches (ROW < 6: 3 m from centreline for all buildings; qualifying: < 10: 6 m from centreline; 10–20 inclusive: W/10 from the near boundary; > 20: 2 m from the near boundary). §55 ring 1 m through 15 m, 2 m above. Private sides 3 m (declared conservative combination of BMA §54 and MR55 §50).

## Conditional gates and non-claims
- An interval that straddles a limit is `conditional`. Rules take the adverse bound automatically (FAR uses the smallest area, land open space the largest). A §50 width interval that spans branches is `conditional` and lists both branches, because the rule is non-monotone.
- An indeterminate trigger turns a would-be fail into `conditional`. A pass stays a pass only because it holds whether or not the rule applies.
- Rules whose content was not extracted (MR33 §6; MR69) always emit `unknown` when they apply. For MR55 §33, §41 and §44, see ADR 0003. §§45–46 remain unmodeled.
- Site evidence gates: zone membership, deed/trace reconciliation (non-surveyed traces are always conditional, with no tolerance asserted), single frontage, aggregate after subdivision, transport reservation (ข 56/ข 57), Naradhiwas, CAAT and EIA. Unknown evidence gives `unknown`.
- A stricter number from one instrument is never used to decide another instrument's applicability.
- `summarize()` returns at best `conditional` with `modeledChecksPass: true`.

## Declared assumptions (must be shown in UI and ratified)
- All plates count, including parking. No zoning exemptions are verified.
- The stronger §50 qualifying setback is used where the small-residential exception is unresolved. Exactly 8 m with <= 2 storeys is treated as indeterminate.
- §52(7) rear walkway applies to office only.
- The §49 wide-road relief is not claimed.

## Site evidence vs illustrative inputs
`rules/siteEvidence.ts` records reported values only. The 2026-05-14 appraisal is cited as `secondary` for the 313 Silom location point, C-5-6, 5,212 m² aggregate over two parcels, approximately 64 m frontage, 34 m ROW, and 24 m carriageway. The reported widths of 9.00 m ROW for Sala Daeng and 15.20 m ROW for Convent are also `secondary`, attributed to the BMA study. The parcel boundary, legal ROW lines, road datum, route continuity, CAAT and EIA are explicitly `unknown`. The app uses a synthetic parcel outline pending an authenticated boundary. Test fixtures are synthetic and use illustrative scenarios. [Site evidence registry](../../src/rules/siteEvidence.ts)

## Known gaps
ADR 0003 encodes MR55 §33, §41 and §44 from an inspected professional-secondary consolidation and documents their evaluation by the checker. The interpretations remain unratified. Open items include the MR33 §6 percentage, BMA §53 geometric details and the §48 branch choice, the exact §50 qualifying class, CAAT datum conversion, station geometry, parking and basement exemptions, and tolerance for deed vs trace. The cited pages and operative text require verification. [ADR 0003](0003-mr55-road-and-open-space.md)
