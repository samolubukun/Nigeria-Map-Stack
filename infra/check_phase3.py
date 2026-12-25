"""Phase 3 checks: VROOM through /optimize, across Nigeria.

Usage: python check_phase3.py [base_url]
"""
import json
import random
import sys
import urllib.error
import urllib.request

sys.stdout.reconfigure(encoding="utf-8")
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080"

# name: centre as [lon, lat] (VROOM order)
AREAS = {
    "Lagos": [3.3712, 6.5158],
    "Abuja": [7.4951, 9.0579],
    "Kano": [8.5920, 12.0022],
    "Port Harcourt": [7.0498, 4.8156],
    "Rural (Gembu, Taraba)": [11.2500, 6.7000],
}

failures = []


def optimize(problem):
    request = urllib.request.Request(
        BASE + "/optimize", json.dumps(problem).encode(), {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=300) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"HTTP {error.code}: {error.read().decode()[:200]}") from None


def check(label, problem):
    try:
        result = optimize(problem)
        assert result["code"] == 0, result.get("error")
        summary = result["summary"]
        assert summary["unassigned"] == 0, f"{summary['unassigned']} unassigned"
        print(f"  PASS  {label}: {summary['routes']} route(s), {summary['duration'] / 60:.0f} min")
    except Exception as error:
        failures.append(label)
        print(f"  FAIL  {label}: {error}")


def near(centre, spread, rng):
    return [round(centre[0] + rng.uniform(-spread, spread), 5),
            round(centre[1] + rng.uniform(-spread, spread), 5)]


def jobs_problem(centre, profile, stops, vehicles, seed=1):
    rng = random.Random(seed)
    return {
        "vehicles": [{"id": i, "profile": profile, "start": centre, "end": centre}
                     for i in range(1, vehicles + 1)],
        "jobs": [{"id": i, "location": near(centre, 0.03, rng)} for i in range(1, stops + 1)],
    }


print("Plan example")
check("pickup and delivery, motorcycle", {
    "vehicles": [{"id": 1, "profile": "motorcycle", "start": [3.3712, 6.5158], "capacity": [4]}],
    "shipments": [{"amount": [1],
                   "pickup": {"id": 1, "location": [3.3515, 6.6018]},
                   "delivery": {"id": 1, "location": [3.4723, 6.4474]}}],
})

print("Areas (8 stops, 2 vehicles)")
for area, centre in AREAS.items():
    for profile in ("auto", "motorcycle"):
        check(f"{area} {profile}", jobs_problem(centre, profile, stops=8, vehicles=2))

print("Size")
for stops in (25, 49, 60, 100):
    check(f"Lagos {stops} stops, 3 vehicles", jobs_problem(AREAS["Lagos"], "auto", stops, 3))

print("Across states")
check("Lagos, Ibadan, Abuja", {
    "vehicles": [{"id": 1, "profile": "auto", "start": AREAS["Lagos"]}],
    "jobs": [{"id": 1, "location": [3.8964, 7.3775]}, {"id": 2, "location": AREAS["Abuja"]}],
})

print(f"\n{len(failures)} failure(s)")
sys.exit(1 if failures else 0)
