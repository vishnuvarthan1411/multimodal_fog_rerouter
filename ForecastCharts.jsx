import {
  ResponsiveContainer, AreaChart, Area, BarChart, Bar, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip,
} from "recharts";
import { LEVEL, hourLabel, pct, sortOptions } from "../format";

const tooltipStyle = {
  background: "#10243a",
  border: "1px solid #31536c",
  borderRadius: "8px",
  color: "#edf5ff",
  fontSize: "11px",
};

// Next ~12 hours of Open-Meteo visibility, from trip.forecast.hourly (only present on LIVE trips,
// written by the poller). Returns [] when the backend has no forecast.
function visibilitySeries(trip) {
  const hourly = trip?.forecast?.hourly;
  if (!hourly?.length) return [];
  const from = Date.now() - 60 * 60 * 1000;
  return hourly
    .filter((h) => h.visibility_meters != null && new Date(h.time).getTime() >= from)
    .slice(0, 12)
    .map((h) => ({ time: hourLabel(h.time), visibility: Math.round(h.visibility_meters / 100) / 10 }));
}

// Current plan + every candidate option, as returned by the risk model.
function optionSeries(trip) {
  const ev = trip?.evaluation;
  if (!ev) return [];
  return [
    { name: "Current plan", full: "Current plan", risk: pct(ev.p_miss), level: ev.alert_level },
    ...sortOptions(ev.ranked_options).map((o) => ({
      name: o.option_id.replace("OPT_", "Option "),
      full: o.label,
      risk: pct(o.p_miss),
      level: o.alert_level,
    })),
  ];
}

export default function ForecastCharts({ trip }) {
  const vis = visibilitySeries(trip);
  const options = optionSeries(trip);
  const visValues = vis.map((v) => v.visibility);

  return (
    <section className="forecast-grid">
      {/* VISIBILITY FORECAST */}
      <div className="panel forecast-card">
        <div className="panel-heading">
          <div>
            <div className="panel-kicker">WEATHER INTELLIGENCE</div>
            <h3>Visibility forecast</h3>
          </div>
          <span className="status-chip status-blue">{vis.length ? "Open-Meteo" : "No forecast feed"}</span>
        </div>

        <p className="chart-description">Hourly visibility forecast around the connecting airport.</p>

        <div className="chart-container">
          {vis.length ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={vis}>
                <defs>
                  <linearGradient id="visibilityGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#42b8ff" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="#42b8ff" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#29445d" strokeDasharray="3 5" vertical={false} />
                <XAxis dataKey="time" stroke="#8da6bd" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
                <YAxis stroke="#8da6bd" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} unit=" km" width={48} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => [`${v} km`, "Visibility"]} />
                <Area type="monotone" dataKey="visibility" stroke="#42b8ff" strokeWidth={3}
                  fill="url(#visibilityGradient)" activeDot={{ r: 5 }} animationDuration={700} />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="chart-empty">
              The backend only attaches an hourly forecast to LIVE trips. This demo trip is a
              scenario, so there is no forecast to plot.
            </div>
          )}
        </div>

        <div className="chart-footer">
          <span>Visibility range</span>
          <strong>{vis.length ? `${Math.min(...visValues)} – ${Math.max(...visValues)} km` : "—"}</strong>
        </div>
      </div>

      {/* MISS RISK BY OPTION */}
      <div className="panel forecast-card">
        <div className="panel-heading">
          <div>
            <div className="panel-kicker">RISK MODEL OUTPUT</div>
            <h3>Miss risk by option</h3>
          </div>
          <span className="status-chip status-orange">{trip?.evaluation?.fog_features_used ? "Fog-aware" : "Model"}</span>
        </div>

        <p className="chart-description">Chance of missing the flight under each option.</p>

        <div className="chart-container">
          {options.length ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={options}>
                <CartesianGrid stroke="#29445d" strokeDasharray="3 5" vertical={false} />
                <XAxis dataKey="name" stroke="#8da6bd" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
                <YAxis domain={[0, 100]} stroke="#8da6bd" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} unit="%" width={35} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  cursor={{ fill: "rgba(255,255,255,0.04)" }}
                  formatter={(v, _n, item) => [`${v}%`, item?.payload?.full || "Miss risk"]}
                />
                <Bar dataKey="risk" radius={[6, 6, 0, 0]} animationDuration={700}>
                  {options.map((o) => (
                    <Cell key={o.name} fill={LEVEL[o.level]?.color || "#65c7ff"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="chart-empty">Waiting for the risk model.</div>
          )}
        </div>

        <div className="chart-footer">
          <span>Current plan</span>
          <strong className="risk-highlight">{trip?.evaluation ? `${pct(trip.evaluation.p_miss)}%` : "—"}</strong>
        </div>
      </div>
    </section>
  );
}
