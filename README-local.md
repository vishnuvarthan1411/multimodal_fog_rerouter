# Multimodal Fog Rerouter — Local Backend Notes

## 1. Local Verification Results

- **Python syntax check** (`.\.venv\Scripts\python.exe -m py_compile backend\common.py backend\poller.py backend\api.py backend\mock_risk.py backend\engine.py`): **PASS** (exit code 0, no errors).
- **Unit tests** (`.\.venv\Scripts\python.exe -m pytest tests -q` on `tests/test_mock_risk.py`): **PASS** — `6 passed` (`test_healthy`, `test_fog_on`, `test_fog_off`, `test_recovery_option_c`, `test_fog_on_metro_39`, `test_fog_on_later_flight_cab_06`).
- **SAM CLI check** (`sam --version`): **FAIL** — `sam` is not recognized / not installed on `PATH`.
- **`sam validate --lint`**: **NOT RUN** (SAM CLI unavailable).
- **`sam build`**: **NOT RUN** (SAM CLI unavailable).
- **Python version note**: Local `.venv` uses **Python 3.14.7**, while `template.yaml` targets **Python 3.13** (`Runtime: python3.13`).

## 2. API Reference (`backend/api.py`)

- **Demo trip ID**: `TRIP-LKO-DEL-BOM-001` (`DEMO_TRIP` in `backend/api.py`).
- **`x-demo-key` header**: Required on all `POST /v1/...` routes (`POST /v1/demo/scenario`, `POST /v1/trips/{id}/evaluate`, `POST /v1/trips/{id}/approve`) and must match `DEMO_KEY` (returns `401 {"error": "bad demo key"}` otherwise). Not required on `GET /v1/trips/{id}` or `POST /mock/v1/risk/evaluate`.

| Method | Path | `x-demo-key` | Request Body | Response Fields (`200`) | Error Responses |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/v1/trips/{id}` | No | None | Enriched trip (`view(trip)`): `trip_id`, `feed_mode`, `sim_now`, `passenger`, `weather_feed` (with `data_age_minutes`, `stale`), `legs` (each with `data_age_minutes`, `stale` when `observed_at` is set), `candidate_options`, `audit_log`, `rev`, plus `evaluation`, `risk_status`, `last_alert`, `forecast` if present | `404 {"error": "trip not found"}` |
| `POST` | `/v1/demo/scenario` | Yes | `{"scenario": "FOG"}` (any non-`"FOG"` value seeds the healthy scenario) | Enriched trip (`view(engine.run(trip))`) for `TRIP-LKO-DEL-BOM-001` with freshly seeded state and new `evaluation` and `risk_status` | `400 {"error": "bad request: ..."}`, `401`, `409 {"error": "Trip changed. Reload and retry."}` |
| `POST` | `/v1/trips/{id}/evaluate` | Yes | `{}` or `{"include_fog_features": true \| false}` (defaults to `true`) | When `include_fog_features` is `true`/omitted: enriched trip (`view(engine.run(trip))`). When `false` (Fog-Off ablation): raw risk engine response (`trip_id`, `p_miss`, `alert_level`, `confidence_label`, `residual_buffer_minutes`, `fog_features_used`, `reasons`, `ranked_options`, `data_freshness`, `calibration_metrics`) without saving | `400`, `401`, `404`, `409` (or unhandled 500 if `include_fog_features: false` and real risk engine is unreachable) |
| `POST` | `/v1/trips/{id}/approve` | Yes | `{"confirm": true, "evaluation_id": "<id>", "option_id": "<OPT_A\|OPT_B\|OPT_C>"}` | Enriched trip (`view(engine.run(trip))`) with updated `L2`/`L3` legs, appended `audit_log` entry (`evaluation_id`, `option_id`, `approved_at`, `mock_rebooking`, `note`), and updated `evaluation` (idempotent `200` if `(evaluation_id, option_id)` is already in `audit_log`) | `400 {"error": "confirm must be true"}`, `401`, `404`, `409 {"error": "Options changed. Review them again."}` or `409` on DynamoDB conflict |
| `POST` | `/mock/v1/risk/evaluate` | No | Risk request (`trip_id`, `include_fog_features`, `weather_feed`, `legs`, `candidate_options`) | `trip_id`, `p_miss`, `alert_level`, `confidence_label`, `residual_buffer_minutes`, `fog_features_used`, `reasons`, `ranked_options` (`option_id`, `label`, `p_miss`, `alert_level`, `requires_rebooking`), `data_freshness` (`train_data_age_min`, `fog_data_age_min`), `calibration_metrics` (`brier_score`, `avg_warning_lead_hours`, `false_alarm_rate`) | `400 {"error": "bad request: ..."}` |

## 3. Weather Data Flow, Failure Handling, and Freshness Rules (`backend/poller.py`, `backend/common.py`, `backend/api.py`)

### Data Flow
1. **Schedule**: EventBridge `ScheduleV2` (`rate(5 minutes)`) invokes `poller.handler`.
2. **METAR (`poller.metar(station="VIDP")`)**:
   - Fetches `https://aviationweather.gov/api/data/metar?ids=VIDP&format=json` (6s timeout) and reads the first entry (`[0]`).
   - Extracts visibility from `rawOb` using regex `(?:KT|MPS)(?:\s+\d{3}V\d{3})?\s+(CAVOK|\d{4})(?:NDV)?(?=\s|$)` (raises `ValueError("no visibility group")` if missing).
   - Maps `CAVOK` and `9999` to `10000` meters; otherwise `int(m[1])`.
   - Classifies fog via `common.fog_class(m)`: `< 50` → `VERY_DENSE`, `< 200` → `DENSE`, `< 500` → `MODERATE`, `< 1000` → `SHALLOW`, `>= 1000` → `NONE`, `None` → `UNKNOWN`.
   - Records `station_code`, `visibility_meters`, `imd_fog_class`, `observed_at` (from `obsTime` in IST), `fetched_at` (`now_iso()`), and `raw`.
