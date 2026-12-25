# Credits

The [MIT licence](LICENSE) covers the code written for this project: the web app, the
Docker Compose and nginx setup, and the scripts. It does not relicense the projects below.

## Map data

© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the
[Open Database Licence](https://opendatacommons.org/licenses/odbl/1-0/), from
[Geofabrik](https://download.geofabrik.de/africa/nigeria.html) extracts.

Vector tiles follow the [OpenMapTiles](https://openmaptiles.org/) schema. **Every map shown
must display "© OpenMapTiles © OpenStreetMap contributors".**

## Software

| Project | Used for | Licence |
|---|---|---|
| [getmapstack](https://github.com/roma8ok/getmapstack) | The Nigeria map server image | MIT |
| [Valhalla](https://github.com/valhalla/valhalla) | Directions, travel times, reachable areas | MIT |
| [Photon](https://github.com/komoot/photon) | Search and reverse geocoding | Apache-2.0 |
| [Martin](https://github.com/maplibre/martin) | Vector tiles and style | Apache-2.0 |
| [Planetiler](https://github.com/onthegomap/planetiler) | Builds the tiles inside the image | Apache-2.0 |
| [VROOM](https://github.com/VROOM-Project/vroom) | Orders stops and plans vehicles | BSD-2-Clause |
| [vroom-express](https://github.com/VROOM-Project/vroom-express) | HTTP API; `infra/vroom/config.yml` is adapted from it | BSD-2-Clause |
| [vroom-docker](https://github.com/VROOM-Project/vroom-docker) | VROOM container image | BSD-2-Clause |
| [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) | Map drawing, bundled in `web/vendor/` | BSD-3-Clause |
| [nginx](https://nginx.org/) | Front door | BSD-2-Clause |

The map style inside the image is [OpenFreeMap Bright](https://github.com/hyperknot/openfreemap-styles),
with [Maki](https://github.com/mapbox/maki) icons and [Noto](https://github.com/notofonts) fonts.
Their licence texts ship inside the image at `/usr/share/doc/getmapstack/THIRD_PARTY_LICENSES`.
