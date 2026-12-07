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

Module loading and fixture construction happen before timing. Chrome startup, worker startup and message transfer, edit event handling, React updates, MapLibre rendering and map data loading are outside these measurements. Browser rendering and load performance remain unmeasured.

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
