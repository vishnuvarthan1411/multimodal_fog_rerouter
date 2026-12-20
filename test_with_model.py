"""Calls the real Track 1 model through backend/engine.py. No AWS login or database needed.

Run (PowerShell, with .venv active):
  $env:RISK_ENGINE_URL = "<model url>"
  $env:RISK_ENGINE_KEY = "<model key>"
  python scripts\test_with_model.py
The key is read from the environment. Never write it into this file.
"""
import os
import sys
from pathlib import Path

if not os.environ.get("RISK_ENGINE_URL") or os.environ["RISK_ENGINE_URL"] == "mock":
    sys.exit("Set RISK_ENGINE_URL (and RISK_ENGINE_KEY) first. See the top of this file.")

# engine.py imports common.py, which needs these names. No AWS call is made.
os.environ.setdefault("TABLE_NAME", "local-test")
os.environ.setdefault("AWS_DEFAULT_REGION", "ap-south-1")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
import engine  # noqa: E402


def request(delay, fog, mode="CAB"):
    """Same shape as the demo trip in backend/api.py (Guide data contract)."""
    day = "2026-12-29T"
    late = {"scheduled_departure": day + "12:30:00+05:30", "hard_deadline": day + "11:30:00+05:30"}
    cab = {"mode": "CAB", "base_transfer_minutes": 50}
    metro = {"mode": "METRO", "base_transfer_minutes": 40}
    return {
        "schema_version": "1.0",
        "trip_id": "TRIP-LKO-DEL-BOM-001",
        "include_fog_features": fog,
        "weather_feed": {"station_code": "VIDP", "visibility_meters": 120,
                         "imd_fog_class": "DENSE", "data_age_minutes": 5},
        "legs": [
            {"leg_id": "L1", "mode": "TRAIN", "scheduled_arrival": day + "06:10:00+05:30",
             "reported_delay_minutes": delay, "data_age_minutes": 5},
            {"leg_id": "L2", "mode": mode, "base_transfer_minutes": 50 if mode == "CAB" else 40,
             "station_exit_minutes": 15},
            {"leg_id": "L3", "mode": "FLIGHT", "scheduled_departure": day + "10:00:00+05:30",
             "hard_deadline": day + "09:00:00+05:30"},
        ],
        "candidate_options": [
            {"option_id": "OPT_A", "label": "Keep 10:00 flight, switch to Metro",
             "requires_rebooking": False, "transfer": metro},
            {"option_id": "OPT_B", "label": "Move to 12:30 flight, take Cab",
             "requires_rebooking": True, "transfer": cab, "flight": late},
            {"option_id": "OPT_C", "label": "Move to 12:30 flight, take Metro",
             "requires_rebooking": True, "transfer": metro, "flight": late},
        ],
    }


cases = [("Healthy, fog on", request(0, True)),
         ("Fog, current cab", request(95, True)),
         ("Fog-Off preview", request(95, False))]
failed = 0
for name, req in cases:
    try:
        res = engine.call(req)  # also checks trip_id, p_miss range and option_id
        opts = [(o["option_id"], o["p_miss"]) for o in res["ranked_options"]]
        print(f"PASS  {name}: p_miss={res['p_miss']} level={res['alert_level']} options={opts}")
    except Exception as e:
        failed += 1
        detail = ""
        if hasattr(e, "read"):
            try:
                detail = " | model said: " + e.read(500).decode("utf-8", "replace")
            except Exception:
                pass
        print(f"FAIL  {name}: {e!r}{detail}")
print("RESULT:", "ALL PASS" if not failed else f"{failed} FAILED")
sys.exit(1 if failed else 0)
