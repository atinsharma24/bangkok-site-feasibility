#!/usr/bin/env python3
"""Reproduce the frozen Bangkok Overture extract in a new staging directory."""

import argparse
import hashlib
import json
import math
import multiprocessing
from pathlib import Path
import time
from urllib.request import HTTPRedirectHandler, build_opener


BASELINE = Path(__file__).resolve().parents[2] / "public" / "data" / "manifest.json"
MIB = 1024 * 1024
LAYERS = (
    (
        "building",
        "id, height, num_floors, names.primary AS name, "
        "to_json(sources)::VARCHAR AS source_records, geometry",
        "",
    ),
    (
        "segment",
        "id, subtype, class, names.primary AS name, "
        "to_json(sources)::VARCHAR AS source_records, geometry",
        " AND subtype = 'road'",
    ),
)


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def download(url, limit, timeout):
    with build_opener(NoRedirects()).open(url, timeout=timeout) as response:
        content = response.read(limit + 1)
    if len(content) > limit:
        raise ValueError(f"{url} exceeds the {limit // MIB} MiB cap")
    return content


def sql_string(value):
    return "'" + value.replace("'", "''") + "'"


def positive_number(value):
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def layer_stats(output, seconds, partitions):
    raw = output.read_bytes()
    features = json.loads(raw)["features"]
    stats = {
        "feature_count": len(features),
        "bytes": len(raw),
        "sha256": hashlib.sha256(raw).hexdigest(),
        "seconds": round(seconds, 2),
        "partitions": partitions,
        "geometry_types": sorted({feature["geometry"]["type"] for feature in features}),
    }
    if output.stem == "building":
        heights = 0
        floors = 0
        for feature in features:
            properties = feature["properties"]
            if positive_number(properties.get("height")):
                heights += 1
            elif positive_number(properties.get("num_floors")):
                floors += 1
        stats.update(
            height_reported=heights,
            storey_only=floors,
            height_missing=len(features) - heights - floors,
        )
    return stats


def extract(stage, extension_dir):
    import duckdb

    baseline = json.loads(BASELINE.read_text(encoding="utf-8"))
    release = baseline["release"]
    catalog_url = f"https://stac.overturemaps.org/{release}/catalog.json"
    catalog = json.loads(download(catalog_url, MIB, timeout=15))
    index_url = next(link["href"] for link in catalog["links"] if link["rel"] == "index")
    if index_url != baseline["index"]:
        raise ValueError(f"Unexpected STAC index URL: {index_url}")
    index_path = stage / "index.parquet"
    index_path.write_bytes(download(index_url, 32 * MIB, timeout=30))

    summary = {field: baseline[field] for field in (
        "release", "bbox", "license", "source", "attribution", "index",
    )}
    summary["files"] = {}
    west, south, east, north = baseline["bbox"]
    where = (
        f"bbox.xmin <= {east} AND bbox.xmax >= {west} "
        f"AND bbox.ymin <= {north} AND bbox.ymax >= {south}"
    )
    with duckdb.connect() as connection:
        connection.execute("SET autoinstall_known_extensions = false")
        connection.execute("SET autoload_known_extensions = false")
        connection.execute("SET extension_directory = ?", [str(extension_dir)])
        connection.execute("LOAD httpfs")
        connection.execute("LOAD spatial")
        connection.execute("SET s3_region = 'us-west-2'")
        connection.execute("SET threads = 2")
        connection.execute("SET memory_limit = '768MB'")
        connection.execute("SET temp_directory = ?", [str(stage / "duckdb-temp")])
        connection.execute("SET max_temp_directory_size = '1GB'")
        connection.execute("SET http_retries = 1")
        connection.execute("SET http_timeout = 20")
        print(f"DuckDB {duckdb.__version__}; index: {index_url}", flush=True)

        for kind, columns, extra_filter in LAYERS:
            start = time.monotonic()
            rows = connection.execute(
                "SELECT DISTINCT assets.aws.href FROM read_parquet(?) "
                f"WHERE collection = ? AND {where}",
                [str(index_path), kind],
            ).fetchall()
            partitions = sorted(row[0] for row in rows)
            expected = baseline["files"][kind]
            if partitions != expected["partitions"] or len(partitions) != 1:
                raise ValueError(f"Unexpected partition selection for {kind}: {partitions}")
            print(f"{kind}: {partitions[0]}", flush=True)

            paths = "[" + ", ".join(map(sql_string, partitions)) + "]"
            output = stage / f"{kind}.geojson"
            connection.execute(
                f"COPY (SELECT {columns} FROM read_parquet({paths}, hive_partitioning=1) "
                f"WHERE {where}{extra_filter}) TO {sql_string(str(output))} "
                "WITH (FORMAT GDAL, DRIVER 'GeoJSON')"
            )
            summary["files"][kind] = layer_stats(output, time.monotonic() - start, partitions)

    (stage / "manifest.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    differences = []
    for kind, stats in summary["files"].items():
        expected = baseline["files"][kind]
        for field in stats:
            if field != "seconds" and stats[field] != expected[field]:
                differences.append(f"{kind}.{field}: expected {expected[field]!r}, got {stats[field]!r}")
    if differences:
        raise ValueError("Staged output differs from the frozen release:\n" + "\n".join(differences))
    print("Both staged GeoJSON files match the frozen release.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", type=Path, help="new output directory with an existing parent")
    parser.add_argument("extension_dir", type=Path, help="DuckDB's pre-provisioned extension root")
    parser.add_argument("--timeout", type=int, default=180, help="overall deadline in seconds (default: 180)")
    args = parser.parse_args()
    if args.timeout <= 0:
        parser.error("--timeout must be positive")
    extension_dir = args.extension_dir.expanduser().resolve()
    if not extension_dir.is_dir():
        parser.error("extension_dir must be an existing directory")
    stage = args.stage.expanduser().resolve()
    try:
        stage.mkdir()
    except OSError as error:
        parser.error(f"could not create new stage: {error}")

    worker = multiprocessing.get_context("spawn").Process(target=extract, args=(stage, extension_dir))
    worker.start()
    worker.join(args.timeout)
    if worker.is_alive():
        worker.kill()
        worker.join()
        parser.exit(124, f"Extraction exceeded {args.timeout}s; partial output remains in {stage}\n")
    return worker.exitcode or 0


if __name__ == "__main__":
    raise SystemExit(main())
