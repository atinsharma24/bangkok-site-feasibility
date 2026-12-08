# ADR 0003 — MR55 §33, §41, §44 evaluated by the independent checker

Decision date 2026-12-07. Matrix version `rules-2026-12-07.2` is in use at the verified baseline `3fa19d8`. Regulatory interpretations remain unratified and legal verification is incomplete.

## Source evidence

The 2026-12-07 visual inspection covered printed pp. 7, 9 and 10 (PDF indices 6, 8 and 9) of the ASA consolidation `mr43-55-upd68.pdf`. The source registry grades it `professional-secondary` and the matrix marks these entries `inspected-secondary`. The primary Gazette text and the remaining pages were outside the inspection. [ASA consolidation](https://download.asa.or.th/03media/04law/cba/mr/mr43-55-upd68.pdf) · [Source registry](../../src/rules/sources.ts)

## Rules as encoded (`PARAMS.mr55`, kept separate from `PARAMS.bma`)
- **§33**: exterior open space must be at least 30/100 of the building's **largest floor** (residential or collective residential, so condo) or 10/100 of it (non-residential, so office). The denominator is not site area (BMA §52) and not total floor area (C-5 OSR).
  - The checker measures the largest floor from the exact floor outlines and includes below-grade plates, which can only enlarge the denominator.
  - Open space is the parcel trace minus the roofed projection, with the limit enclosed outward.
  - The result is `unknown` when there are several buildings (allocation of shared open space is not modeled), an unsupported roof union, or mixed use.
- **§41**: on a ROW under 6 m, the setback is 3 m from the centreline. A building qualifies if it has more than two storeys or is over 8 m, or if it falls in one of the listed commercial/public/etc. categories. For qualifying buildings:
  - ROW under 10 m: 6 m from the centreline.
  - ROW from 10 m to 20 m inclusive: ROW/10 from the near boundary.
  - ROW over 20 m: 2 m from the near boundary.

  Category membership of condo and office is not modeled. A building that does not qualify by storeys or height is therefore treated as **indeterminate** (`conditional`), never as non-qualifying. A non-qualifying building on a ROW of 6 m or more gets no asserted distance, so the result is `unknown`.
- **§44**: height at every point must be at most 2 × the horizontal perpendicular distance to the opposite (far) ROW boundary of the nearest public road.
  - The vertical datum is road level or constructed ground (site datum 0). The **lower** of the two is used because it is more restrictive.
  - The MR68 rooftop-structure exception is **not claimed**: every mass is checked, including parapets and roof structures.
  - §§45–46 (two roads, corners) are outside scope and no exemption is presumed. Without single public-frontage evidence, or with a missing or unauthenticated alignment, the result is `unknown` or `conditional`.
  - Declared assumption: under single-frontage evidence, the declared frontage road is taken as the nearest public road.

## Independence
MR55 results come from the independent checker (`src/checker/road.ts`, `src/checker/index.ts`). They reuse the checker's own exact signed distances to the legal alignments, not producer geometry. The checker evaluates BMA §49/§50 and MR55 §44/§41 **separately**, each with its own parameters, trigger and datum. A BMA pass is never copied into an MR55 result. The scalar evaluator emits per-building placeholders (`unknown`), so a missing checker result can never pass silently.

## §50 interval sampling fix
`bmaRoadSetback` and `mr55RoadSetback` now sample a ROW interval at both ends **and** at every branch breakpoint inside it (6, 10 and 20 m). Interior branches are listed: [9, 21] m now lists the 10–20 branch. The mid-band distance is the hull over the samples: [15, 25] m gives 1.5–2 m, not 1.5 m. As a side effect, the producer envelope (which consumes `bmaRoadSetback`) now sees the adverse mid-band distance.

## Coverage statement
`summarize()` now always adds: "Not all applicable regulations are covered; legal verification is incomplete." The overall status remains at best `conditional`.

## Envelope and UI

The initial producer shaped the envelope for BMA §49 and §50. The checker could then reject generated concepts under MR55 §44 when the road datum sat above construction ground. The verified baseline incorporates MR55 road screening into the envelope and exposes open results and coverage limits in the UI. [Current screening](0004-low-rise-screening-and-checker.md) · [Evidence UI](../../src/ui/Evidence.tsx)
