# Bangkok Site Feasibility

A static browser app for screening concept massing on one parcel under the Bangkok **C-5-6** zoning model. Draw or edit a parcel, select one straight frontage, enter an assumed public right-of-way (ROW) width, and compare a condo or office scenario. The redevelopment model assumes removal of existing buildings. The default is a synthetic 64 × 76 m parcel near the reported location of 313 Silom Road, with an assumed 34 m ROW. The map displays real Bangkok building footprints and road segments from the bundled Overture Maps extract. [Context data](public/data/README.md) · [Attribution and distribution gate](public/data/ATTRIBUTION.md)

## Screening scope

The encoded C-5 plan FAR is nominally **10:1**. The restricted low-rise search separately caps the envelope at **22 m** and the counted floor area budget at **9,995 m²**. Setbacks, road height planes, open-space budgets and supplied height evidence can lower those limits. Generation searches one broad block up to **3 storeys** and one stepped block up to **5 storeys**. The resulting area bound describes this screening model. The UI distinguishes the restricted low-rise screening envelope and capped search area budget from the conditional nominal FAR ceiling; neither is a legal approval. [Search and checker ADR](docs/adr/0004-low-rise-screening-and-checker.md)

C-5-6 membership, the surveyed parcel boundary and deed area, legal ROW alignment and width, road level, and public route continuity remain unverified for the default location. The context data is for orientation. Transport reservation overlap, the Naradhiwas corridor, CAAT height limits, transit proximity, prior subdivision and EIA screening require site-specific evidence or separate review. This is concept-stage screening only. [Rule provenance](docs/adr/0002-rule-matrix-and-provenance.md) · [Source registry](src/rules/sources.ts)

Per-rule statuses are **Check passes** for a modeled requirement met across the applicable interval, **Fails check** for a definite violation, **Conditional** for evidence or applicability that can change the result, **Unknown** for an unresolved measurement or rule, and **Not applicable** when the rule is established as inapplicable. The overall assessment is at best **Concept-stage conditional**. The worker omits concepts with definite failures and reports the exclusions as warnings. **No checked concept found for this scenario** means the restricted search returned no displayable concept.

## Run locally

Use Node.js 22.12+ on the 22.x line, 24.x, or 26+ as supported by the locked tooling. Run from the repository root.

```sh
npm ci
npm run dev                    # http://127.0.0.1:5173 by default
npm run check                  # typecheck, unit and integration tests, production build
npx playwright install chromium
npm run test:e2e               # browser suite starts its own local Vite server on port 4179
node scripts/benchmarks/feasibility.mjs
```

The browser suite also accepts an installed Chromium or Chrome executable through `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. Build output is in `dist/`. [Compute benchmark and opt-in gate](docs/performance/feasibility.md) · [Production browser benchmark](docs/performance/browser.md)

[Release readiness and static deployment](docs/release/readiness.md)

## Architecture and repository

React and MapLibre/Terra Draw collect WGS 84 input → the module Web Worker validates and normalizes it to a fixed local metre grid → the producer clips the envelope and generates candidate massing → a separate geometry checker remeasures the proposals against shared rule parameters and interpretations → the UI displays the current revision's envelope, checked concepts and evidence. Local Overture layers feed the map context. Computation runs in the browser without a backend or runtime LLM.

| Path | Contents |
| --- | --- |
| `src/main.tsx`, `src/ui/`, `src/map/` | Production entry point, scenario and results panels, interactive map and context layers |
| `src/contracts/`, `src/rules/` | Worker and domain types, validation, rule matrix, scalar checks and evidence sources |
| `src/geometry/`, `src/designs/` | Projection, parcel normalization, envelope clipping and candidate search |
| `src/checker/`, `src/worker/` | Independent geometric measurements and worker orchestration |
| `public/data/`, `scripts/geodata/` | Local Overture exports, manifest, attribution and extraction script |
| `scripts/benchmarks/`, `docs/performance/` | Compute and browser benchmarks, methods and results |
| `tests/` | Checker, data, designs, geometry, integration, rules, UI and worker tests, plus Playwright in `tests/e2e/` |
| `docs/adr/` | Decisions on the contract, regulatory sources and screening assumptions |
