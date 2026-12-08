# ADR 0001 — Initial frozen contract (v0.1.0-initial-frozen)

Decision date 2026-12-07. Contract version `0.1.0-initial-frozen` is in use at the verified baseline `3fa19d8`.

## Decision
`src/contracts/**` defines the shared types between the UI, geometry and generation, the independent checker, and the worker. Any contract change bumps `CONTRACT_VERSION`.

## Boundaries
- **Geographic vs metric.** `LngLat` is a `[lng, lat]` tuple used only for input and provenance. `XY` is an `{x, y}` object in metres on one fixed `LocalProjection` (WGS84 tmerc). The two shapes differ on purpose, so the compiler rejects mixing them. Areas and distances are computed only in `XY`.
- **Rings.** Rings are open: the first vertex is not repeated at the end. A ring has at least 3 vertices, finite coordinates, no consecutive duplicates and non-zero area. Metric outer rings are CCW and holes are CW. Holes mean excluded land. `contracts/validation.ts` enforces structure only. Topology (self-intersection, hole containment, zone crossing) is reported with the same `ValidationCode`s by geometry and is re-derived independently by the checker. No shared topology code.
- **Vertical.** Every `z` is metres in the site datum, where construction ground = 0. Road level is `roadDatumZ` in the same datum. `...HeightM` fields are measured above construction ground.
- **Counted area.** Counted area is the sum of `FloorPlate.outline` areas with `counted: true`. Outlines are drawn to the exterior limits, including balconies and terraces. The roof deck is not a plate. v0.1 applies no exemptions. Roofed projection is the union of all `Mass` footprints with `topZ > 0`.
- **Uncertainty.** Numbers that can be uncertain are `Range {min, max}`. Provenance is `Evidenced<T>` (`known` with an `EvidenceGrade`, or explicit `unknown` with a reason). Unknowns are carried end to end and never defaulted.
- **Checker independence.** The checker consumes `NormalizedSite` and `Concept`, builds `RuleMeasures` with its own measurement code, and calls the pure `rules/` functions. It never imports geometry, the generator or Clipper. `Concept.producerSummary` is a claim only and must be recomputed.
- **Statuses.** `pass | fail | conditional | unknown | not-applicable`. `OverallStatus` is `fail | conditional`; there is no overall pass by construction.
- **Worker.** One job in flight. A newer revision replaces pending input. Responses echo `revision`, and the UI drops non-current ones (`isCurrentResponse`). A `result` with zero concepts means "no checked concept found".

## Scope frozen for v0.1
One C-5-6 parcel: a simple, possibly concave polygon with optional exclusion holes. One straight public frontage. Single-use condo or office. Hypothetical redevelopment with existing buildings removed. Corner sites, curved roads, mixed use and retained buildings are out of scope and surface as `unknown`.

## Consequences
The producer and checker use the same types and derive geometry independently. Changing a denominator, a datum or the ring convention is a contract change.
