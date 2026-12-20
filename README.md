# Multimodal Fog Rerouter
# Fog Guardian — Multimodal Fog Rerouter

Dense winter fog across North India regularly breaks train-to-flight connections, and passengers usually find out too late. **Fog Guardian** watches fog and a delayed inbound train together, estimates the chance of missing the flight, warns the passenger early, and ranks safer reroutes they can approve in one tap.

**Live demo:** https://fog-guardian-web.amplify.app/
**Demo video:** [TODO: add Google Drive / YouTube link]

> This is a hackathon prototype. Train and flight status come from a **demo scenario**, not live rail or airline feeds. Rebooking is **simulated**: no ticket is bought, changed or cancelled.

## Demo scenario

Trip `TRIP-LKO-DEL-BOM-001`: Lucknow → Delhi → Mumbai. The inbound train is about 95 minutes late, bag drop at Delhi closes at 09:00 for the 10:00 flight, and Delhi airport (VIDP) reports dense fog.

| Option | What it means |
|---|---|
| Current plan | Keep the 10:00 flight, take a cab |
| `OPT_A` | Keep the 10:00 flight, switch to Metro |
| `OPT_B` | Move to the 12:30 flight, take a cab |
| `OPT_C` | Move to the 12:30 flight, take Metro |

With the real risk model, the Fog scenario gives roughly **66.7% (RED)** for the current plan and about **3.4%** for `OPT_C`. A read-only "without fog data" comparison gives about **46.7%**. Clear weather gives about **1%**.

## How it works

```
React app (AWS Amplify)
        │  HTTPS, x-demo-key header on POST
        ▼
API Gateway (HTTP API) ──► API Lambda (api.py) ──► DynamoDB (trips, evaluations, audit log)
                                  │
                                  ├──► engine.py ──► Track 1 risk model (separate API, x-api-key)
                                  └──► Amazon SNS ──► alert email

EventBridge (every 5 min) ──► Poller Lambda (poller.py): METAR + Open-Meteo weather
```

- **Weather:** METAR from aviationweather.gov (visibility read from the raw report) and hourly visibility forecasts from Open-Meteo, for Delhi IGI (VIDP).
- **Risk model (Track 1):** receives the trip, weather and candidate options, and returns `p_miss` (0 to 1) and a score for each option. The backend checks the reply and recalculates the alert level itself.
- **Mock engine:** with `RiskEngineUrl=mock`, `backend/mock_risk.py` returns fixed demo values. It is a lookup table, not machine learning.

### Alert levels

| `p_miss` | Level | Behaviour |
|---|---|---|
| below 0.15 | GREEN | Dashboard only; alert memory is cleared |
| 0.15 to 0.40 | AMBER | Alternatives shown; no push |
| above 0.40 | RED | Email on first RED, then again only if risk rises by 15 percentage points or more |

### Safety behaviour

- If the risk model fails, the result is marked `UNAVAILABLE`. The backend never silently falls back to mock numbers.
- Weather older than 60 minutes and train readings older than 20 minutes are flagged as stale.
- Approval needs `confirm: true` and the current `evaluation_id`. A stale choice returns `409`, and a double tap does not create a second audit entry.

## API

All `POST` routes (except the mock engine endpoint) need the header `x-demo-key`.

| Method | Path | Body | Purpose |
|---|---|---|---|
| GET | `/v1/trips/{id}` | none | Trip state, latest evaluation, data ages |
| POST | `/v1/demo/scenario` | `{"scenario": "FOG"}` or `"HEALTHY"` | Reset and evaluate the demo trip |
| POST | `/v1/trips/{id}/evaluate` | `{"include_fog_features": true}` | Evaluate and save |
| POST | `/v1/trips/{id}/evaluate` | `{"include_fog_features": false}` | Fog-Off preview; not saved, no alert |
| POST | `/v1/trips/{id}/approve` | `{"option_id", "evaluation_id", "confirm": true}` | Approve an offered option (simulated) |
| POST | `/mock/v1/risk/evaluate` | risk-engine request | Scripted engine response |

Full request and response details: see [`HANDOVER.md`](HANDOVER.md).

## Repository layout

```
backend/            Lambda code: api.py, poller.py, engine.py, common.py, mock_risk.py
tests/              Unit tests for the mock risk engine
scripts/            test_with_model.py (checks the backend against the real model)
template.yaml       AWS SAM template (Lambda, API Gateway, DynamoDB, EventBridge, SNS)
DEPLOY.md           How to deploy to AWS
HANDOVER.md         API reference for the frontend
README-local.md     Local test results, Track 1 questions, AWS task list
frontend/           [TODO: React app, if kept in this repository]
```

Backend and frontend work may live on separate branches until they are merged.

## Run the tests locally

Python 3.13 is the target runtime.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements-local.txt
python -m pytest tests -q
```

These tests need no AWS account. To check the backend against the real model, set the model address and key in your terminal (never in a file) and run:

```powershell
$env:RISK_ENGINE_URL = "<model url>"
$env:RISK_ENGINE_KEY = "<model key>"
python scripts\test_with_model.py
```

## Deploy

Requires an AWS account, AWS CLI and SAM CLI. See [`DEPLOY.md`](DEPLOY.md). In short: `sam validate --lint`, `sam build`, `sam deploy --guided`, then confirm the SNS subscription email.

## Secrets

This repository is public. **Never commit** the model URL or key, the `DemoKey`, AWS credentials, `.env` or `samconfig.toml`. Pass them as deploy parameters or terminal environment variables.

## Known limitations

- Train and flight status are demo data; live rail and airline feeds are not connected.
- Rebooking is simulated only.
- Reloading the Fog scenario sends another alert email.
- The Fog-Off preview returns a server error if the risk model cannot be reached.
- Scenario timestamps age over time, so reload the scenario before a demo.
- Alert emails use the passenger's language only; the Hindi text is stored but not sent in the same email.
- Not yet verified end to end: SMS alerts, and load or abuse limits on the model API.

## Team

| Role | Name |
|---|---|
| Track 1: risk model and AWS | [TODO] |
| Track 2: backend and integration | [TODO] |
| Frontend | [TODO] |

## License

[TODO: choose a license, for example MIT]
