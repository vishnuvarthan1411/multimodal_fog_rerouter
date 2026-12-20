// Thin client for the Fog Guardian backend (API Gateway + Lambda).
// Contract: see HANDOVER.md in the backend repo.
//
// Config comes from Vite env vars (see .env.example):
//   VITE_API_URL   base URL of the deployed API (the `ApiUrl` output of `sam deploy`)
//   VITE_DEMO_KEY  the DemoKey, sent as the x-demo-key header on POST routes
//
// NOTE: the risk-model URL/key (RISK_ENGINE_URL / RISK_ENGINE_KEY) belong ONLY in the
// backend deploy. Anything prefixed VITE_ is bundled into the browser, so never put the
// model key here.

const BASE = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");
const DEMO_KEY = import.meta.env.VITE_DEMO_KEY || "";

export const TRIP_ID = "TRIP-LKO-DEL-BOM-001";
export const API_CONFIGURED = Boolean(BASE);

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status; // 0 = network/CORS failure
  }
}

async function request(method, path, body) {
  if (!BASE) {
    throw new ApiError("VITE_API_URL is not set. Copy .env.example to .env and fill it in.", 0);
  }

  const headers = {};
  if (method === "POST") {
    headers["content-type"] = "application/json";
    headers["x-demo-key"] = DEMO_KEY;
  }

  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
    });
  } catch {
    throw new ApiError("Cannot reach the backend (network error or CORS).", 0);
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON body, e.g. an API Gateway error page */
  }

  if (!res.ok) {
    const message = data?.error || data?.message || `Request failed (${res.status})`;
    throw new ApiError(message, res.status);
  }
  return data;
}

// GET the current trip state (404 if the demo trip has not been seeded yet).
export const getTrip = (id = TRIP_ID) => request("GET", `/v1/trips/${id}`);

// Reset the demo trip to a scenario. Backend accepts "FOG"; anything else seeds "HEALTHY".
export const setScenario = (scenario) => request("POST", "/v1/demo/scenario", { scenario });

// Re-run the risk model and save the result.
export const evaluate = (id = TRIP_ID) =>
  request("POST", `/v1/trips/${id}/evaluate`, { include_fog_features: true });

// Fog-Off preview: returns the RAW engine response (not a trip view) and is not saved.
export const evaluateWithoutFog = (id = TRIP_ID) =>
  request("POST", `/v1/trips/${id}/evaluate`, { include_fog_features: false });

// Approve one of the ranked options. The backend requires confirm: true and the CURRENT
// evaluation_id (409 "Options changed" if the evaluation moved on).
export const approve = (evaluationId, optionId, id = TRIP_ID) =>
  request("POST", `/v1/trips/${id}/approve`, {
    confirm: true,
    evaluation_id: evaluationId,
    option_id: optionId,
  });
