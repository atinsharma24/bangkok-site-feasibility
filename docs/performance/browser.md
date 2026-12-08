# Browser performance and production QA

Run from the repository root with the locked dependencies installed and permission to launch Chrome and listen on loopback. This optional benchmark uses the existing `dist` build, its feasibility worker and the bundled Overture GeoJSON. [Benchmark runner](../../scripts/benchmarks/browser.mjs)

```sh
npm run build
benchmark_output="$(mktemp -d "${TMPDIR:-/tmp}/gm-browser-qa.XXXXXX")"
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  node scripts/benchmarks/browser.mjs --output-dir "$benchmark_output"
```

Use any existing writable private directory outside the checkout for `--output-dir`. Omit the executable override if Playwright's matching Chromium is already installed. The runner creates one temporary Chrome profile and starts one Vite preview on an ephemeral `127.0.0.1` port. For browser HTTP(S) traffic it permits that port directly and points other destinations at an unusable loopback proxy. It never follows the app's external evidence links. The browser and preview close on completion, error or Ctrl-C. Playwright actions, assertions and readiness waits have 25-second timeouts, with a 20-minute overall watchdog. The Chromium flags and executable override match the existing browser configuration. [Playwright configuration](../../playwright.config.ts)

The runner writes the mode, absolute `report.json` path, status and screenshot filenames to stdout. A full run adds percentiles and target comparisons and collects five cold desktop samples, 30 default edit samples, 30 concave edit samples and one untimed mobile layout pass. The caller's directory contains a private `gm-browser-*` subdirectory with the raw report and the app viewport captures `app-1440x900.png` and `app-390x844.png`. The mobile image covers the first viewport. A functional failure exits with status 1 and preserves measurements and diagnostics collected before the failure when the output directory was opened successfully. Compare completed full runs using the same Chrome build, machine and data release.

For a short diagnostic run, pass `--smoke` after the output directory. Smoke mode runs one cold desktop sample and three serial edits per parcel, with the same comparison, invalid-input, burst and mobile screenshot checks. Its report contains raw samples and diagnostics. Full benchmark evidence requires the default invocation without `--smoke`.

## Timing and visual readiness

Cold timing starts at the document's navigation start. Each desktop run uses a fresh browser context, so browser storage and page and worker state start fresh. Chrome process startup and OS filesystem caches are outside this definition of cold. The opening Site view checkpoint requires the current production result, the map's load flag, local context readiness, nonempty acknowledged parcel, road and building sources, and a subsequent map draw.

Each timed edit starts at the page's capture listener for the native ROW input or use radio click. Playwright locator and scrolling overhead before that event falls outside the timed interval. In a full run, each parcel gets the same ten ROW values and twenty use changes. The runner waits for each result and map checkpoint before starting the next edit. The default parcel starts from the production example. The concave parcel is drawn on the live map using eight canvas-relative clicks and its outer frontage is selected through the app. Each timed edit requires a fresh site source with the far ROW boundary from its feasibility request. A Concept checkpoint also requires a nonempty extrusion source posted after the selected concept's worker result, with exactly its building IDs. The concave Envelope QA checks the source's polygon count against the current worker envelope.

- `toRequest` ends at the page-side feasibility worker post. `requestToResponse` ends at receipt of the matching revision on the main thread. This elapsed time includes worker startup when applicable, message transfer, compute and scheduling.
- `toResultDom` ends when a mutation observer first sees the matching committed result status and concept options for the current revision. The runner checks the selected heights and counted GFA against the corresponding worker data.
- `toMapDraw` ends at the first sampled WebGL draw on the map canvas in the expected view after the relevant GeoJSON source-load acknowledgements. `mapSources` records the observed post and acknowledgement times, feature counts and applicable feature identities. The map can draw the Site view while the worker is computing, so `toMapDraw` can precede `toResultDom`.
- `toVisualCheckpoint` takes the latest of the second animation-frame callback after the draw, the second after the result DOM commit, and, for cold loads, the second after map and context readiness. This source-load/draw proxy measures main-thread observations. Exact rendered features, completed tiles, compositor and GPU presentation are outside its scope. The probe adds page-side overhead. For each screenshot, the runner checks canvas visibility and PNG dimensions after a brief period without a map draw. Pixel content requires visual review.
- `normalize`, `envelope`, `generate` and `check` come from the production feasibility worker. `workerStageSum` adds those four values. The browser diagnostics include available main-thread long-task entries and per-context counts, total duration and maximum duration. The final cold desktop context includes the interactive checks.

