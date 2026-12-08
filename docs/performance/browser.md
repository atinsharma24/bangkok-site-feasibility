# Browser performance and production QA

Run from the repository root with the locked dependencies installed and permission to launch Chrome and listen on loopback. This optional benchmark uses the existing `dist` build, its feasibility worker and the bundled Overture GeoJSON. [Benchmark runner](../../scripts/benchmarks/browser.mjs)

```sh
npm run build
benchmark_output="$(mktemp -d "${TMPDIR:-/tmp}/gm-browser-qa.XXXXXX")"
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  node scripts/benchmarks/browser.mjs --output-dir "$benchmark_output"
```

Use any existing writable private directory outside the checkout for `--output-dir`. Omit the executable override if Playwright's matching Chromium is already installed. The runner creates one temporary Chrome profile and starts one Vite preview on an ephemeral `127.0.0.1` port. For browser HTTP(S) traffic it permits that port directly and points other destinations at an unusable loopback proxy. It never follows the app's external evidence links. The browser and preview close on completion, error or Ctrl-C. Playwright actions, assertions and readiness waits have 25-second timeouts, with a 20-minute overall watchdog. The Chromium flags and executable override match the existing browser configuration. [Playwright configuration](../../playwright.config.ts)

The runner writes the absolute `report.json` path, status, screenshot filenames, percentiles and target comparisons to stdout. A completed run has five cold desktop samples, 30 default edit samples, 30 concave edit samples and one untimed mobile layout pass. The caller's directory contains a private `gm-browser-*` subdirectory with the raw report and the app viewport captures `app-1440x900.png` and `app-390x844.png`. The mobile image covers the first viewport. A functional failure exits with status 1 and preserves measurements and diagnostics collected before the failure when the output directory was opened successfully. Compare completed runs using the same Chrome build, machine and data release.

## Timing and visual readiness

Cold timing starts at the document's navigation start. Each desktop run uses a fresh browser context, so browser storage and page and worker state start fresh. Chrome process startup and OS filesystem caches are outside this definition of cold. Cold readiness requires the production result DOM, the MapLibre load flag, local context readiness, and tile evidence for the parcel, roads and building context in the opening Site view.

Each timed edit starts at the page's capture listener for the native ROW input or use radio click. Playwright locator and scrolling overhead before that event falls outside the timed interval. Each parcel gets the same ten ROW values and twenty use changes. The runner waits for each result before starting the next. The default parcel starts from the production example. The concave parcel is drawn on the live map using eight canvas-relative clicks and its outer frontage is selected through the app. If a timed edit yields a checked concept in Concept view, readiness includes the selected concept's extrusion source. An edit that leaves the map in Site view uses the current parcel/ROW source.

- `toRequest` ends at the page-side feasibility worker post. `requestToResponse` ends at receipt of the matching revision on the main thread. This elapsed time includes worker startup when applicable, message transfer, compute and scheduling.
- `toResultDom` ends when a mutation observer first sees the matching committed result status and concept options. The runner checks the selected heights and counted GFA against the corresponding worker report.
- `toMapDraw` ends at a sampled WebGL draw call on the map canvas after the relevant MapLibre worker tile replies. The probe checks the active view, the current far ROW boundary and, where applicable, the selected concept's building IDs. It expects a nonempty tile bucket for the corresponding layer. Startup checks the context layers as well. The probe observes MapLibre's pinned worker protocol, so changes to that protocol may require a probe update.
- `toVisualCheckpoint` takes the later of the map draw's two animation-frame callbacks and the corresponding result DOM's two callbacks. Cold loads also include the map and context DOM checkpoint. This is a browser-side visual-readiness proxy. It does not measure compositor presentation, pixel completion, or the time until every tile is drawn. The page-side probes add overhead to the measurement. The screenshots are taken after a brief draw-quiet period and can be reviewed independently.
- `normalize`, `envelope`, `generate` and `check` come from the production feasibility worker. `workerStageSum` adds those four values. The browser diagnostics include available main-thread long-task entries and per-context counts, total duration and maximum duration. The fifth desktop context includes the interactive checks as well as the cold-load sample.

The browser launches headless with ANGLE SwiftShader software rendering requested. The report records the WebGL renderer string when the browser exposes it. The measurements represent this headless configuration, and mobile uses a narrow desktop Chromium viewport at device scale factor 1. Physical GPU performance and phone performance require separate measurements.

Percentiles are nearest rank in milliseconds using `ceil(q × n)` on sorted observations. With five cold samples, p95 is the slowest sample. The report compares cold visual-readiness p95 with **3,000 ms**, and separately compares the worker's envelope and generation stage p95 with **100 ms** and **500 ms**, respectively. The generation target applies to the generation stage alone. These targets do not change the exit status. A partial group has no target verdict. [CPU-only feasibility benchmark](feasibility.md)

## QA coverage

The run checks the parsed building and transport counts against the shipped manifest, validates both default checked alternatives and opens each available concave alternative. It checks matching worker revision and input hash, rendered result metrics, extrusion readiness and responsive map dimensions and horizontal overflow. It verifies that the illustrative results remain conditional and that the zone check and evidence stay unknown. A notch-edge frontage must withhold the envelope, and substituting the outer edge must restore it. Zero ROW must remove the previous result and keep computation idle until the width is corrected.

The 30 serial edits per parcel are followed by a separate concave burst of three ROW edits. The report records how many revisions the real worker was sent, since rapid edits may settle separately on a fast run. The observer compares each committed result during these edits against the controls and delivered revision. This can detect stale committed DOM results. It does not expose transient stale pixels or prove a forced worker race. The run records console warnings and errors, page exceptions, browser request failures, HTTP errors and WebGL context losses. Errors from the browser's optional local favicon lookup are recorded without affecting QA.

## Runner preflight and browser suite

- `node --check scripts/benchmarks/browser.mjs` passed.
- `node scripts/benchmarks/browser.mjs --help` printed the invocation and exited successfully.
- The runner exited with status 1 and named the missing `dist/index.html` when invoked without a local build. The preflight stopped before preview or Chrome startup.
- `npm run test:e2e -- --list` discovered seven Playwright tests.
- At the earlier application baseline `1be9183`, the reported verification was 221 automated tests and seven Chrome tests on a Mac. At the verified baseline `3fa19d8`, independent verification passed 224 automated tests and seven tests in real Chrome. [Playwright suite](../../tests/e2e/workspace.pw.ts)

## Production browser benchmark results

**Pending.** The preflight environment could neither launch Chrome nor listen on loopback. Record the benchmarked commit, browser and machine, completed sample counts, p50 and p95 timings with target verdicts, runtime probe outcomes and screenshot review here after a production-build run.
