import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
import mock_risk

def request(delay=95, fog=True, flight="10:00", mode="CAB"):
    return {"trip_id": "T1", "include_fog_features": fog, "weather_feed": {},
            "legs": [{"leg_id": "L1", "reported_delay_minutes": delay},
                     {"leg_id": "L2", "mode": mode},
                     {"leg_id": "L3", "scheduled_departure": f"2026-12-29T{flight}:00+05:30"}]}

def check(res, p, level):
    assert (res["p_miss"], res["alert_level"]) == (p, level)

def test_healthy():
    check(mock_risk.evaluate(request(delay=0)), .03, "GREEN")

def test_fog_on():
    check(mock_risk.evaluate(request()), .65, "RED")

def test_fog_off():
    check(mock_risk.evaluate(request(fog=False)), .43, "RED")

def test_recovery_option_c():
    check(mock_risk.evaluate(request(flight="12:30", mode="METRO")), .03, "GREEN")

def test_fog_on_metro_39():
    check(mock_risk.evaluate(request(mode="METRO")), .39, "AMBER")

def test_fog_on_later_flight_cab_06():
    check(mock_risk.evaluate(request(flight="12:30", mode="CAB")), .06, "GREEN")
