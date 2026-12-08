# Feasibility compute benchmark

Run from the repository root with the locked Node dependencies installed.

```sh
node scripts/benchmarks/feasibility.mjs
node scripts/benchmarks/feasibility.mjs --gate
node scripts/benchmarks/feasibility.mjs --gate --envelope-ms 300 --generation-ms 500 --warmups 10 --samples 50
```

The first command reports JSON and lists any missed targets. The second exits with status 1 if any scenario exceeds **100 ms envelope p95** or **500 ms generation p95**. The third illustrates a configurable gate. A run also fails if a fixture does not produce its expected nonempty envelope and two checked options. The timing gate is opt-in. `npm run check` stays independent of machine speed. [Benchmark script](../../scripts/benchmarks/feasibility.mjs)

## What is measured

Vite transforms the production TypeScript for Node in middleware mode without opening a listening port. Each interaction synchronously calls the same `computeFeasibility` function invoked by the browser worker. It uses the production monotonic clock and reports the worker's stage timings for validation and normalization, envelope construction, design generation and independent checking. Total compute comes from a separate monotonic measurement around the function call. These are CPU-side elapsed wall times, which include runtime effects such as garbage collection and process scheduling. The stage percentiles are calculated separately from the total percentiles. [Production entry](../../src/worker/computeFeasibility.ts)

The default run discards 10 warmups and measures 50 interactions **per scenario**. The minimum sample count is 30. The runner rotates scenario order and increments the revision in each round while holding the fixture geometry and evidence fixed. Percentiles use the nearest rank, `ceil(q × n)`, on sorted measurements. JSON includes the runtime and machine metadata, scenario inputs, resulting hashes, band counts and checked options. Use the same machine and runtime for comparisons.

Module loading and fixture construction happen before timing. Chrome startup, worker startup and message transfer, edit event handling, React updates, MapLibre rendering and map data loading are outside these measurements. Production browser load and rendering results are tracked separately. [Browser benchmark](browser.md)

## Fixtures

All scenarios use the app's production projection and one straight, assumed public frontage with a road datum of 0 m. The default uses the UI's own `demoDraft` and `buildScenario` functions. The other two parcels use fixed metre coordinates relative to the production projection origin. They exercise the same scenario builder within the ±1 km input guard.

| Scenario | Use and shape | Trace area | Frontage / assumed ROW |
| --- | --- | ---: | ---: |
| `default-ui` | Condo, rotated 64 × 76 m rectangle near the reported location of 313 Silom | 4,864 m² | 64 m / 34 m |
| `concave-12` | Office, 12 exterior vertices in a 76 × 68 m outline with two rear notches | 4,366 m² | 76 m / 8 m |
| `stress` | Condo, 60 exterior vertices in a 180 × 120 m outline with 14 rear notches and four 8 × 8 m interior exclusions | 20,124 m² | 180 m / 8 m |

## Baseline at `532266f`

Measured with `node scripts/benchmarks/feasibility.mjs --gate`, starting at `2026-12-07T19:25:31.964Z`. Apple M4, 10 logical CPUs, 16 GiB RAM, Darwin 27.2.0 arm64, Node v26.13.0, V8 14.6.202.34-node.40 and Vite 8.4.1. All three inputs returned 11 envelope bands, a 9,995 m² modeled area upper bound, one three-storey broad block and one five-storey stepped block. All six option reports were conditional with zero definite failures. The scenarios carried 11, 8 and 7 open rule IDs per report, respectively.

Times are **p50 / p95** in milliseconds.

| Scenario | Normalize | Envelope | Generate | Check | Total compute |
| --- | ---: | ---: | ---: | ---: | ---: |
| `default-ui` | 0.122 / 0.238 | 0.227 / 0.267 | 0.716 / 0.807 | 9.564 / 9.858 | 10.656 / 10.997 |
| `concave-12` | 0.113 / 0.213 | 2.658 / 2.824 | 4.672 / 4.926 | 19.143 / 19.491 | 26.621 / 27.116 |
| `stress` | 0.216 / 0.355 | 185.785 / 188.739 | 79.123 / 82.781 | 80.666 / 81.614 | 345.970 / 351.874 |

The default and 12-vertex fixtures met both targets. The stress fixture met the generation target and missed the envelope target at 188.739 ms p95. The gate therefore exited with status 1. These results describe this machine, runtime and fixture set.

## Clipped-ring validation compared with `1be9183`

