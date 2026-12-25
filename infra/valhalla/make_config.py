"""Write valhalla.json: the image's own config with limits raised for national trips.

Run again after changing the maps image digest:  python make_config.py
"""
import json
import pathlib
import subprocess

here = pathlib.Path(__file__).parent
compose = here.parent / "docker-compose.yml"
image = next(line.split()[1] for line in compose.read_text(encoding="utf-8").splitlines()
             if "getmapstack" in line and line.strip().startswith("image:"))

# Read from the image itself, not from a running (already overridden) container.
config = json.loads(subprocess.check_output(
    ["docker", "run", "--rm", "--entrypoint", "cat", image, "/data/valhalla.json"]))

MINIMUMS = {
    "max_distance": 5_000_000.0,           # route length, metres
    "max_locations": 150,                  # stops in one route
    "max_matrix_distance": 2_000_000.0,    # metres, wider than Nigeria
    "max_matrix_location_pairs": 22_500,   # 150 x 150, used by VROOM
}
for profile in ("auto", "motorcycle", "motor_scooter", "taxi", "bus", "truck"):
    limits = config["service_limits"][profile]
    for key, minimum in MINIMUMS.items():
        limits[key] = max(limits.get(key, 0), minimum)

(here / "valhalla.json").write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8", newline="\n")
print("wrote", here / "valhalla.json")
