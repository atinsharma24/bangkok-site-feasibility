# ADR 0003 — MR55 §33, §41, §44 evaluated by the independent checker

Date: 2026-12-07 · Matrix version: `rules-2026-12-07.2` · Status: proposed; **not ratified by the candidate; legal verification incomplete**

## Evidence actually used
- Source: ASA professional-secondary consolidation `mr43-55-upd68.pdf` (`SOURCES.mr55`, kind `professional-secondary`).
- The integration owner visually inspected printed pp. 7, 9 and 10 (PDF indices 6, 8, 9) on 2026-12-07. No other page was read. The primary Gazette text was **not** independently verified, and no broader legal research was done.
- Matrix entries use the new content status `inspected-secondary`, and `ratifiedByCandidate` stays `false`. `openedByTeam` stays `false`: that field records candidate ratification, not this inspection.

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

## Producer and UI implications at the time of this decision

The notes below record the implementation when this decision was written. The production worker and envelope later incorporated MR55 road screening. See the [current screening ADR](0004-low-rise-screening-and-checker.md).
- `src/geometry/envelope.ts` still marks `mr55.*` as unsupported. It shapes only for BMA §49 (datum = road datum) and §50 (`'triggered'`). If the road datum is **above** constructed ground, MR55 §44 (datum 0) is stricter than the envelope, so generated concepts can fail it in the checker. The producer should use `min(roadDatum, 0)`.
- The UI should show the open and unknown rule list and the coverage statement. The UI was not changed in this task.
