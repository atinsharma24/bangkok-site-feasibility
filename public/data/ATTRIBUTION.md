# Bangkok context data attribution

© Overture Maps Foundation, © OpenStreetMap contributors

The bundled building footprints and transportation road segments come from Overture Maps release `2026-11-18.0`. The project manifest and every embedded source record identify the data license as Open Data Commons Open Database License 1.0 (`ODbL-1.0`). [Overture Maps](https://overturemaps.org/) · [OpenStreetMap copyright and license](https://www.openstreetmap.org/copyright) · [ODbL 1.0 text](https://opendatacommons.org/licenses/odbl/1-0/)

The building export carries 2,849 OpenStreetMap, 702 Google Open Buildings, and 134 Microsoft ML Buildings source records. The road segment export carries 2,680 OpenStreetMap and 12 TomTom source records across 2,123 segments. Some segments have multiple source records. The Microsoft and TomTom records have no upstream record ID. These counts describe the attribution metadata shipped by Overture.

The release catalog provides the partition index. The manifest records the selected Parquet URL for each layer. The local files are selective GeoJSON exports with a limited set of fields. They preserve the extracted geometry and embedded source records. [Release STAC catalog](https://stac.overturemaps.org/2026-11-18.0/catalog.json) · [Release partition index](https://stac.overturemaps.org/2026-11-18.0/collections.parquet) · [Local manifest](manifest.json)

## License and source access

The two filtered GeoJSON databases are made available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Download the complete local extracts in machine-readable form, without a fee: [building.geojson](building.geojson) and [segment.geojson](segment.geojson). The manifest identifies the pinned upstream partitions and file hashes; the repository includes the extraction method. These data terms concern the databases, not the application software.

Overture's [attribution and licensing guidance](https://docs.overturemaps.org/attribution/) identifies the building and transportation themes as ODbL. Additional source credits for the records present here: Microsoft Global ML Building Footprints (ODbL), Google Open Buildings ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), and data from TomTom. The selection and field reduction were performed for this screening demo; source record metadata is retained. These credits do not imply that the source providers endorse the application.

On 8 December 2026, the following release-specific collection records were retrieved from the authoritative catalog and both declared `ODbL-1.0`. Neither supplied a separate provider or license-link field; the public attribution guidance and license text are linked above.

| Collection ID | Source | License | SHA-256 of retrieved JSON |
| --- | --- | --- | --- |
| building | [STAC collection](https://stac.overturemaps.org/2026-11-18.0/buildings/building/collection.json) | ODbL-1.0 | `bbaf35f2508c4775d5fb09a42b00998b3e54c1da2bec32b57528f13bf734d732` |
| segment | [STAC collection](https://stac.overturemaps.org/2026-11-18.0/transportation/segment/collection.json) | ODbL-1.0 | `f6b2e54ce65e586f286dce1599d685c4fe2f2e71f5b59c4a0020bdc6e96f0546` |

For public distribution, retain this notice and the map's visible source and license links; serve both complete local extracts anonymously under the same data terms. Review the actual hosted attribution, download accessibility and hashes before release. This is a conservative distribution approach under ODbL §§4.2–4.6, not a legal opinion or independent verification of every upstream content right.
