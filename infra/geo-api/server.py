"""Lightweight, zero-API-key geospatial sidecar for Nigeria Map Stack.

Uses Python stdlib + DuckDB (for fast low-memory Overture Maps Parquet search).
All open datasets live in the Docker volume mounted at DATA_DIR (default: /data):
  - states.geojson          (geoBoundaries Nigeria ADM1 — auto-downloaded)
  - lgas.geojson            (geoBoundaries Nigeria ADM2 — auto-downloaded)
  - wards.geojson           (GRID3 Nigeria operational wards, converted via DuckDB)
  - overture_places.parquet (Overture Maps places clipped to Nigeria via DuckDB)
"""

from __future__ import annotations

import json
import math
import os
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DATA_DIR = Path(os.environ.get("DATA_DIR", "/data"))
PHOTON_URL = os.environ.get("PHOTON_URL", "http://maps:4326/photon").rstrip("/")
PORT = int(os.environ.get("PORT", "8000"))

OLC_ALPHABET = "23456789CFGHJMPQRVWX"


def encode_plus_code(lat: float, lon: float, length: int = 10) -> str:
    lat = min(90.0, max(-90.0, lat))
    while lon < -180.0:
        lon += 360.0
    while lon >= 180.0:
        lon -= 360.0
    if lat == 90.0:
        lat -= 1.0 / 8000.0
    lat_int = int((lat + 90.0) * 8000.0)
    lon_int = int((lon + 180.0) * 8000.0)
    digits = [0] * 10
    for i in range(4, -1, -1):
        digits[i * 2] = lat_int % 20
        digits[i * 2 + 1] = lon_int % 20
        lat_int //= 20
        lon_int //= 20
    out = []
    for i in range(min(max(2, length), 10)):
        out.append(OLC_ALPHABET[digits[i]])
        if i == 7:
            out.append("+")
    return "".join(out)


def _ring_bbox(ring: list[list[float]]) -> tuple[float, float, float, float]:
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    return min(xs), min(ys), max(xs), max(ys)


def _point_in_ring(lon: float, lat: float, ring: list[list[float]]) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        intersects = ((yi > lat) != (yj > lat)) and (
            lon < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi
        )
        if intersects:
            inside = not inside
        j = i
    return inside


def _pick_name(props: dict, keys: tuple[str, ...]) -> str | None:
    for key in keys:
        val = props.get(key)
        if val:
            return str(val)
    return None


def _load_polygons(filename: str, name_keys: tuple[str, ...]) -> list[dict]:
    path = DATA_DIR / filename
    if not path.is_file():
        return []
    with path.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    items: list[dict] = []
    for feat in data.get("features", []):
        geom = feat.get("geometry") or {}
        gtype = geom.get("type")
        coords = geom.get("coordinates") or []
        polygons = [coords] if gtype == "Polygon" else coords if gtype == "MultiPolygon" else []
        if not polygons:
            continue
        props = feat.get("properties") or {}
        name = _pick_name(props, name_keys)
        if not name:
            continue
        rings = [poly[0] for poly in polygons if poly and poly[0]]
        if not rings:
            continue
        bboxes = [_ring_bbox(r) for r in rings]
        overall = (
            min(b[0] for b in bboxes),
            min(b[1] for b in bboxes),
            max(b[2] for b in bboxes),
            max(b[3] for b in bboxes),
        )
        items.append({"name": name, "props": props, "rings": rings, "bboxes": bboxes, "bbox": overall})
    return items


def _load_places(filename: str) -> list[dict]:
    path = DATA_DIR / filename
    if not path.is_file():
        return []
    with path.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    places: list[dict] = []
    for feat in data.get("features", []):
        geom = feat.get("geometry") or {}
        if geom.get("type") != "Point":
            continue
        coords = geom.get("coordinates") or []
        if len(coords) < 2:
            continue
        props = feat.get("properties") or {}
        raw_names = props.get("names")
        if isinstance(raw_names, dict):
            name = raw_names.get("primary")
        else:
            name = props.get("name") or props.get("title")
        if not name:
            continue
        places.append({
            "name": str(name),
            "name_lc": str(name).lower(),
            "lon": float(coords[0]),
            "lat": float(coords[1]),
            "category": _pick_name(props, ("category", "categories", "basic_category", "class")),
            "source": "overture",
        })
    return places


def _find_polygon(items: list[dict], lon: float, lat: float) -> dict | None:
    for item in items:
        minx, miny, maxx, maxy = item["bbox"]
        if not (minx <= lon <= maxx and miny <= lat <= maxy):
            continue
        for ring, bbox in zip(item["rings"], item["bboxes"]):
            if bbox[0] <= lon <= bbox[2] and bbox[1] <= lat <= bbox[3]:
                if _point_in_ring(lon, lat, ring):
                    return item
    return None