3. **Open-Meteo (`poller.forecast()`)**:
   - Fetches `https://api.open-meteo.com/v1/forecast?latitude=28.556&longitude=77.100&hourly=visibility&forecast_days=2&timezone=Asia%2FKolkata` (6s timeout).
   - Formats `hourly` entries as `{"time": f"{t}:00+05:30", "visibility_meters": v}` alongside `fetched_at`.
4. **Trip Updates & Optimistic Locking**:
   - Scans DynamoDB `TABLE_NAME`, converts `Decimal` values with `common.plain()`, and processes only items where `sk == "STATE"` and `feed_mode == "LIVE"` (`SCENARIO` trips are skipped).
   - Updates `weather_feed` (if METAR succeeded) and `forecast` (if Open-Meteo succeeded), then runs `engine.run(trip)`.
   - `common.save_trip()` enforces optimistic locking (`ConditionExpression="attribute_not_exists(pk) OR rev = :r"`) so `Poller` and `approve` cannot overwrite each other.

### Failure Handling
- Both `metar` and `forecast` run inside `poller.attempt(fn)`, which catches any `Exception`, logs `"feed failed <fn> <repr>"`, and returns `(None, "<now_iso> <ExceptionType>")`.
- If **METAR** fails, `trip["weather_feed"]` retains its previous reading (so `observed_at` stays old and its age continues increasing) and sets `trip["weather_feed"]["last_error"] = obs_err`.
- If **Open-Meteo** fails, its error is discarded (`fc, _ = attempt(forecast)`) and any existing `trip["forecast"]` is left unchanged.
- In `engine.run(trip)`, if the risk engine call fails, `trip["risk_status"]` is set to `"UNAVAILABLE"` and saved; if `sns.publish` fails, it is logged (`"SNS publish failed"`) without failing the save.

### Freshness Rules
- `common.age_min(ts)` computes `max(0, int((datetime.now(IST) - datetime.fromisoformat(ts)).total_seconds() // 60))` (or `None` if `ts` is missing).
- In `api.view(trip)`:
  - `weather_feed.stale` is `True` when `weather_feed.data_age_minutes > 60`.
  - Each leg in `legs` with `observed_at` gets `data_age_minutes` and `stale = data_age_minutes > 20`.

## 4. AWS Deployment & Verification Tasks for the Leader

