# Nigeria Map Stack

A self-hosted map of all Nigeria: web map, search, directions, reachable areas and
multi-stop route optimization. It runs in Docker, with no custom backend or database.

**There is no authentication.** Anyone who can reach it can use it.

> **Built on [getmapstack](https://github.com/roma8ok/getmapstack)** by
> [roma8ok](https://github.com/roma8ok), which packages [Valhalla](https://github.com/valhalla/valhalla),
> [Photon](https://github.com/komoot/photon) and [Martin](https://github.com/maplibre/martin) with a
> country's map data. Stop planning is by [VROOM](https://github.com/VROOM-Project/vroom), the map
> is drawn by [MapLibre](https://github.com/maplibre/maplibre-gl-js), and the data is ©
> [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Full list in
> [CREDITS.md](CREDITS.md).

## What this adds to getmapstack

If you only need routing, search and map tiles as APIs, use getmapstack on its own. This project
adds what you would otherwise build around it:

- A map app for everyday users, with multiple stops, navigation and 3D
- Delivery planning with VROOM: many vehicles, capacity, pickups and deliveries
- One address for the app and every API
- Routing limits raised so trips work across the whole country
- Checks you can run after setting up or updating

## Demo

![Stops added in Port Harcourt and put in the best order](docs/images/multistop-port-harcourt.gif)

*Multiple stops, Port Harcourt. The stops are entered in one order and visited in a better one.*

| Simulated navigation, Enugu | Phone layout, Enugu |
|---|---|
| ![Turn-by-turn navigation](docs/images/navigation-enugu.gif) | ![Directions on a phone](docs/images/phone-enugu.jpg) |

| Search, Kano | Places by category, Abuja |
|---|---|
| ![Search suggestions](docs/images/search-kano.jpg) | ![Fuel stations](docs/images/places-abuja.jpg) |

| Directions with alternatives, Abuja | Reachable in 10, 20 and 30 minutes, Ibadan |
|---|---|
| ![Directions](docs/images/directions-abuja.jpg) | ![Reachable area](docs/images/reachable-ibadan.jpg) |

| Place card with Plus Code & GRID3 ward, Yaba | Satellite view (`Sat`) |
|---|---|
| ![Place card with Plus Code and GRID3 ward](docs/images/place-card-yaba-grid3.png) | ![Satellite imagery toggle](docs/images/satellite-view.png) |

| 3D terrain (`Terr`), Shere Hills, Jos Plateau | Motorcycle directions |
|---|---|
| ![3D terrain in Jos Plateau](docs/images/terrain-jos-plateau.png) | ![Motorcycle directions](docs/images/directions-bike-clean.png) |

![The map tilting into 3D in Abuja](docs/images/3d-tilt.gif)

*3D buildings, Abuja. Detail depends on what OpenStreetMap holds for an area.*

![Three riders sharing twelve deliveries](docs/images/fleet-lagos.jpg)

*Fleet planning, Lagos: the `/optimize` API splitting 12 deliveries between 3 riders. The web app
plans one vehicle; these routes were drawn on the map to show the API's answer.*

Navigation and "your location" in these images use simulated positions, not a real drive.

## Features

- Search with suggestions, and places by category
- Tap the map for an address, or to set the start and destination
- Car, motorcycle, bicycle and walking directions, with alternative routes
- Multiple stops in the best order, and multi-vehicle planning through the API
- Live turn-by-turn navigation with voice and rerouting (not yet tried on a real road)
- Reachable areas, 3D buildings, **3D terrain (`Terr`)**, **satellite view (`Sat`)**, desktop and phone layouts
- **Offline Plus Codes** copy pill on every place card (zero API keys)
- **GRID3 Operational Wards v4.0** (`Ward · LGA · State`) lookup on every place card & API call
- **Zero-config `/geo` sidecar** (DuckDB): auto-downloads Nigeria States, LGAs, GRID3 Wards (9,335), and Overture Maps Places (176,488) into the `geo-data` Docker volume on first boot

## Architecture

```mermaid
flowchart TB
  browser["Web app in the browser<br/>MapLibre GL JS"]
  backend["Your own backend<br/>(optional, not included)"]

  subgraph compose["Docker Compose"]
    web["web: nginx<br/>serves the app, routes the APIs"]
    subgraph maps["maps: getmapstack"]
      martin["Martin<br/>map tiles"]
      photon["Photon<br/>search"]
      valhalla["Valhalla<br/>routing"]
    end
    proxy["valhalla-proxy: nginx"]
    vroom["vroom<br/>stop order and fleet planning"]
  end

  osm[("OpenStreetMap data")]

  browser --> web
  backend --> web
  web -->|/martin| martin
  web -->|/photon| photon
  web -->|/valhalla| valhalla
  web -->|/optimize| vroom
  vroom -->|travel times| proxy
  proxy --> valhalla
  osm -.->|built into the image| maps
```

On AWS, the same Compose setup runs on one server behind CloudFront, a firewall and an internal
load balancer: see the [AWS diagram and guide](deploy/aws/README.md).

## How it works

Photon, Valhalla and Martin run inside one [getmapstack](https://github.com/roma8ok/getmapstack)
container built from OpenStreetMap data.

**A trip with several stops:**

1. The web app sends the start, destination and stops to VROOM.
2. VROOM asks Valhalla for the travel time between every pair of points.
3. VROOM picks a very good order, keeping the start and destination fixed.
4. The web app asks Valhalla for the route through the points in that order, and draws it.

**Arrival times** add up the time for each road segment and turn, using speeds from the road's
type and speed limit. There is no traffic data.

## What you need

- Docker with Compose (Docker Desktop on Windows or Mac, Docker Engine on Linux)
- About 5 GB of free disk; 10 GB or more is comfortable
- Memory: the map server used about 0.7 GB at rest and 1.75 GB after large test jobs
- An x86-64 or ARM64 machine (so far tested only on x86-64 Windows)

## Run it on your computer

```sh
cd infra
docker compose up -d
```

The first run downloads the images, which can take well over 10 minutes. Then open
<http://localhost:8080>. `docker compose ps` should show `maps` and `vroom` as `healthy`.

Stop it with `docker compose down`.

## Run it on a server

1. Copy the whole project folder to the server. It needs `infra/` and `web/`.
2. Create `infra/.env`:

   ```sh
   # The address callers will use, followed by /martin
   PUBLIC_URL=http://10.0.0.5:8080/martin
   # The network address to listen on. The default, 127.0.0.1, is this machine only.
   BIND=10.0.0.5
   ```

3. Run `docker compose up -d` inside `infra/`.

Replace `10.0.0.5` with the server's private address.

### Before you expose it

- Do not set `BIND=0.0.0.0` on a server with a public address. Docker's published ports
  **bypass `ufw`** on Linux, so a `ufw` rule will not protect them.
- To try a remote server safely, leave `BIND` unset and tunnel to it from your computer:
  `ssh -L 8080:localhost:8080 user@server`, then open <http://localhost:8080>.
- For real use, put your backend in front. It holds the API keys and rate limits, and is
  the only thing that should reach this platform. Large optimization jobs are expensive.
- If browsers reach it over the internet, serve it through HTTPS.

### Calling it from a backend on the same server

Join the Compose network `open-map_default` and use `http://web` as the base address.
Nothing needs to be published for that.

Open it at that address, not by double-clicking `web/index.html`.

**Current location** works only on `localhost` or over HTTPS, because browsers block it on
plain HTTP. A phone opening `http://<your-pc>:8080` can use the map but not its location.

## API

All paths are on one address, `http://localhost:8080` by default.

| Path | Method | Does | Reference |
|---|---|---|---|
| `/valhalla/route` | POST | Directions | [Valhalla](https://valhalla.github.io/valhalla/api/turn-by-turn/api-reference/) |
| `/valhalla/isochrone` | POST | Reachable area | [Valhalla](https://valhalla.github.io/valhalla/api/) |
| `/valhalla/sources_to_targets` | POST | Travel-time table | [Valhalla](https://valhalla.github.io/valhalla/api/) |
| `/photon/api?q=` | GET | Search | [Photon](https://github.com/komoot/photon/blob/master/docs/api-v1.md) |
| `/photon/reverse?lat=&lon=` | GET | Address at a point | [Photon](https://github.com/komoot/photon/blob/master/docs/api-v1.md) |
| `/optimize` | POST | Order stops across vehicles | [VROOM](https://github.com/VROOM-Project/vroom/blob/master/docs/API.md) |
| `/martin/style/bright` | GET | Map style | [Martin](https://maplibre.org/martin/) |
| `/geo/health` | GET | Loaded dataset counts (wards, LGAs, states, Overture places) | |
| `/geo/reverse?lat=&lon=` | GET | Plus Code + GRID3 `State / LGA / Ward` + nearest OSM place | |
| `/geo/search?q=&limit=` | GET | Merged Photon (OSM) + Overture Maps Places search | |
| `/geo/enrich-batch` | POST | Bulk tag up to 500 points with Plus Code + `State / LGA / Ward` | |
| `/healthz` | GET | Map server health (not VROOM) | |

**Coordinate order differs.** Valhalla takes named `lat` and `lon`. VROOM and Photon's
`bbox` put longitude first.

```sh
curl http://localhost:8080/valhalla/route \
  -d '{"locations":[{"lat":6.5158,"lon":3.3712},{"lat":6.6018,"lon":3.3515}],"costing":"motorcycle"}'

curl "http://localhost:8080/photon/api?q=Yaba&limit=3&lang=en"

curl http://localhost:8080/optimize -H 'Content-Type: application/json' \
  -d '{"vehicles":[{"id":1,"profile":"auto","start":[3.3712,6.5158]}],"jobs":[{"id":1,"location":[3.3515,6.6018]},{"id":2,"location":[3.4723,6.4474]}]}'
```

These are for Linux, Mac or Git Bash. In PowerShell, use `Invoke-RestMethod`.

## Deploy to AWS (optional)

[deploy/aws](deploy/aws/README.md) has Terraform for one server behind HTTPS, with rate limits,
logs and alarms.

## Check that it works

With Python 3 installed, from `infra/`:

```sh
python check_phase1.py http://localhost:8080   # routing, search, tiles
python check_phase3.py http://localhost:8080   # route optimization
```

One failure is expected in the first: the rural address lookup at Gembu finds nothing
within Photon's default radius. Adding `radius=5` finds the town, as the web map does.

## Update the map data

The images are pinned, so the data does not change by itself. The current data was built
on 2026-10-05.

1. `docker pull ghcr.io/roma8ok/getmapstack/nigeria`
2. `docker image inspect ghcr.io/roma8ok/getmapstack/nigeria:latest --format '{{index .RepoDigests 0}}'`
3. Put that value on the `maps` service's `image:` line in `infra/docker-compose.yml`.
4. In `infra/`, run `python valhalla/make_config.py`. This rebuilds the settings file from
   the new image with the raised trip limits.
5. `docker compose up -d`, then `docker compose restart web valhalla-proxy`.
6. Run both checks. To go back, restore the old `image:` line and repeat steps 4 and 5.

## Use another country (optional)

getmapstack publishes [images for many countries](https://github.com/roma8ok/getmapstack#countries),
one country each. **Only Nigeria has been tested here**, so treat these steps as a starting point.

1. In `infra/docker-compose.yml`, set the `maps` image, for example
   `ghcr.io/roma8ok/getmapstack/ghana`. Remove the old `@sha256:...` part.
2. In `infra/`, run `python valhalla/make_config.py` to make the settings file from that image.
3. Run `docker compose up -d`, then `docker compose restart web valhalla-proxy`.
4. Get the country's bounds from the `bounds` field of `http://localhost:8080/martin/basemap`
   (west, south, east, north).
5. In `web/app.js`, put them on the first line as `[[west, south], [east, north]]`, and change the
   "outside Nigeria" message. In `web/index.html`, change the title and the search box text.
6. Once it works, pin the image again (see "Update the map data").

The check scripts use Nigerian places, so change their coordinates too. For a country much bigger
than Nigeria, raise the limits in `infra/valhalla/make_config.py` and expect to need more memory
and disk.

## Settings

| Setting (`infra/.env`) | Default | Meaning |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:8080/martin` | Tile address written into the map style |
| `BIND` | `127.0.0.1` | Address the web port listens on |
| `VROOM_PORT` | `3001` | Local-only direct port to VROOM |

Port `4326` (map server) and the VROOM port are for local checks and never listen beyond
this machine.

## Limits

- No live traffic, so travel times are optimistic in busy cities.
- No public transport or elevation.
- Search depends on OpenStreetMap, which often lacks house numbers and small businesses.
- Motorcycle routing does not know local motorcycle bans.

## Licence and credits

[MIT](LICENSE) for this project's code. Map data is © OpenStreetMap contributors (ODbL), and
every map shown must display "© OpenMapTiles © OpenStreetMap contributors". The projects this
is built on keep their own licences: see [CREDITS.md](CREDITS.md).