The production app keeps its MapLibre object inside the workspace component. The probe uses browser Worker events to match the pinned MapLibre 6.21 `LD` post and `<response>` by Worker and message ID. For inline GeoJSON the request carries the `FeatureCollection` and a successful response can be an empty object. Posting the next generation invalidates the previous acknowledgement immediately. MapLibre's `LT` and `RT` requests carry tile IDs with no source-generation token. Their replies may carry serialized nonempty buckets with `layerIds`, or return no tile data. The former probe inferred the generation from message order and waited for a matching bucket. The prior cold diagnostic reported loaded site, building and road sources with 5, 3,681 and 2,123 features, respectively, and a draw at 1,874 ms followed by a frame checkpoint at 2,006.5 ms. The bucket timestamp stayed unset, and the trace leaves the individual tile replies unverified. The source readiness check may need an update if MapLibre changes its source-load messages.

The browser launches headless with ANGLE SwiftShader software rendering requested. The report records the WebGL renderer string when the browser exposes it. The measurements represent this headless configuration, and mobile uses a narrow desktop Chromium viewport at device scale factor 1. Physical GPU performance and phone performance require separate measurements.

Percentiles are nearest rank in milliseconds using `ceil(q × n)` on sorted observations. With five cold samples, p95 is the slowest sample. The report compares cold visual-readiness p95 with **3,000 ms**, and separately compares the worker's envelope and generation stage p95 with **100 ms** and **500 ms**, respectively. The generation target applies to the generation stage alone. These targets do not change the exit status. A partial group has no target verdict. [CPU-only feasibility benchmark](feasibility.md)

## QA coverage

The run checks the parsed building and transport counts against the shipped manifest. For scenarios with two checked alternatives it checks both comparison rows for exact top heights and counted floor areas from the worker, verifies conditional assessments, and opens each alternative with its named 3D button. It checks matching worker revision and input hash, the selected option and metrics, extrusion source readiness, responsive map dimensions and horizontal overflow. It verifies that the illustrative results remain conditional and that the zone check and evidence stay unknown. A notch-edge frontage must withhold the envelope, and substituting the outer edge must restore it. Zero ROW must remove the previous result and keep computation idle until the width is corrected.

The serial edits are followed by a separate concave burst of three ROW edits. The report records how many revisions the real worker was sent, since rapid edits may settle separately on a fast run. The observer compares each committed result during these edits against the controls and delivered revision. Transient stale pixels and forced worker races are outside this check's scope. The run records console warnings and errors, page exceptions, browser request failures, HTTP errors and WebGL context losses. Errors from the browser's optional local favicon lookup are recorded without affecting QA.

## Runner preflight and browser suite

- `node --check scripts/benchmarks/browser.mjs` passed.
- `node scripts/benchmarks/browser.mjs --help` printed the invocation with `--smoke` and exited successfully.
- `node scripts/benchmarks/browser.mjs --output-dir /private/tmp --smoke` exited with status 1 and identified the missing `dist/index.html` before preview or Chrome startup.
- `npm run test:e2e -- --list` discovered nine Playwright tests. Independent verification at application baseline `5e7437b` reported 249 automated tests and all nine browser specs passing in headless Chrome on a physical Mac. [Playwright suite](../../tests/e2e/workspace.pw.ts)

## Production browser benchmark results

Measured on 8 December 2026 at application/benchmark commit `e9fde71356a0301529f426f0efbb45cd7a518f55`, Apple M4, Node 26.13.0, Chromium 158.0.8127.108, headless SwiftShader. The full command above completed with exit status 0 and all 65 timed observations; the smoke invocation also passed.

Times in milliseconds (p50 / p95):

| Scenario | To result DOM | Source-load/draw checkpoint | Envelope compute | Design generation |
| --- | ---: | ---: | ---: | ---: |
| Cold load (5) | 327.5 / 1804.0 | 577.2 / 2125.5 | 4.5 / 6.7 | 2.1 / 2.4 |
| Default parcel edits (30) | 16.4 / 18.7 | 142.0 / 164.1 | 0.3 / 0.8 | 0.7 / 1.4 |
| Concave parcel edits (30) | 16.8 / 18.4 | 64.9 / 81.1 | 0.7 / 1.8 | 0.5 / 1.0 |

All stated timing targets were met, including cold visual-readiness proxy p95 of 2,125.5 ms against 3,000 ms. These are local headless observations, not network-load or physical-GPU measurements. The default parcel produced two checked conditional alternatives. The 943 m² interactive concave fixture returned no checked alternatives, which is a legitimate search outcome, not evidence of site infeasibility. Separate CPU fixtures in [feasibility.md](feasibility.md) exercise concave and complex geometry with two alternatives. The browser checks also passed revision/hash matching, burst input coalescing, invalid-width recovery, and inner-edge envelope withholding. No page exceptions, external requests, or WebGL context losses were recorded across the six browser contexts; desktop and mobile had no horizontal document overflow. The 1440×900 and 390×844 screenshots were captured. The application was also inspected separately on the same production code at both viewport sizes. These checks do not substitute for anonymous acceptance on a public host.