def _photon_get(path: str, params: dict) -> dict | None:
    qs = urllib.parse.urlencode(params)
    url = f"{PHOTON_URL}{path}?{qs}"
    try:
        with urllib.request.urlopen(url, timeout=4) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


class GeoStore:
    def __init__(self) -> None:
        self.lgas = _load_polygons("lgas.geojson", ("shapeName", "lga", "lganame", "lga_name", "LGA_NAME", "ADM2_EN", "name", "NAME"))
        self.states = _load_polygons("states.geojson", ("shapeName", "state", "statename", "state_name", "STATE_NAME", "ADM1_EN", "name", "NAME"))
        self.wards_gpkg = DATA_DIR / "grid3_wards.gpkg"
        self.wards_count = 0
        self.wards = []
        self.overture_parquet = DATA_DIR / "overture_places.parquet"
        self.overture_count = 0
        self.duck = None
        if (self.overture_parquet.is_file() and self.overture_parquet.stat().st_size > 0) or (
            self.wards_gpkg.is_file() and self.wards_gpkg.stat().st_size > 0
        ):
            try:
                import duckdb

                self.duck = duckdb.connect(":memory:")
                if self.overture_parquet.is_file() and self.overture_parquet.stat().st_size > 0:
                    self.overture_count = int(
                        self.duck.execute(
                            f"SELECT COUNT(*) FROM read_parquet('{self.overture_parquet.as_posix()}')"
                        ).fetchone()[0]
                    )
                if self.wards_gpkg.is_file() and self.wards_gpkg.stat().st_size > 0:
                    self.duck.execute("LOAD spatial;")
                    self.wards_count = int(
                        self.duck.execute(
                            f"SELECT COUNT(*) FROM ST_Read('{self.wards_gpkg.as_posix()}')"
                        ).fetchone()[0]
                    )
            except Exception as exc:
                print(f"[geo-api] DuckDB init warning: {exc}", flush=True)
        # Fallback if a manual wards.geojson was provided instead of the GRID3 GeoPackage.
        if not self.wards_count:
            self.wards = _load_polygons("wards.geojson", ("ward", "wardname", "ward_name", "WARD_NAME", "shapeName", "name", "NAME"))
            self.wards_count = len(self.wards)
        # Fallback if a user dropped a manual GeoJSON instead of Parquet.
        self.places = [] if self.overture_count else _load_places("overture_places.geojson")

    def admin_at(self, lat: float, lon: float) -> dict:
        result = {"state": None, "lga": None, "ward": None}
        # Fast direct DuckDB spatial lookup against GRID3 Operational Wards v4.0 (.gpkg).
        if self.duck and self.wards_gpkg.is_file() and self.wards_count:
            try:
                row = self.duck.execute(
                    f"""
                    SELECT state, lga, ward
                    FROM ST_Read('{self.wards_gpkg.as_posix()}')
                    WHERE ST_Contains(Shape, ST_Point(?, ?))
                    LIMIT 1
                    """,
                    [lon, lat],
                ).fetchone()
                if row:
                    result["state"], result["lga"], result["ward"] = row[0], row[1], row[2]
                    return result
            except Exception:
                pass
        ward = _find_polygon(self.wards, lon, lat)
        lga = _find_polygon(self.lgas, lon, lat)
        state = _find_polygon(self.states, lon, lat)
        result = {
            "state": state["name"] if state else None,
            "lga": lga["name"] if lga else None,
            "ward": ward["name"] if ward else None,
        }
        # Fall back to GRID3 ward attributes if separate LGA/State files are not mounted.
        if ward:
            props = ward["props"]
            if not result["lga"]:
                result["lga"] = _pick_name(props, ("lga", "lganame", "lga_name", "LGA_NAME", "ADM2_EN"))
            if not result["state"]:
                result["state"] = _pick_name(props, ("state", "statename", "state_name", "STATE_NAME", "ADM1_EN"))
        if lga and not result["state"]:
            result["state"] = _pick_name(lga["props"], ("state", "statename", "state_name", "STATE_NAME", "ADM1_EN"))
        return result

    def search_overture(self, query: str, limit: int = 6) -> list[dict]:
        q = query.strip().lower()
        if not q:
            return []
        if self.duck:
            try:
                rows = self.duck.execute(
                    f"""
                    SELECT name, category, lat, lon
                    FROM read_parquet('{self.overture_parquet.as_posix()}')
                    WHERE name_lc LIKE ?
                    ORDER BY CASE WHEN name_lc LIKE ? THEN 0 ELSE 1 END, length(name)
                    LIMIT ?
                    """,
                    [f"%{q}%", f"{q}%", limit],
                ).fetchall()
                return [
                    {
                        "title": r[0],
                        "detail": r[1] or "Overture Place",
                        "lat": float(r[2]),
                        "lon": float(r[3]),
                        "source": "overture",
                    }
                    for r in rows
                ]
            except Exception:
                return []
        if not self.places:
            return []
        matches = []
        for p in self.places:
            idx = p["name_lc"].find(q)
            if idx == -1:
                continue
            matches.append((idx, len(p["name"]), p))
            if len(matches) >= limit * 10:
                break
        matches.sort(key=lambda t: (t[0], t[1]))
        return [
            {
                "title": m[2]["name"],
                "detail": m[2]["category"] or "Overture Place",
                "lat": m[2]["lat"],
                "lon": m[2]["lon"],
                "source": "overture",
            }
            for m in matches[:limit]
        ]

    def summary(self) -> dict:
        return {
            "status": "ok",
            "data_dir": str(DATA_DIR),
            "loaded": {
                "wards": self.wards_count,
                "lgas": len(self.lgas),
                "states": len(self.states),
                "overture_places": self.overture_count or len(self.places),
            },
        }


