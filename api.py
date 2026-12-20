import json, os
from datetime import datetime, timedelta
from botocore.exceptions import ClientError
from common import IST, now_iso, age_min, fog_class, get_trip, save_trip
import engine, mock_risk

DEMO_TRIP = "TRIP-LKO-DEL-BOM-001"

def reply(code, body):
    return {"statusCode": code, "headers": {"content-type": "application/json"},
            "body": json.dumps(body, ensure_ascii=False)}

def view(trip):
    w = dict(trip["weather_feed"])
    w["data_age_minutes"] = age_min(w["observed_at"])
    w["stale"] = w["data_age_minutes"] > 60
    legs = []
    for leg in trip["legs"]:
        leg = dict(leg)
        if leg.get("observed_at"):
            leg["data_age_minutes"] = age_min(leg["observed_at"])
            leg["stale"] = leg["data_age_minutes"] > 20
        legs.append(leg)
    return {**trip, "weather_feed": w, "legs": legs}

def seed(scenario):
    fog = scenario == "FOG"
    ago = lambda m: (datetime.now(IST) - timedelta(minutes=m)).isoformat(timespec="seconds")
    day = "2026-12-29T"
    late = {"scheduled_departure": day + "12:30:00+05:30", "hard_deadline": day + "11:30:00+05:30"}
    cab = {"mode": "CAB", "base_transfer_minutes": 50}
    metro = {"mode": "METRO", "base_transfer_minutes": 40}
    vis = 120 if fog else 3000
    return {
        "trip_id": DEMO_TRIP, "feed_mode": "SCENARIO",
        "sim_now": "2026-12-28T22:31:00+05:30" if fog else "2026-12-28T22:00:00+05:30",
        "passenger": {"name": "Demo Traveller", "lang": "en"},
        "weather_feed": {"station_code": "VIDP", "visibility_meters": vis,
                         "imd_fog_class": fog_class(vis), "observed_at": ago(20)},
        "legs": [
            {"leg_id": "L1", "mode": "TRAIN", "scheduled_arrival": day + "06:10:00+05:30",
             "reported_delay_minutes": 95 if fog else 0, "observed_at": ago(12)},
            {"leg_id": "L2", **cab, "station_exit_minutes": 15},
            {"leg_id": "L3", "mode": "FLIGHT", "scheduled_departure": day + "10:00:00+05:30",
             "hard_deadline": day + "09:00:00+05:30"}],
        "candidate_options": [
            {"option_id": "OPT_A", "label": "Keep 10:00 flight, switch to Metro",
             "requires_rebooking": False, "transfer": metro},
            {"option_id": "OPT_B", "label": "Move to 12:30 flight, take Cab",
             "requires_rebooking": True, "transfer": cab, "flight": late},
            {"option_id": "OPT_C", "label": "Move to 12:30 flight, take Metro",
             "requires_rebooking": True, "transfer": metro, "flight": late}],
        "audit_log": [],
    }

def approve(trip, body):
    if body.get("confirm") is not True:
        return reply(400, {"error": "confirm must be true"})
    key = (body.get("evaluation_id"), body.get("option_id"))
    if any((a["evaluation_id"], a["option_id"]) == key for a in trip["audit_log"]):
        return reply(200, view(trip))  # double tap: already done
    ev = trip.get("evaluation") or {}
    offered = {o["option_id"] for o in ev.get("ranked_options", [])}
    if ev.get("evaluation_id") != key[0] or key[1] not in offered:
        return reply(409, {"error": "Options changed. Review them again."})
    opt = next(o for o in trip["candidate_options"] if o["option_id"] == key[1])
    for leg in trip["legs"]:
        if leg["leg_id"] == "L2":
            leg.update(opt["transfer"])
        if leg["leg_id"] == "L3":
            leg.update(opt.get("flight", {}))
    trip["audit_log"].append({
        "evaluation_id": key[0], "option_id": key[1], "approved_at": now_iso(),
        "mock_rebooking": opt["requires_rebooking"],
        "note": "Mock only. Verify live fare and seats before any real booking."})
    save_trip(trip)
    return reply(200, view(engine.run(trip)))

def handler(event, context):
    route = event["routeKey"]
    try:
        body = json.loads(event.get("body") or "{}")
        if route == "POST /mock/v1/risk/evaluate":
            return reply(200, mock_risk.evaluate(body))
        if route.startswith("POST") and event["headers"].get("x-demo-key") != os.environ["DEMO_KEY"]:
            return reply(401, {"error": "bad demo key"})
        if route == "POST /v1/demo/scenario":
            old = get_trip(DEMO_TRIP)
            trip = {**seed(body["scenario"]), "rev": old["rev"] if old else 0}
            return reply(200, view(engine.run(trip)))
        trip = get_trip(event["pathParameters"]["id"])
        if not trip:
            return reply(404, {"error": "trip not found"})
        if route.startswith("GET"):
            return reply(200, view(trip))
        if route.endswith("/approve"):
            return approve(trip, body)
        if body.get("include_fog_features", True) is False:
            return reply(200, engine.call(engine.build_request(trip, include_fog=False)))
        return reply(200, view(engine.run(trip)))
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return reply(409, {"error": "Trip changed. Reload and retry."})
        raise
    except (KeyError, ValueError) as e:
        return reply(400, {"error": f"bad request: {e}"})