All infrastructure is defined in `template.yaml` (SAM):
- **Deploy with Parameters**: Provide `DemoKey` (secret), `AlertEmail`, and (when ready) `RiskEngineUrl` (defaults to `mock`) and `RiskEngineKey`.
- **DynamoDB (`Table`)**: Verify `PAY_PER_REQUEST` table with `pk` (HASH, `S`) and `sk` (RANGE, `S`) is created and inspect `pk = "TRIP#TRIP-LKO-DEL-BOM-001"`, `sk = "STATE"` after seeding.
- **HTTP API (`Http`)**: Verify `AWS::Serverless::HttpApi` CORS settings (`AllowOrigins: ["*"]`, `AllowMethods: [GET, POST]`, `AllowHeaders: [content-type, x-demo-key]`) and all 5 routes.
- **Lambda (`Api`, `Poller`)**: Verify both `python3.13` functions (`Timeout: 29`, `MemorySize: 256`, `CodeUri: backend/`) have `DynamoDBCrudPolicy` and `SNSPublishMessagePolicy`.
- **EventBridge (`Poller` `ScheduleV2`)**: Confirm `rate(5 minutes)` rule invokes `Poller` (note: only updates items with `feed_mode == "LIVE"`).
- **SNS & Email Confirmation (`Topic`)**: Open the `AlertEmail` inbox and **confirm the AWS SNS email subscription** before testing RED alert emails.
- **Environment Variables**: Verify `TABLE_NAME`, `TOPIC_ARN`, `RISK_ENGINE_URL`, `RISK_ENGINE_KEY`, and `DEMO_KEY` are populated on both Lambda functions; update `RISK_ENGINE_URL` and `RISK_ENGINE_KEY` when switching from `mock` to Track 1.
- **API URL**: Copy stack output `ApiUrl` (`https://${Http}.execute-api.${AWS::Region}.amazonaws.com`) and share it (with `DEMO_KEY`) with the frontend team.
- **Cloud Logs**: Inspect CloudWatch Log Groups for `Api` and `Poller` for `"feed failed"`, `"risk engine failed"`, `"SNS publish failed"`, `"level mismatch"`, or unhandled `5xx` errors.

## 5. Open Questions for Track 1 (Real Risk Engine)

1. **Same `option_id` values returned**: `engine.call()` raises `ValueError("unknown option_id")` if `ranked_options` contains any `option_id` not present in `req["candidate_options"]`. Confirm Track 1 echoes only request `option_id`s (`OPT_A`, `OPT_B`, `OPT_C`).
2. **`p_miss` range (`0` to `1`)**: `engine.call()` enforces `0 <= res["p_miss"] <= 1` and `res["trip_id"] == req["trip_id"]`. Confirm `p_miss` is returned as a probability in `[0, 1]`, not `0`–`100`.
3. **RED / AMBER / GREEN thresholds**: `common.alert_level()` enforces `RED` if `p > 0.40`, `AMBER` if `p >= 0.15`, else `GREEN` (and overrides mismatched `alert_level` values with a `"level mismatch"` log). Confirm Track 1 uses the exact same cutoffs.
4. **`residual_buffer_minutes` definition**: In `mock_risk.py`, the fog cab scenario reports `-18` minutes (`("10:00", "CAB")` under `FOG_ON`), while simple arithmetic from the `api.py` seed assumptions (`06:10` + `95` min delay = `07:45` arrival + `15` min exit + `50` min cab = `08:50` vs `09:00` hard deadline, or with fog penalty) can yield `-15` under alternate assumptions. Clarify the exact definition and transfer penalty assumptions for `residual_buffer_minutes`.
5. **15-second timeout**: `engine.call()` sets `timeout=15` seconds on the HTTP `POST` request (inside a 29s Lambda timeout). Confirm Track 1 responds within 15 seconds including cold starts.
6. **Authentication method**: `engine.call()` sends `"x-api-key": RISK_ENGINE_KEY` with `"content-type": "application/json"`. Confirm `x-api-key` matches Track 1's auth mechanism.
7. **Which inputs Fog-Off removes**: When `include_fog_features` is `false`, `engine.build_request(trip, include_fog=False)` still includes `weather_feed` in the JSON payload and only sets `"include_fog_features": false`. Confirm which weather/fog features Track 1 drops when `include_fog_features` is `false`.

## 6. Known Issues

- **Reloading the Fog scenario sends a new email each time**: `POST /v1/demo/scenario` rebuilds the trip from `seed(scenario)` and preserves only `rev`, dropping `last_alert`. Because `trip.get("last_alert")` is `None`, `engine.run(trip)` treats every Fog reload as a fresh `RED` transition and publishes a new SNS alert email.
- **Fog-Off returns a server error if the real risk engine is unreachable**: In `backend/api.py`, when `include_fog_features` is `false`, `handler` calls `engine.call(engine.build_request(trip, include_fog=False))` directly instead of `engine.run(trip)`. Network/HTTP exceptions from an unreachable `RISK_ENGINE_URL` are not caught by `api.handler` (`ClientError`, `KeyError`, `ValueError`), resulting in an unhandled 500 error.

## 7. Not Verified Locally

- Cloud deployment (`sam validate --lint`, `sam build`, `sam deploy`)
- Live SNS email delivery and subscription confirmation
- Live frontend requests against deployed HTTP API Gateway + CORS
- Real Track 1 risk engine integration (`RISK_ENGINE_URL` != `mock`)

## 8. Planned Test Plans (Planned — Not Run)

