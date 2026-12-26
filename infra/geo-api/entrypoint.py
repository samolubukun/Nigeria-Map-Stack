"""Idempotent startup downloader & DuckDB builder for geo-api (/data volume).

Runs automatically before server.py with zero .env and zero API keys:
  1. Downloads Nigeria States (ADM1) & LGAs (ADM2) from geoBoundaries (CC BY 4.0).
  2. Attempts to fetch GRID3 Nigeria Operational Wards v4.0 (.gpkg) from HDX and
     converts it to wards.geojson using DuckDB's spatial extension.
  3. Queries Overture Maps Places directly from public S3 GeoParquet via DuckDB,
     clips strictly to Nigeria (2.6–14.7°E, 4.2–13.9°N), and writes a compact
     /data/overture_places.parquet file.

Already-existing files are skipped on restart. Any download failure is logged
and never crashes the stack.
"""

from __future__ import annotations

import os
import sys
import urllib.request
from pathlib import Path

DATA_DIR = Path(os.environ.get("DATA_DIR", "/data"))

BOUNDARY_DEFAULTS = [
    (
        "states.geojson",
        "https://github.com/wmgeolab/geoBoundaries/raw/9469f09/releaseData/gbOpen/NGA/ADM1/geoBoundaries-NGA-ADM1_simplified.geojson",
    ),
    (
        "lgas.geojson",
        "https://github.com/wmgeolab/geoBoundaries/raw/9469f09/releaseData/gbOpen/NGA/ADM2/geoBoundaries-NGA-ADM2_simplified.geojson",
    ),
]

GRID3_WARDS_GPKG_URL = (
    "https://data.humdata.org/dataset/64941164-7046-4368-89e1-625f594fa9d0/"
    "resource/dda4a442-2939-4095-a758-b6af4a5318b5/download/grid3_nga_operational_wards_v4_0.gpkg"
)

OVERTURE_RELEASE = "2026-12-16.0"
OVERTURE_S3_PATH = f"s3://overturemaps-us-west-2/release/{OVERTURE_RELEASE}/theme=places/type=place/*"


def download(url: str, dest: Path) -> bool:
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "nigeria-map-stack/1.0"})
    try:
        print(f"[geo-init] Downloading {dest.name}...", flush=True)
        with urllib.request.urlopen(req, timeout=180) as resp, tmp.open("wb") as out:
            ctype = (resp.headers.get("Content-Type") or "").lower()
            if "text/html" in ctype:
                raise ValueError(f"Expected data file, got HTML ({resp.status})")
            while True:
                chunk = resp.read(1024 * 1024)
                if not chunk:
                    break
                out.write(chunk)
        if tmp.stat().st_size == 0:
            raise ValueError("Downloaded empty file")
        tmp.replace(dest)
        size_mb = dest.stat().st_size / (1024 * 1024)
        print(f"[geo-init] Saved {dest.name} ({size_mb:.2f} MB)", flush=True)
        return True
    except Exception as exc:
        if tmp.exists():
            tmp.unlink()
        print(f"[geo-init] Could not download {dest.name}: {exc}", flush=True)
        return False


def convert_grid3_gpkg(gpkg_path: Path, geojson_path: Path) -> None:
    try:
        import duckdb

        print(f"[geo-init] Converting {gpkg_path.name} -> {geojson_path.name} via DuckDB...", flush=True)
        con = duckdb.connect()
        con.execute("LOAD spatial;")
        con.execute("SET geometry_always_xy = true;")
        tmp = geojson_path.with_suffix(".geojson.part")
        con.execute(
            f"COPY (SELECT * FROM ST_Read('{gpkg_path.as_posix()}')) "
            f"TO '{tmp.as_posix()}' WITH (FORMAT GDAL, DRIVER 'GeoJSON');"
        )
        tmp.replace(geojson_path)
        size_mb = geojson_path.stat().st_size / (1024 * 1024)
        print(f"[geo-init] Converted {geojson_path.name} ({size_mb:.2f} MB)", flush=True)
    except Exception as exc:
        print(f"[geo-init] GRID3 GeoPackage conversion skipped: {exc}", flush=True)


def fetch_overture_places(dest: Path) -> None:
    tmp = dest.with_suffix(".parquet.part")
    try:
        import duckdb

        print(
            f"[geo-init] Clipping Overture Maps Places ({OVERTURE_RELEASE}) for Nigeria via DuckDB...",
            flush=True,
        )
        con = duckdb.connect()
        con.execute("LOAD spatial;")
        con.execute("LOAD httpfs;")
        con.execute("SET s3_region = 'us-west-2';")
        con.execute(
            f"""
            COPY (
                SELECT
                    id,
                    names.primary AS name,
                    lower(names.primary) AS name_lc,
                    taxonomy.primary AS category,
                    ST_Y(ST_Centroid(geometry)) AS lat,
                    ST_X(ST_Centroid(geometry)) AS lon
                FROM read_parquet('{OVERTURE_S3_PATH}', filename=true, hive_partitioning=1)
                WHERE bbox.xmin BETWEEN 2.6 AND 14.7
                  AND bbox.ymin BETWEEN 4.2 AND 13.9
                  AND names.primary IS NOT NULL
            ) TO '{tmp.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD);
            """
        )
        tmp.replace(dest)
        size_mb = dest.stat().st_size / (1024 * 1024)
        print(f"[geo-init] Saved {dest.name} ({size_mb:.2f} MB)", flush=True)
    except Exception as exc:
        if tmp.exists():
            tmp.unlink()
        print(f"[geo-init] Could not fetch Overture Maps Places: {exc}", flush=True)


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    # 1. geoBoundaries Nigeria States & LGAs
    for filename, url in BOUNDARY_DEFAULTS:
        dest = DATA_DIR / filename
        if dest.exists() and dest.stat().st_size > 0:
            print(f"[geo-init] Already present: {filename} (skipping)", flush=True)
        else:
            download(url, dest)

    # 2. GRID3 Operational Wards v4.0 (queried directly as .gpkg via DuckDB spatial)
    wards_gpkg = DATA_DIR / "grid3_wards.gpkg"
    if wards_gpkg.exists() and wards_gpkg.stat().st_size > 0:
        print("[geo-init] Already present: grid3_wards.gpkg (skipping)", flush=True)
    else:
        download(GRID3_WARDS_GPKG_URL, wards_gpkg)

    # 3. Overture Maps Places clipped to Nigeria via DuckDB
    overture_parquet = DATA_DIR / "overture_places.parquet"
    if overture_parquet.exists() and overture_parquet.stat().st_size > 0:
        print("[geo-init] Already present: overture_places.parquet (skipping)", flush=True)
    else:
        fetch_overture_places(overture_parquet)

    os.execv(sys.executable, [sys.executable, "/app/server.py"])


if __name__ == "__main__":
    main()
