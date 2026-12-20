// Display helpers. All times from the backend are ISO strings with +05:30 (IST).

const IST = "Asia/Kolkata";

export const fmtTime = (iso) =>
  iso
    ? new Date(iso)
        .toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: IST })
        .toUpperCase()
    : "—";

export const fmtDay = (iso) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: IST }) : "—";

export const fmtDayLong = (iso) =>
  iso
    ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: IST })
    : "—";

export const hourLabel = (iso) =>
  new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: IST });

export const greeting = (iso) => {
  const h = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: IST }).format(
      iso ? new Date(iso) : new Date()
    )
  );
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

export const addMinutes = (iso, minutes) => new Date(new Date(iso).getTime() + minutes * 60000).toISOString();

// 120 -> "120 m", 3000 -> "3 km", 8500 -> "8.5 km"
export const fmtVis = (m) => {
  if (m == null) return "—";
  if (m < 1000) return `${Math.round(m)} m`;
  const km = m / 1000;
  return `${Number.isInteger(km) ? km : km.toFixed(1)} km`;
};

// p_miss is 0..1 in the backend; the UI shows whole percent.
export const pct = (p) => Math.round((p ?? 0) * 100);

export const fmtMinutes = (n) => (n == null ? "—" : `${n < 0 ? "−" : ""}${Math.abs(n)} min`);

export const FOG_LABEL = {
  VERY_DENSE: "Very dense fog",
  DENSE: "Dense fog",
  MODERATE: "Moderate fog",
  SHALLOW: "Shallow fog",
  NONE: "No fog",
  UNKNOWN: "Unknown",
};

// Backend alert_level -> UI wording / CSS class / colour.
export const LEVEL = {
  RED: { status: "High risk", tone: "risk-high", color: "#ff8277", chip: "status-orange" },
  AMBER: { status: "Moderate risk", tone: "risk-medium", color: "#ffc36c", chip: "status-orange" },
  GREEN: { status: "Low risk", tone: "risk-low", color: "#53d7bd", chip: "status-blue" },
};

// ranked_options is NOT guaranteed to be sorted (the mock returns A, B, C order).
// Lowest miss-risk first; on a tie prefer the option that needs no rebooking.
export const sortOptions = (options = []) =>
  [...options].sort(
    (a, b) => a.p_miss - b.p_miss || Number(a.requires_rebooking) - Number(b.requires_rebooking)
  );

const CITY = { LKO: "Lucknow", DEL: "Delhi", BOM: "Mumbai", MAA: "Chennai", BLR: "Bengaluru", CCU: "Kolkata" };

// "TRIP-LKO-DEL-BOM-001" -> { origin: "LKO", hub: "DEL", dest: "BOM", ... }
export const parseRoute = (tripId = "") => {
  const [, origin = "???", hub = "???", dest = "???"] = tripId.split("-");
  return {
    origin,
    hub,
    dest,
    originCity: CITY[origin] || origin,
    hubCity: CITY[hub] || hub,
    destCity: CITY[dest] || dest,
  };
};

export const findLeg = (trip, id) => trip?.legs?.find((l) => l.leg_id === id);
