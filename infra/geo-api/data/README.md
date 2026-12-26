# Open Datasets for `geo-api` (Auto-Downloaded into Docker Volume `geo-data`)

Raw datasets are **never** stored inside the repo folder. On first boot, `geo-api` **automatically downloads** into the named Docker volume **`geo-data`** with **zero `.env` configuration and zero API keys**:

- **`states.geojson`** — Nigeria State boundaries (`geoBoundaries` ADM1, CC BY 4.0)
- **`lgas.geojson`** — Nigeria LGA boundaries (`geoBoundaries` ADM2, CC BY 4.0)

Already-downloaded files are skipped on subsequent restarts. If offline on first boot, `geo-api` still starts cleanly with Plus Codes and Photon fallbacks.

## Optional Extras (GRID3 Wards / Overture Places)

To also enable **Ward-level** tags or **Overture Maps** search, copy those files into the `geo-data` volume anytime and restart `geo-api`:

```sh
docker compose cp path/to/wards.geojson geo-api:/data/wards.geojson
docker compose cp path/to/overture_places.geojson geo-api:/data/overture_places.geojson
docker compose restart geo-api
```

## Verify

```sh
docker compose logs geo-api
curl http://localhost:8080/geo/health
```