STORE = GeoStore()


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def make_handler(store: GeoStore):
    class Handler(BaseHTTPRequestHandler):
        def _send(self, code: int, payload: dict) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args) -> None:
            return

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            qs = urllib.parse.parse_qs(parsed.query)
            path = parsed.path.rstrip("/")

            if path == "/geo/health":
                return self._send(200, store.summary())

            if path == "/geo/reverse":
                try:
                    lat = float(qs["lat"][0])
                    lon = float(qs["lon"][0])
                except (KeyError, ValueError):
                    return self._send(400, {"error": "Provide numeric lat and lon query parameters."})
                admin = store.admin_at(lat, lon)
                photon = _photon_get("/reverse", {"lat": lat, "lon": lon, "radius": 5, "limit": 1, "lang": "en"})
                nearest = None
                if photon and photon.get("features"):
                    feat = photon["features"][0]
                    props = feat.get("properties") or {}
                    nearest = {
                        "name": props.get("name") or props.get("street") or props.get("city"),
                        "city": props.get("city"),
                        "state": props.get("state"),
                    }
                    if not admin["state"] and props.get("state"):
                        admin["state"] = props.get("state")
                return self._send(200, {
                    "lat": lat,
                    "lon": lon,
                    "plus_code": encode_plus_code(lat, lon, 10),
                    "admin": admin,
                    "nearest_osm": nearest,
                })

            if path == "/geo/search":
                q = (qs.get("q") or [""])[0].strip()
                if len(q) < 2:
                    return self._send(400, {"error": "Provide query q with at least 2 characters."})
                limit = min(20, max(1, int((qs.get("limit") or ["6"])[0])))
                results: list[dict] = []
                photon = _photon_get("/api", {"q": q, "limit": limit, "lang": "en"})
                if photon:
                    for feat in photon.get("features", []):
                        coords = (feat.get("geometry") or {}).get("coordinates") or []
                        if len(coords) < 2:
                            continue
                        props = feat.get("properties") or {}
                        detail = ", ".join(filter(None, [props.get("district"), props.get("city"), props.get("state")]))
                        results.append({
                            "title": props.get("name") or props.get("street") or "Unnamed place",
                            "detail": detail,
                            "lat": coords[1],
                            "lon": coords[0],
                            "source": "osm",
                        })
                for ov in store.search_overture(q, limit=limit):
                    dup = any(
                        r["title"].lower() == ov["title"].lower()
                        and _haversine_m(r["lat"], r["lon"], ov["lat"], ov["lon"]) < 150
                        for r in results
                    )
                    if not dup:
                        results.append(ov)
                return self._send(200, {"query": q, "results": results[:limit]})

            return self._send(404, {"error": "Not found"})

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path.rstrip("/") != "/geo/enrich-batch":
                return self._send(404, {"error": "Not found"})
            length = int(self.headers.get("Content-Length", "0"))
            try:
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                points = body.get("points", [])
                if not isinstance(points, list) or len(points) > 500:
                    return self._send(400, {"error": "Provide points array (max 500 items)."})
            except Exception:
                return self._send(400, {"error": "Invalid JSON body."})

            enriched = []
            for p in points:
                try:
                    lat = float(p["lat"])
                    lon = float(p["lon"])
                except (KeyError, TypeError, ValueError):
                    enriched.append({**p, "error": "Invalid lat/lon"})
                    continue
                enriched.append({
                    **p,
                    "plus_code": encode_plus_code(lat, lon, 10),
                    "admin": store.admin_at(lat, lon),
                })
            return self._send(200, {"count": len(enriched), "points": enriched})

    return Handler


if __name__ == "__main__":
    server = ThreadingHTTPServer(("0.0.0.0", PORT), make_handler(STORE))
    print(f"geo-api listening on :{PORT} — {STORE.summary()['loaded']}", flush=True)
    server.serve_forever()
