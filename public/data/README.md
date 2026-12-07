# Bangkok context extract

The local map uses Overture Maps release `2026-11-18.0` around bbox `[100.526, 13.721, 100.544, 13.737]` in WGS 84 longitude and latitude order. The two bundled exports are `building.geojson` and `segment.geojson`. The segment export includes features tagged as roads, including footways, paths, cycleways, and steps. See [attribution and release gate](ATTRIBUTION.md).

## Offline verification

Run from the repository root with the project dependencies present. Both commands use local files.

```sh
npm run typecheck
npm test
```

To run only the data checks, use `npm test -- tests/data`. The checks compare file bytes, SHA-256, feature counts, geometry types, globally unique feature IDs, finite coordinates, polygon ring closure, source records, and height categories against the frozen release metadata. They compute geometry intersection with the bbox, including boundary contact and polygon holes. The GeoJSON retains the legacy GDAL `crs` member identifying CRS84. These checks establish structural and snapshot integrity. Full polygon topology, survey accuracy, coverage, and legal evidence were outside this validation.

| Layer | Features | Intersect bbox | Extend outside bbox | Entirely disjoint |
| --- | ---: | ---: | ---: | ---: |
| Buildings | 3,685 | 3,678 | 152 | 7 |
| Road segments | 2,123 | 2,120 | 200 | 3 |

The `verification` block in the [manifest](manifest.json) records the observed coordinate bounds and exact disjoint feature IDs. A feature is counted as extending outside the bbox if at least one vertex lies outside, so that column includes the disjoint features. The extraction filters on upstream row bounding boxes and retains whole geometry. The exported geometry bounds for all ten disjoint features miss the selection by a small margin. The cause of the mismatch with upstream selection remains unverified.

Of the building footprints, 70 carry a positive upstream height in metres, 1,181 have only a positive floor count, and 2,434 have neither. The map labels the last two display heights as estimates. It uses floor count × 3.2 m where available, and otherwise displays a neutral 8 m estimate. Upstream heights are reported values with unverified accuracy. Footprints and transportation lines provide map context only. Determinations of cadastral boundaries, legal road alignment, right-of-way width, zone membership, and compliance require independent authoritative evidence.

## Reproduce the source extract

The offline checks above are the reproducibility check for the committed bytes. The extraction script is an optional maintainer workflow that requires network access to pinned public data endpoints. From the repository root, with Python 3.10 or later, an installed DuckDB Python package, and locally pre-provisioned matching `httpfs` and `spatial` extensions for your DuckDB version and platform, run the following when network access is authorized.

```sh
python3 scripts/geodata/extract.py "/path/to/new-staging-directory" "/path/to/duckdb-extension-root"
```

Use a new staging directory whose parent exists. The extension root is DuckDB's extension directory containing its version and platform subdirectories. The script uses the frozen manifest regardless of the current working directory. Extension autoload and autoinstall are disabled. The extraction does not require a DuckDB account or AWS credentials.

The script caps the catalog at 1 MiB and the index at 32 MiB, prunes the index by collection and bbox, and verifies one pinned public HTTPS Parquet partition per layer before each query. The query projects the existing fields and applies the row bbox filter plus the `road` subtype filter for segments. DuckDB uses HTTP range reads where supported, with a 20-second HTTP timeout, one retry, two threads, a 768 MiB engine memory limit, and a 1 GiB temporary spill limit. The worker has a 180-second wall-clock deadline by default (`--timeout` overrides it). The script does not impose a hard byte cap on Parquet transfers.

The script writes the index, GeoJSON files, and a generated manifest in staging. It compares hashes, bytes, counts, types, partitions, and height categories against the frozen manifest and exits with an error on any mismatch. Timings are informational. Partial outputs may remain after failure or timeout. The original extractor's DuckDB and GDAL versions and row-order guarantees are unrecorded. Export formatting or row order can affect byte-for-byte reproduction, even when the feature selection is equivalent. This workflow was packaged offline without replaying the upstream extraction.
