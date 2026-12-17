import hashlib, json, os, urllib.request
import boto3
import mock_risk
from common import now_iso, age_min, alert_level, save_trip

URL = os.environ.get("RISK_ENGINE_URL", "mock")
KEY = os.environ.get("RISK_ENGINE_KEY", "")
TEMPLATES = {  # placeholders until Track 3 sends final copy
    "en": "Fog Guardian: HIGH RISK ({pct}%) of missing your {flight} flight. Open the app for options.",
    "hi": "आपकी {flight} की उड़ान छूटने का खतरा ज़्यादा है ({pct}%)। विकल्प देखें।",
}

def build_request(trip, include_fog=True):
    w = trip["weather_feed"]
    legs = []
    for leg in trip["legs"]:
        leg = dict(leg)
        seen = leg.pop("observed_at", None)
        if seen:
            leg["data_age_minutes"] = age_min(seen)
        legs.append(leg)
    weather = {k: w[k] for k in ("station_code", "visibility_meters", "imd_fog_class")}
    weather["data_age_minutes"] = age_min(w["observed_at"])
    return {"schema_version": "1.0", "trip_id": trip["trip_id"], "include_fog_features": include_fog,
            "weather_feed": weather, "legs": legs, "candidate_options": trip["candidate_options"]}

def call(req):
    if URL == "mock":
        res = mock_risk.evaluate(req)
    else:
        http = urllib.request.Request(URL, data=json.dumps(req).encode(), method="POST",
                                      headers={"content-type": "application/json", "x-api-key": KEY})
        with urllib.request.urlopen(http, timeout=15) as r:
            res = json.load(r)
    if not 0 <= res["p_miss"] <= 1 or res["trip_id"] != req["trip_id"]:
        raise ValueError("invalid engine response")
    known = {o["option_id"] for o in req["candidate_options"]}
    if any(o["option_id"] not in known for o in res["ranked_options"]):
        raise ValueError("unknown option_id")
    level = alert_level(res["p_miss"])
    if level != res["alert_level"]:
        print("level mismatch", res["alert_level"], level)
        res["alert_level"] = level
    return res

def run(trip):
    try:
        res = call(build_request(trip))
    except Exception as e:
        print("risk engine failed", repr(e))
        trip["risk_status"] = "UNAVAILABLE"
        save_trip(trip)
        return trip
    # Same numbers give the same ID, so a routine poll does not invalidate an open screen.
    sig = json.dumps([trip["legs"][1]["mode"], res["p_miss"],
                      [(o["option_id"], o["p_miss"]) for o in res["ranked_options"]]])
    res["evaluation_id"] = hashlib.sha1(sig.encode()).hexdigest()[:12]
    res["evaluated_at"] = now_iso()
    trip["evaluation"], trip["risk_status"] = res, "OK"
    message = None
    last = trip.get("last_alert")
    if res["alert_level"] == "GREEN":
        trip["last_alert"] = None
    elif res["alert_level"] == "RED" and (not last or res["p_miss"] - last["p_miss"] >= 0.15):
        flight = trip["legs"][2]["scheduled_departure"][11:16]
        texts = {k: t.format(pct=round(res["p_miss"] * 100), flight=flight) for k, t in TEMPLATES.items()}
        message = texts[trip["passenger"]["lang"]]
        trip["last_alert"] = {"p_miss": res["p_miss"], "at": now_iso(), "messages": texts}
    save_trip(trip)  # save first, so a write conflict cannot send twice
    if message:
        try:
            boto3.client("sns").publish(TopicArn=os.environ["TOPIC_ARN"],
                                        Subject="Fog Guardian alert", Message=message)
        except Exception as e:
            print("SNS publish failed", repr(e))
    return trip
