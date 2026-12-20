# Fog Guardian Backend Handover (Track 2)

## What This Is
This is the **Track 2 backend** built on AWS **Lambda + API Gateway (HTTP API) + DynamoDB + SNS** (defined in `template.yaml` and `backend/`).
It connects to the **Track 1 risk model** using the `RiskEngineUrl` and `RiskEngineKey` deploy parameters (injected as `RISK_ENGINE_URL` and `RISK_ENGINE_KEY`). Until those are set, it defaults to the built-in mock engine (`RiskEngineUrl=mock`).

## Base URL & Keys
- **Base URL**: Given by the person who deploys. It is the `ApiUrl` output of `sam deploy`.
- **Keys**: The model URL, model key and DemoKey are sent privately. They are not in this repo.
- **CORS**: `AllowOrigins: *`, `AllowMethods: GET, POST`, `AllowHeaders: content-type, x-demo-key`.
- **Demo trip ID**: `TRIP-LKO-DEL-BOM-001`

## API Routes
All `POST` routes (except the internal mock endpoint `/mock/v1/risk/evaluate`) require the `x-demo-key` header matching the deployed `DemoKey`.

| Method | Path | Request Body | Response Fields (`200`) | Error Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/v1/trips/{id}` | None | `view(trip)` (see below) | `400` bad request, `404` trip not found, `409` trip changed |
| `POST` | `/v1/demo/scenario` | `{"scenario": "FOG"}` (or e.g. `"HEALTHY"`) | `view(trip)` for `TRIP-LKO-DEL-BOM-001` after evaluation | `400` bad request, `401` bad demo key, `409` trip changed |
| `POST` | `/v1/trips/{id}/evaluate` | `{}` or `{"include_fog_features": true}` | `view(trip)` after saving new evaluation | `400` bad request, `401` bad demo key, `404` trip not found, `409` trip changed |
| `POST` | `/v1/trips/{id}/evaluate` | `{"include_fog_features": false}` (Fog-Off preview) | Raw engine response (`trip_id`, `p_miss`, `alert_level`, `ranked_options`, etc.; not saved) | `400` bad request, `401` bad demo key, `404` trip not found, `500` if risk model unreachable |
| `POST` | `/v1/trips/{id}/approve` | `{"evaluation_id": "...", "option_id": "...", "confirm": true}` | `view(trip)` with updated legs (`L2`/`L3`), `audit_log`, and refreshed evaluation | `400` (`confirm must be true` / bad request), `401` bad demo key, `404` trip not found, `409` (`Options changed. Review them again.` or `Trip changed. Reload and retry.`) |
| `POST` | `/mock/v1/risk/evaluate` | Risk engine payload (`trip_id`, `include_fog_features`, `weather_feed`, `legs`, `candidate_options`) | `trip_id`, `p_miss`, `alert_level`, `confidence_label`, `residual_buffer_minutes`, `fog_features_used`, `reasons`, `ranked_options`, `data_freshness`, `calibration_metrics` | `400` bad request |

### `view(trip)` Response Fields
Returned by `GET /v1/trips/{id}`, `POST /v1/demo/scenario`, `POST /v1/trips/{id}/evaluate` (when `include_fog_features` is not `false`), and `POST /v1/trips/{id}/approve`:
- `trip_id`, `feed_mode`, `sim_now`, `rev`
- `passenger`: `{name, lang}`
- `weather_feed`: `{station_code, visibility_meters, imd_fog_class, observed_at, data_age_minutes, stale}` (`stale` is `true` when `data_age_minutes > 60`)
- `legs`: array of leg objects (`L1`, `L2`, `L3`), each with `data_age_minutes` and `stale` (`> 20`) when `observed_at` is set
- `candidate_options`: array of candidate options (`OPT_A`, `OPT_B`, `OPT_C`)
- `risk_status`: `"OK"` or `"UNAVAILABLE"`
- `evaluation`: `{trip_id, p_miss, alert_level, ranked_options, evaluation_id, evaluated_at, ...}` (present when an evaluation has succeeded)
- `audit_log`: list of approved actions (`evaluation_id`, `option_id`, `approved_at`, `mock_rebooking`, `note`)
- `last_alert` (optional): `{p_miss, at, messages}` when an SNS alert was triggered

## How the Frontend Should Read the Response
- **`risk_status`**: Check `risk_status` (`"OK"` or `"UNAVAILABLE"`). `"UNAVAILABLE"` means the risk model call failed or returned invalid data.
- **Alert levels** (`alert_level`):
  - `RED`: `p_miss` above `0.40` (`> 0.40`)
  - `AMBER`: `p_miss` from `0.15` to `0.40` (`0.15 <= p_miss <= 0.40`)
  - `GREEN`: `p_miss` below `0.15` (`< 0.15`)
- **`evaluation_id` and `option_id`**: Read `evaluation.evaluation_id` and each `option_id` from `evaluation.ranked_options`.
- **Approval (`POST /v1/trips/{id}/approve`)**:
  - Must send `"confirm": true`, the current `evaluation.evaluation_id`, and an `option_id` present in `evaluation.ranked_options`.
  - `409` means the evaluation options or trip changed (`Options changed. Review them again.` / `Trip changed. Reload and retry.`) — reload `GET /v1/trips/{id}` and have the user review again.
  - Repeating the exact same `(evaluation_id, option_id)` already in `audit_log` returns `200` with `view(trip)` (idempotent double-tap handling).

## Deploy & Model Connection Testing
- **How to deploy**: See `DEPLOY.md`.
- **How to test the model connection**:
  ```powershell
  python scripts\test_with_model.py
  ```
  (Needs `RISK_ENGINE_URL` and `RISK_ENGINE_KEY` set in the terminal.)

## Known Issues
- Reloading the Fog scenario (`POST /v1/demo/scenario` with `{"scenario": "FOG"}`) sends a new email each time.
- Fog-Off (`include_fog_features: false`) returns a server error (`500`) if the risk model is unreachable.

## Not Verified
- AWS deployment
- Live email
- Live frontend requests
