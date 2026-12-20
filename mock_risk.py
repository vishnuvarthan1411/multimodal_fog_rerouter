# (flight time, transfer mode) -> (p_miss, residual buffer in minutes)
SCRIPT = {
    "FOG_ON": {("10:00", "CAB"): (.65, -18), ("10:00", "METRO"): (.39, 16),
               ("12:30", "CAB"): (.06, 135), ("12:30", "METRO"): (.03, 166)},
    "FOG_OFF": {("10:00", "CAB"): (.43, 10), ("10:00", "METRO"): (.36, 20),
                ("12:30", "CAB"): (.04, 160), ("12:30", "METRO"): (.03, 170)},
    "HEALTHY": {("10:00", "CAB"): (.03, 105), ("10:00", "METRO"): (.02, 115),
                ("12:30", "CAB"): (.01, 255), ("12:30", "METRO"): (.01, 265)},
}
REASONS = {
    "FOG_ON": ["Train likely ~1.5 h late", "Dense fog (<200 m) slows road transfer",
               "Bag drop closes at 09:00"],
    "FOG_OFF": ["Train likely ~1.5 h late", "Fog features removed", "Bag drop deadline applies"],
    "HEALTHY": ["Train on time", "Transfer buffer is comfortable"],
}

def level(p):
    return "RED" if p > .40 else "AMBER" if p >= .15 else "GREEN"

def evaluate(req):
    legs = {l["leg_id"]: l for l in req["legs"]}
    fog = req["include_fog_features"]
    case = ("HEALTHY" if legs["L1"]["reported_delay_minutes"] < 30
            else "FOG_ON" if fog else "FOG_OFF")
    now = (legs["L3"]["scheduled_departure"][11:16], legs["L2"]["mode"])
    p, buffer = SCRIPT[case][now]
    options = []
    for o in req.get("candidate_options", []):
        flight = o.get("flight", legs["L3"])["scheduled_departure"][11:16]
        k = (flight, o["transfer"]["mode"])
        if k != now:
            q = SCRIPT[case][k][0]
            options.append({"option_id": o["option_id"], "label": o["label"], "p_miss": q,
                            "alert_level": level(q), "requires_rebooking": o["requires_rebooking"]})
    ages = {"train_data_age_min": legs["L1"].get("data_age_minutes"),
            "fog_data_age_min": req["weather_feed"].get("data_age_minutes")}
    return {"trip_id": req["trip_id"], "p_miss": p, "alert_level": level(p),
            "confidence_label": "MEDIUM", "residual_buffer_minutes": buffer,
            "fog_features_used": fog, "reasons": REASONS[case], "ranked_options": options,
            "data_freshness": ages,
            "calibration_metrics": {"brier_score": None, "avg_warning_lead_hours": None,
                                    "false_alarm_rate": None}}
