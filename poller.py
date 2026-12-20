import json, re, urllib.request
from datetime import datetime
from common import IST, table, plain, now_iso, fog_class, save_trip
import engine

VIS = re.compile(r"(?:KT|MPS)(?:\s+\d{3}V\d{3})?\s+(CAVOK|\d{4})(?:NDV)?(?=\s|$)")

def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "fog-guardian-hackathon/0.1"})
    with urllib.request.urlopen(req, timeout=6) as r:
        return json.load(r)

def metar(station="VIDP"):
    ob = fetch(f"https://aviationweather.gov/api/data/metar?ids={station}&format=json")[0]
    m = VIS.search(ob["rawOb"])
    if not m:
        raise ValueError("no visibility group")
    meters = 10000 if m[1] in ("CAVOK", "9999") else int(m[1])
    return {"station_code": station, "visibility_meters": meters, "imd_fog_class": fog_class(meters),
            "observed_at": datetime.fromtimestamp(ob["obsTime"], IST).isoformat(),
            "fetched_at": now_iso(), "raw": ob["rawOb"]}

def forecast():
    h = fetch("https://api.open-meteo.com/v1/forecast?latitude=28.556&longitude=77.100"
              "&hourly=visibility&forecast_days=2&timezone=Asia%2FKolkata")["hourly"]
    return {"fetched_at": now_iso(), "hourly": [
        {"time": f"{t}:00+05:30", "visibility_meters": v}
        for t, v in zip(h["time"], h["visibility"])]}

def attempt(fn):
    try:
        return fn(), None
    except Exception as e:
        print("feed failed", fn.__name__, repr(e))
        return None, f"{now_iso()} {type(e).__name__}"

def handler(event, context):
    obs, obs_err = attempt(metar)
    fc, _ = attempt(forecast)
    for item in table.scan()["Items"]:  # fine for a handful of demo trips
        trip = plain(item)
        if trip.get("sk") != "STATE" or trip.get("feed_mode") != "LIVE":
            continue
        if obs:
            trip["weather_feed"] = obs
        else:  # keep the last reading so its age keeps growing
            trip["weather_feed"]["last_error"] = obs_err
        if fc:
            trip["forecast"] = fc
        engine.run(trip)
