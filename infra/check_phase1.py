"""Phase 1 checks: routing, search, reverse geocoding and tiles across Nigeria.

Usage: python check_phase1.py [base_url]
"""
import json
import sys
import urllib.parse
import urllib.request

sys.stdout.reconfigure(encoding="utf-8")
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:4326"

# name: (start lat/lon, end lat/lon, search term)
AREAS = {
    "Lagos": ((6.5158, 3.3712), (6.6018, 3.3515), "Yaba"),
    "Abuja": ((9.0579, 7.4951), (9.0765, 7.3986), "Wuse"),
    "Kano": ((12.0022, 8.5920), (11.9914, 8.5313), "Sabon Gari"),
    "Port Harcourt": ((4.8156, 7.0498), (4.8581, 7.0209), "Rumuola"),
    "Rural (Gembu, Taraba)": ((6.7000, 11.2500), (6.7600, 11.1900), "Gembu"),
}

failures = []


def fetch(path, body=None):
    data = json.dumps(body).encode() if body else None
    with urllib.request.urlopen(BASE + path, data, timeout=60) as response:
        return response.read()


def check(label, fn):
    try:
        print(f"  PASS  {label}: {fn()}")
    except Exception as error:
        failures.append(label)
        print(f"  FAIL  {label}: {error}")


def route(start, end, costing):
    body = {"locations": [{"lat": start[0], "lon": start[1]},
                          {"lat": end[0], "lon": end[1]}], "costing": costing}
    summary = json.loads(fetch("/valhalla/route", body))["trip"]["summary"]
    return f"{summary['length']:.1f} km, {summary['time'] / 60:.0f} min"


def search(term, near):
    query = urllib.parse.urlencode(
        {"q": term, "lat": near[0], "lon": near[1], "limit": 3, "lang": "en"})
    features = json.loads(fetch("/photon/api?" + query))["features"]
    assert features, "no results"
    return "; ".join(
        f"{f['properties'].get('name')} ({f['properties'].get('state')})" for f in features)


def reverse(point):
    query = urllib.parse.urlencode({"lat": point[0], "lon": point[1], "lang": "en"})
    features = json.loads(fetch("/photon/reverse?" + query))["features"]
    assert features, "no results"
    p = features[0]["properties"]
    return ", ".join(str(p[k]) for k in ("name", "street", "city", "state") if p.get(k))


def size(path):
    content = fetch(path)
    assert content, "empty response"
    return f"{len(content)} bytes"


def bbox_search():
    """A bbox narrows the results; without one, search is national."""
    query = urllib.parse.urlencode(
        {"q": "market", "bbox": "8.4,11.9,8.7,12.1", "limit": 10, "lang": "en"})
    features = json.loads(fetch("/photon/api?" + query))["features"]
    assert features, "no results"
    for f in features:
        lon, lat = f["geometry"]["coordinates"]
        assert 8.4 <= lon <= 8.7 and 11.9 <= lat <= 12.1, "result outside bbox"
    return f"{len(features)} results, all inside the Kano box"


print("Server")
check("healthz", lambda: json.loads(fetch("/healthz"))["status"])
check("map style", lambda: size("/martin/style/bright"))
for area, (start, end, term) in AREAS.items():
    print(area)
    for costing in ("auto", "motorcycle"):
        check(f"{area} route {costing}", lambda: route(start, end, costing))
    check(f"{area} search '{term}'", lambda: search(term, start))
    check(f"{area} reverse", lambda: reverse(start))

print("National")
check("Lagos to Abuja across states", lambda: route((6.5158, 3.3712), (9.0579, 7.4951), "auto"))
check("Port Harcourt to Kano", lambda: route((4.8156, 7.0498), (12.0022, 8.5920), "auto"))
check("bbox search", bbox_search)

print(f"\n{len(failures)} failure(s)")
sys.exit(1 if failures else 0)