> [!NOTE]
> The test plans below are derived from `backend/poller.py`, `backend/common.py`, `backend/engine.py`, and `backend/api.py`. They are **planned and not run**.

### 8.1 Visibility Parser & Fog Class Boundaries (`backend/poller.py`, `backend/common.py`) — Planned, Not Run

- **METAR regex (`poller.VIS`)**: `(?:KT|MPS)(?:\s+\d{3}V\d{3})?\s+(CAVOK|\d{4})(?:NDV)?(?=\s|$)`
  - Standard 4-digit visibility after `KT` or `MPS` wind (e.g. `08008KT 0120` → `120` m; `08008MPS 0450` → `450` m).
  - Variable wind direction before visibility (e.g. `24006KT 210V270 0180` → `180` m).
  - `NDV` suffix handling (e.g. `00000KT 0040NDV` → `40` m).
  - `CAVOK` and `9999` mapping → both convert to `10000` m (`NONE`).
  - Missing or unparseable visibility group (no `KT`/`MPS` prefix or no `CAVOK`/4-digit group) → raises `ValueError("no visibility group")`.
- **Fog class boundary table (`common.fog_class(m)`)**:
  - `None` → `UNKNOWN`
  - `0` and `49` (`m < 50`) → `VERY_DENSE`
  - `50` and `199` (`50 <= m < 200`) → `DENSE`
  - `200` and `499` (`200 <= m < 500`) → `MODERATE`
  - `500` and `999` (`500 <= m < 1000`) → `SHALLOW`
  - `1000` and `10000` (`m >= 1000`) → `NONE`

### 8.2 Alert State Machine Test Cases (`backend/common.py`, `backend/engine.py`) — Planned, Not Run

Thresholds (`common.alert_level(p)`): `RED` if `p > 0.40`, `AMBER` if `p >= 0.15`, else `GREEN`.

| Case | Input `p_miss` / Prior `last_alert` | Expected `trip["last_alert"]` & SNS Behavior |
| :--- | :--- | :--- |
| **GREEN** | `p_miss = 0.03` (or `0.1499`), any `last_alert` | `alert_level == "GREEN"`; resets `trip["last_alert"] = None`; no SNS publish |
| **AMBER** | `p_miss = 0.15` or `0.39` (`0.40` boundary), any `last_alert` | `alert_level == "AMBER"`; leaves `last_alert` unchanged; no SNS publish |
| **First RED** | `p_miss = 0.65`, `last_alert = None` | Sets `last_alert` (`p_miss`, `at`, `messages` for `en`/`hi`); saves trip first, then publishes `passenger["lang"]` alert to SNS |
| **Repeat RED** | `p_miss = 0.70`, `last_alert.p_miss = 0.65` (`diff = 0.05 < 0.15`) | Keeps existing `last_alert`; suppresses duplicate SNS publish |
| **Rise ≥ 0.15** | `p_miss = 0.65`, `last_alert.p_miss = 0.50` (`diff >= 0.15`) | Updates `last_alert` (`p_miss: 0.65`); saves trip and publishes new SNS alert |

### 8.3 Approval API Test Plan (`backend/api.py`, `POST /v1/trips/{id}/approve`) — Planned, Not Run

All requests below assume valid `x-demo-key` header on `POST /v1/trips/TRIP-LKO-DEL-BOM-001/approve`.

| Case | Request Payload | Expected Status & Response / Behavior |
| :--- | :--- | :--- |
| **`confirm` missing** | `{"evaluation_id": "<current_eval_id>", "option_id": "OPT_C"}` (or `"confirm": false`) | `400 {"error": "confirm must be true"}`; trip state and `audit_log` unchanged |
| **Stale `evaluation_id`** | `{"confirm": true, "evaluation_id": "stale-id-0000", "option_id": "OPT_C"}` | `409 {"error": "Options changed. Review them again."}` |
| **Option not offered** | `{"confirm": true, "evaluation_id": "<current_eval_id>", "option_id": "OPT_Z"}` (or an option absent from `evaluation.ranked_options`) | `409 {"error": "Options changed. Review them again."}` |
| **Double tap** | `{"confirm": true, "evaluation_id": "<approved_eval_id>", "option_id": "<approved_option_id>"}` (pair already in `trip["audit_log"]`) | `200 view(trip)` returned immediately; no duplicate `audit_log` entry and no re-evaluation |

- **No real booking note**: Even on a successful `200` approval, `approve()` only updates `legs` (`L2` transfer and `L3` flight) in DynamoDB, appends an `audit_log` record with `mock_rebooking` and `"note": "Mock only. Verify live fare and seats before any real booking."`, and re-runs `engine.run(trip)`. No real airline, rail, or payment booking is ever executed.