A Node CPU profile of the baseline benchmark put 7,019 of 7,446 envelope samples (94.3%) in validation of the clipping output. Boundary-clearance capsules are constructed before the band loop. Within the loop, a road slab that already contains the allowed region can skip clipping. The expensive work was testing segment pairs in the rings produced by the remaining difference and intersection operations, including the checks between shells and holes.

The validator sorts edges by their minimum grid x coordinate and reuses each ring's endpoint bounds for self-intersection and shell/hole checks within the clip. Disjoint bounds rule out an intersection. Touching bounds proceed to the existing integer segment predicate when both axes overlap. The validator also checks adjacent backtracking, signed area, strict hole containment and hole overlap. This preserves the clipping sequence, conservative margins and per-rule exclusions. The scan can still examine quadratically many pairs when many edges span the same x interval. [Region clipping](../../src/geometry/regions.ts)

### Gate results

Ran `node scripts/benchmarks/feasibility.mjs --gate` with 10 warmups and 50 samples per scenario. The baseline began at `2026-12-07T21:41:00.528Z`. The optimized run began at `2026-12-07T21:48:27.597Z` and took 12.52 seconds wall time. Both ran on Apple M4, 10 logical CPUs, 16 GiB RAM, Darwin 27.2.0 arm64, Node v26.13.0, V8 14.6.202.34-node.40 and Vite 8.4.1.

Times are **p50 / p95** in milliseconds.

| Scenario | Version | Normalize | Envelope | Generate | Check | Total compute |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `default-ui` | Baseline | 0.129 / 0.236 | 0.241 / 0.311 | 0.673 / 0.730 | 9.601 / 9.974 | 10.654 / 11.124 |
| `default-ui` | Optimized | 0.127 / 0.231 | 0.228 / 0.277 | 0.697 / 0.785 | 9.523 / 9.679 | 10.585 / 10.785 |
| `concave-12` | Baseline | 0.120 / 0.219 | 2.650 / 2.764 | 4.640 / 5.007 | 19.142 / 19.678 | 26.591 / 27.250 |
| `concave-12` | Optimized | 0.122 / 0.221 | 1.007 / 1.124 | 4.581 / 4.837 | 18.765 / 19.221 | 24.460 / 25.156 |
| `stress` | Baseline | 0.229 / 0.362 | 183.992 / 189.538 | 79.173 / 83.126 | 80.898 / 83.808 | 344.460 / 354.589 |
| `stress` | Optimized | 0.228 / 0.354 | 9.916 / 11.019 | 78.939 / 81.504 | 80.092 / 80.991 | 169.488 / 172.771 |

The baseline exited with status 1 because the stress envelope exceeded 100 ms p95. The optimized run exited with status 0 and met the 100 ms envelope and 500 ms generation targets on all three fixtures. The stress envelope p95 fell by 94.2% from the fresh baseline. A separate optimized gate run also passed at 10.528 ms stress envelope p95 and 12.75 seconds wall time.

### Geometry verification

An in-memory Vite comparison loaded the geometry modules from `git show 1be9183:<path>` and ran the production worker against the fixtures constructed by the benchmark. The complete results after removing timing fields were deeply equal at three revisions per fixture. This compared every slice and exclusion vertex, ring and polygon order, evidence status, generated concept and independent check report.

The prior one-off comparison also reported matches on 120 seeded parcels with rotated concavities, holes, varied road extents, datum and width intervals, and missing evidence across 897 bands and 815 exclusions. It reported matches on 1,000 seeded integer difference and intersection results, including 98 flagged degeneracies. The original case stream is unavailable for exact replay.

Run `npm test -- tests/geometry/strict-topology.test.ts` to compare the pruned validator with the existing brute-force predicates on 768 distinct integer polygons (seed 72028, 384 valid and 384 invalid). Hand-built cases cover point contacts, 1 mm gaps, collinear overlap, crossing and nested rings, and island preservation in clipping. The integration regressions check geometry under input-order changes, the area and rule attribution of a known height cut, and two independently checked proposals on the same split parcel. [Seeded and hand-built tests](../../tests/geometry/strict-topology.test.ts) · [Integration tests](../../tests/integration/cross-check.test.ts)

At the verified baseline `3fa19d8`, `npm run check` passed typechecking, all 224 automated tests and the production build. `git diff --check` passed during the optimization check. [Browser benchmark and QA](browser.md)
