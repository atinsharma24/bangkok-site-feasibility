# Bangkok context data attribution

© Overture Maps Foundation, © OpenStreetMap contributors

The bundled building footprints and transportation road segments come from Overture Maps release `2026-11-18.0`. The project manifest and every embedded source record identify the data license as Open Data Commons Open Database License 1.0 (`ODbL-1.0`). [Overture Maps](https://overturemaps.org/) · [OpenStreetMap copyright and license](https://www.openstreetmap.org/copyright) · [ODbL 1.0 text](https://opendatacommons.org/licenses/odbl/1-0/)

The building export carries 2,849 OpenStreetMap, 702 Google Open Buildings, and 134 Microsoft ML Buildings source records. The road segment export carries 2,680 OpenStreetMap and 12 TomTom source records across 2,123 segments. Some segments have multiple source records. The Microsoft and TomTom records have no upstream record ID. These counts describe the attribution metadata shipped by Overture.

The release catalog provides the partition index. The manifest records the selected Parquet URL for each layer. The local files are selective GeoJSON exports with a limited set of fields. They preserve the extracted geometry and embedded source records. [Release STAC catalog](https://stac.overturemaps.org/2026-11-18.0/catalog.json) · [Release partition index](https://stac.overturemaps.org/2026-11-18.0/collections.parquet) · [Local manifest](manifest.json)

## Release gate

The downloaded STAC collection JSON for the building and segment layers is absent from this worktree. The catalog and partition links were checked against local release metadata. Their availability and the exact collection-level license and notices remain unverified offline.

Before external distribution, recover the release-specific STAC collection metadata for both layers and confirm the ODbL declaration, license links, required attribution text and placement, and any distribution, share-alike, or source-availability obligations that apply to the extract and interactive map. Confirm any additional notices for the named contributors. This file records the attribution and license evidence currently available. The final distribution requirements remain open.
