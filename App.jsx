import { useCallback, useEffect, useRef, useState } from "react";
import {
  LayoutDashboard, Plane, CloudFog, Bell, Settings, Search,
  MapPin, ArrowUpRight, ShieldCheck, Clock3, Eye, Wind,
  Sparkles, ChevronRight, Activity, Menu, X, Zap,
  CheckCircle2, CalendarDays, Navigation, Sun, ArrowRight,
  CircleHelp, TrainFront, TriangleAlert, RefreshCw, Loader,
} from "lucide-react";
import JourneyMap from "./components/JourneyMap";
import ForecastCharts from "./components/ForecastCharts";
import { API_CONFIGURED, approve, evaluate, evaluateWithoutFog, getTrip, setScenario } from "./api";
import {
  FOG_LABEL, LEVEL, addMinutes, findLeg, fmtDay, fmtDayLong, fmtMinutes, fmtTime,
  fmtVis, greeting, parseRoute, pct, sortOptions,
} from "./format";

const REFRESH_MS = 30000;

// Backend accepts "FOG"; anything else seeds the healthy scenario.
const SCENARIOS = [
  { key: "FOG", label: "Dense fog", dot: "dense" },
  { key: "HEALTHY", label: "Clear weather", dot: "clear" },
];

const navItems = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "My journey", icon: Plane },
  { label: "Weather insights", icon: CloudFog },
  { label: "Alerts", icon: Bell },
];

function MetricCard({ icon: Icon, label, value, note, tone }) {
  return (
    <div className="metric-card">
      <div className={`metric-icon ${tone}`}>
        <Icon size={19} />
      </div>
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
      <div className="metric-note">{note}</div>
    </div>
  );
}

function Stop({ icon: Icon = Plane, code, city, time, date, active }) {
  return (
    <div className="airport">
      <div className={`airport-marker ${active ? "active" : ""}`}>
        <Icon size={15} />
      </div>
      <div className="airport-info">
        <div className="airport-code">{code}</div>
        <div className="airport-city">{city}</div>
      </div>
      <div className="airport-time">
        <strong>{time}</strong>
        <span>{date}</span>
      </div>
    </div>
  );
}

// Alerts shown under the bell, built only from what the backend sent.
function buildNotifications(trip) {
  if (!trip) return [];
  const list = [];
  const lang = trip.passenger?.lang || "en";
  if (trip.last_alert) {
    const msgs = trip.last_alert.messages || {};
    list.push({ id: "alert", dot: "", text: msgs[lang] || msgs.en || `High risk (${pct(trip.last_alert.p_miss)}%)` });
  }
  if (trip.risk_status === "UNAVAILABLE") {
    list.push({ id: "risk", dot: "", text: "Risk model is unavailable. Showing the last known result." });
  }
  if (trip.weather_feed?.stale) {
    list.push({ id: "wx", dot: "blue-dot", text: `Weather reading is ${trip.weather_feed.data_age_minutes} min old.` });
  }
  const train = findLeg(trip, "L1");
  if (train?.stale) {
    list.push({ id: "train", dot: "blue-dot", text: `Train status is ${train.data_age_minutes} min old.` });
  }
  const last = trip.audit_log?.[trip.audit_log.length - 1];
  if (last) {
    const label = trip.candidate_options?.find((o) => o.option_id === last.option_id)?.label || last.option_id;
    list.push({ id: "approved", dot: "blue-dot", text: `You approved: ${label} (mock only).` });
  }
  return list;
}

export default function App() {
  const [trip, setTrip] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [fogOff, setFogOff] = useState(null);
  const [pendingOption, setPendingOption] = useState(null);

  const [activeNav, setActiveNav] = useState("Overview");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showAlternatives, setShowAlternatives] = useState(true);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const busyRef = useRef(false);

  const load = useCallback(async () => {
    try {
      let data;
      try {
        data = await getTrip();
      } catch (e) {
        if (e.status !== 404) throw e;
        data = await setScenario("HEALTHY"); // first run: demo trip not seeded yet
      }
      setTrip(data);
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(() => {
      if (!busyRef.current) load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  // Runs one backend action with a shared busy/error wrapper.
  const act = async (fn) => {
    busyRef.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      setError(null);
    } catch (e) {
      if (e.status === 409) await load(); // options/trip changed: pull the fresh state first
      setError(e.message); // ...then show why (load() clears any earlier error)
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const chooseScenario = (key) =>
    act(async () => {
      setTrip(await setScenario(key));
      setFogOff(null);
      setPendingOption(null);
    });

  const rerun = () =>
    act(async () => {
      setTrip(await evaluate());
      setFogOff(null);
    });

  const compareWithoutFog = () =>
    act(async () => {
      setFogOff(await evaluateWithoutFog());
    });

  const confirmApprove = (optionId) =>
    act(async () => {
      const ev = trip.evaluation;
      try {
        setTrip(await approve(ev.evaluation_id, optionId));
        setNotice("Option approved. This is a mock rebooking. Verify live fares and seats before booking for real.");
        setPendingOption(null);
        setFogOff(null);
      } catch (e) {
        setPendingOption(null);
        if (e.status === 409) e.message = "The options changed while you were reviewing. Please review them again.";
        throw e;
      }
    });

  // ---------- derived view data ----------
  const ev = trip?.evaluation;
  const wx = trip?.weather_feed;
  const train = findLeg(trip, "L1");
  const transfer = findLeg(trip, "L2");
  const flight = findLeg(trip, "L3");
  const route = parseRoute(trip?.trip_id);
  const level = ev ? LEVEL[ev.alert_level] : null;
  const risk = ev ? pct(ev.p_miss) : null;
  const options = sortOptions(ev?.ranked_options);
  const best = options[0];
  const activeScenario = wx ? (wx.imd_fog_class === "NONE" ? "HEALTHY" : "FOG") : null;
  const notifications = buildNotifications(trip);

  const trainExpected = train ? addMinutes(train.scheduled_arrival, train.reported_delay_minutes || 0) : null;
  const transferMinutes = transfer ? (transfer.base_transfer_minutes || 0) + (transfer.station_exit_minutes || 0) : null;

  let recommendation = "Waiting for the risk model";
  if (ev) {
    if (ev.alert_level === "GREEN") recommendation = "Your connection looks comfortable. No change needed.";
    else if (best && best.p_miss < ev.p_miss)
      recommendation = `${best.label} (${pct(best.p_miss)}% miss risk)`;
    else recommendation = "No safer option available. Keep monitoring.";
  }

  const navigateTo = (label) => {
    setActiveNav(label);
    setMobileOpen(false);

    if (label === "Alerts") {
      setShowNotifications((previous) => !previous);
      return;
    }
    setShowNotifications(false);

    const targets = { Overview: "overview", "My journey": "journey", "Weather insights": "weather" };
    const target = targets[label];
    if (target) document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="app-shell">
      {mobileOpen && (
        <button className="mobile-backdrop" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />
      )}

      {/* SIDEBAR */}
      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">
            <Navigation size={21} />
          </div>
          <div>
            <div className="brand-name">
              fog<span>guardian</span>
            </div>
            <div className="brand-caption">TRAVEL INTELLIGENCE</div>
          </div>
          <button className="icon-button mobile-close" aria-label="Close menu" onClick={() => setMobileOpen(false)}>
            <X size={19} />
          </button>
        </div>

        <div className="workspace-label">WORKSPACE</div>

        <nav className="nav-list">
          {navItems.map(({ label, icon: Icon }) => (
            <button
              key={label}
              className={`nav-item ${activeNav === label ? "nav-active" : ""}`}
              onClick={() => navigateTo(label)}
            >
              <Icon size={18} />
              <span>{label}</span>
              {label === "Alerts" && notifications.length > 0 && (
                <span className="nav-count">{notifications.length}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="help-card">
            <div className="help-icon">
              <CircleHelp size={18} />
            </div>
            <strong>Need a hand?</strong>
            <p>Learn how Fog Guardian protects your journey.</p>
            <button onClick={() => setShowHelp((previous) => !previous)}>
              {showHelp ? "Close help" : "Visit help centre"}
              <ArrowUpRight size={14} />
            </button>
            {showHelp && (
              <p className="help-message">
                Fog Guardian reads live trip, weather and risk-model data from its backend. Pick a
                weather scenario to see how connection risk and your options change.
              </p>
            )}
          </div>

          <div className="profile-row">
            <div className="avatar">FG</div>
            <div className="profile-copy">
              <strong>{trip?.passenger?.name || "Travel workspace"}</strong>
              <span>Demo account</span>
            </div>
            <Settings size={17} className="profile-settings" />
          </div>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-button mobile-menu" aria-label="Open menu" onClick={() => setMobileOpen(true)}>
              <Menu size={21} />
            </button>
            <div className="breadcrumb">
              Workspace <ChevronRight size={14} />
              <strong>{activeNav}</strong>
            </div>
          </div>

          <div className="topbar-actions">
            <div className="search-box">
              <Search size={16} />
              <span>Search anything</span>
            </div>

            <button
              className="icon-button notification-button"
              aria-label="Notifications"
              onClick={() => setShowNotifications((previous) => !previous)}
            >
              <Bell size={19} />
              {notifications.length > 0 && <i />}
            </button>

            <div className="top-avatar">FG</div>

            {showNotifications && (
              <div className="notification-popover">
                <strong>Notifications</strong>
                {notifications.length === 0 && <p>No alerts right now.</p>}
                {notifications.map((n) => (
                  <p key={n.id}>
                    <span className={`notification-dot ${n.dot}`} />
                    {n.text}
                  </p>
                ))}
              </div>
            )}
          </div>
        </header>

        <div className="page-content">
          {/* STATUS BANNERS */}
          {error && (
            <div className="banner banner-error" role="alert">
              <TriangleAlert size={16} />
              <span>{error}</span>
              <button onClick={load}>Retry</button>
            </div>
          )}
          {!error && trip?.risk_status === "UNAVAILABLE" && (
            <div className="banner banner-warn" role="status">
              <TriangleAlert size={16} />
              <span>The risk model could not be reached. {ev ? "Showing the last known evaluation." : "No evaluation yet."}</span>
              <button onClick={rerun} disabled={busy}>Try again</button>
            </div>
          )}
          {notice && (
            <div className="banner banner-ok" role="status">
              <CheckCircle2 size={16} />
              <span>{notice}</span>
              <button onClick={() => setNotice(null)}>Dismiss</button>
            </div>
          )}

          {!trip ? (
            <div className="panel state-panel">
              {loading ? (
                <>
                  <Loader size={22} className="spin" />
                  <p>Loading your trip…</p>
                </>
              ) : (
                <>
                  <TriangleAlert size={22} />
                  <p>
                    {API_CONFIGURED
                      ? "Could not load your trip from the backend."
                      : "The backend URL is not configured. Copy .env.example to .env, set VITE_API_URL and VITE_DEMO_KEY, then restart npm run dev."}
                  </p>
                  <button className="hero-button" onClick={load}>Try again</button>
                </>
              )}
            </div>
          ) : (
            <>
              {/* WELCOME */}
              <section className="welcome-row" id="overview">
                <div>
                  <div className="eyebrow">
                    <span className="live-dot" />
                    YOUR TRAVEL COMMAND CENTRE
                  </div>
                  <h1>
                    {greeting(trip.sim_now)}, {trip.passenger?.name?.split(" ")[0] || "traveller"} <span>✦</span>
                  </h1>
                  <p className="welcome-subtitle">Stay ahead of the weather. Make every connection count.</p>
                </div>

                <div className="date-pill">
                  <CalendarDays size={16} />
                  {fmtDayLong(trip.sim_now)}
                </div>
              </section>

              {/* HERO BANNER */}
              <section className="hero-banner">
                <div className="hero-content">
                  <div className="hero-tag">
                    <Sparkles size={14} />
                    SMART JOURNEY MONITORING
                  </div>
                  <h2>
                    Your journey,<br />
                    one step ahead.
                  </h2>
                  <p>
                    Fog Guardian helps you understand weather risks around your connections, so you can
                    travel with more confidence.
                  </p>
                  <button className="hero-button" onClick={() => navigateTo("My journey")}>
                    Explore my journey
                    <ArrowRight size={16} />
                  </button>
                </div>

                <div className="hero-art" aria-hidden="true">
                  <div className="hero-orbit orbit-one" />
                  <div className="hero-orbit orbit-two" />
                  <div className="hero-sun"><Sun size={34} /></div>
                  <div className="hero-cloud cloud-one" />
                  <div className="hero-cloud cloud-two" />
                  <div className="hero-plane"><Plane size={42} /></div>
                  <div className="hero-art-label">
                    <span />
                    WEATHER-AWARE TRAVEL
                  </div>
                </div>

                <div className="hero-decoration hero-decoration-one" />
                <div className="hero-decoration hero-decoration-two" />
              </section>

              {/* JOURNEY HEADING */}
              <section className="section-heading">
                <div>
                  <h2>Journey at a glance</h2>
                  <p>Here's what is happening with your upcoming trip.</p>
                </div>
                <button className="text-link" onClick={() => navigateTo("My journey")}>
                  View journey details
                  <ArrowUpRight size={15} />
                </button>
              </section>

              {/* METRICS */}
              <section className="metrics-grid">
                <MetricCard
                  icon={Plane}
                  label="FLIGHT ROUTE"
                  value={`${route.hub} → ${route.dest}`}
                  note={`Train from ${route.originCity} · ${fmtDay(flight?.scheduled_departure)}`}
                  tone="orange"
                />
                <MetricCard
                  icon={Eye}
                  label="VISIBILITY"
                  value={fmtVis(wx?.visibility_meters)}
                  note={`${wx?.station_code || ""} · ${FOG_LABEL[wx?.imd_fog_class] || "—"}`}
                  tone="blue"
                />
                <MetricCard
                  icon={Activity}
                  label="CONNECTION RISK"
                  value={ev ? `${risk}%` : "—"}
                  note={level?.status || "No evaluation yet"}
                  tone="purple"
                />
                <MetricCard
                  icon={Clock3}
                  label="BUFFER TIME"
                  value={fmtMinutes(ev?.residual_buffer_minutes)}
                  note="Residual buffer · model estimate"
                  tone="green"
                />
              </section>

              {/* JOURNEY AND RISK */}
              <section className="content-grid">
                <div className="panel journey-panel" id="journey">
                  <div className="panel-heading">
                    <div>
                      <div className="panel-kicker">UPCOMING TRIP</div>
                      <h3>Your journey timeline</h3>
                    </div>
                    <span className="status-chip status-blue">
                      {trip.feed_mode === "LIVE" ? "Live trip" : "Demo itinerary"}
                    </span>
                  </div>

                  <div className="journey-route-label">
                    <span>{route.originCity.toUpperCase()}</span>
                    <span className="route-line"><Plane size={15} /></span>
                    <span>{route.destCity.toUpperCase()}</span>
                  </div>

                  <div className="airport-list">
                    <Stop
                      icon={TrainFront}
                      code={`TRAIN · ${route.originCity} → ${route.hubCity}`}
                      city={
                        train?.reported_delay_minutes
                          ? `Running ${train.reported_delay_minutes} min late (scheduled ${fmtTime(train.scheduled_arrival)})`
                          : "Running on time"
                      }
                      time={fmtTime(trainExpected)}
                      date={`${fmtDay(trainExpected)} · Arrival`}
                      active
                    />

                    <div className="connection-line">
                      <span />
                      <div>
                        <Clock3 size={13} />
                        {transfer?.mode ? transfer.mode[0] + transfer.mode.slice(1).toLowerCase() : "Transfer"} · about {transferMinutes} min to {route.hub}
                      </div>
                    </div>

                    <Stop
                      code={`${route.hub} → ${route.dest}`}
                      city={`Bag drop closes ${fmtTime(flight?.hard_deadline)}`}
                      time={fmtTime(flight?.scheduled_departure)}
                      date={`${fmtDay(flight?.scheduled_departure)} · Departure`}
                    />
                  </div>

                  <div className="journey-footer">
                    <div>
                      <span className="small-label">TRAVEL DATE</span>
                      <strong>{fmtDayLong(flight?.scheduled_departure)}</strong>
                    </div>
                    <div>
                      <span className="small-label">TRAIN DATA</span>
                      <strong className="flight-status">
                        <span />
                        {train?.stale ? `Stale (${train.data_age_minutes} min old)` : `Fresh (${train?.data_age_minutes ?? "—"} min old)`}
                      </strong>
                    </div>
                  </div>
                </div>

                {/* CONNECTION RISK */}
                <div className="panel risk-panel">
                  <div className="panel-heading">
                    <div>
                      <div className="panel-kicker">WEATHER INTELLIGENCE</div>
                      <h3>Connection risk</h3>
                    </div>
                    <div className="risk-icon"><ShieldCheck size={19} /></div>
                  </div>

                  {ev ? (
                    <>
                      <div className={`risk-summary ${level.tone}`}>
                        <div className="risk-number">{risk}<span>%</span></div>
                        <div>
                          <strong>{level.status}</strong>
                          <p>
                            Chance of missing your {fmtTime(flight?.scheduled_departure)} flight
                            {ev.confidence_label ? ` · ${ev.confidence_label.toLowerCase()} confidence` : ""}.
                          </p>
                        </div>
                      </div>

                      <div className="risk-meter">
                        <div className="risk-meter-track">
                          <div className="risk-meter-fill" style={{ width: `${risk}%` }} />
                        </div>
                        <div className="risk-meter-labels">
                          <span>Low</span>
                          <span>Moderate</span>
                          <span>High</span>
                        </div>
                      </div>

                      <div className="risk-detail">
                        <div className="risk-detail-icon"><CloudFog size={17} /></div>
                        <div>
                          <strong>Why this score</strong>
                          <ul className="reason-list">
                            {(ev.reasons || []).map((r) => <li key={r}>{r}</li>)}
                          </ul>
                        </div>
                      </div>

                      <div className="risk-detail">
                        <div className="risk-detail-icon blue-detail"><Wind size={17} /></div>
                        <div>
                          <strong>{fogOff ? "Without fog data" : "Data freshness"}</strong>
                          <span>
                            {fogOff
                              ? `${pct(fogOff.p_miss)}% miss risk (${fogOff.alert_level}) vs ${risk}% with fog data`
                              : `Train ${ev.data_freshness?.train_data_age_min ?? "—"} min · Weather ${ev.data_freshness?.fog_data_age_min ?? "—"} min old`}
                          </span>
                        </div>
                      </div>
                    </>
                  ) : (
                    <p className="disclaimer">No risk evaluation available yet.</p>
                  )}
                </div>
              </section>

              {/* INTERACTIVE JOURNEY MAP */}
              <section className="panel map-panel">
                <div className="panel-heading">
                  <div>
                    <div className="panel-kicker">ROUTE VISUALISATION</div>
                    <h3>Your journey on the map</h3>
                  </div>
                  <span className="status-chip status-blue">Interactive map</span>
                </div>
                <p className="map-description">
                  Train and flight legs for your trip. The connection point is coloured by current risk.
                </p>
                <JourneyMap trip={trip} />
                <ForecastCharts trip={trip} />
              </section>

              {/* WEATHER AND SIMULATOR */}
              <section className="content-grid lower-grid">
                {/* WEATHER */}
                <div className="panel weather-panel" id="weather">
                  <div className="panel-heading">
                    <div>
                      <div className="panel-kicker">{trip.feed_mode === "LIVE" ? "LIVE METAR" : "SCENARIO DATA"}</div>
                      <h3>Weather conditions</h3>
                    </div>
                    <span className={`status-chip ${wx?.stale ? "status-orange" : "status-blue"}`}>
                      {wx?.stale ? "Stale reading" : "Fresh reading"}
                    </span>
                  </div>

                  <div className="weather-visual">
                    <div className="weather-location">
                      <div className="weather-pin"><MapPin size={16} /></div>
                      <div>
                        <strong>{route.hubCity} · {wx?.station_code}</strong>
                        <span>Connecting airport</span>
                      </div>
                    </div>

                    <div className="weather-cloud-art">
                      {wx?.imd_fog_class === "NONE" ? <Sun size={54} /> : <CloudFog size={62} />}
                    </div>

                    <div className="weather-reading">
                      <strong>{fmtVis(wx?.visibility_meters)}</strong>
                      <span>{FOG_LABEL[wx?.imd_fog_class] || "—"}</span>
                    </div>

                    <div className="weather-bottom">
                      <span><Eye size={14} />Visibility</span>
                      <span><Clock3 size={14} />Observed {wx?.data_age_minutes ?? "—"} min ago</span>
                    </div>
                  </div>

                  <p className="disclaimer">
                    {trip.feed_mode === "LIVE"
                      ? "Live METAR reading for VIDP, refreshed by the backend every 5 minutes."
                      : "Scenario data served by the backend. Live METAR readings apply to LIVE trips only."}
                  </p>
                </div>

                {/* SCENARIO SIMULATOR */}
                <div className="panel simulator-panel">
                  <div className="panel-heading">
                    <div>
                      <div className="panel-kicker">INTERACTIVE DEMO</div>
                      <h3>Try a weather scenario</h3>
                    </div>
                    <div className="simulator-icon"><Zap size={18} /></div>
                  </div>

                  <p className="simulator-description">
                    Switching scenario resets the demo trip and asks the risk model for a fresh evaluation.
                  </p>

                  <div className="scenario-options">
                    {SCENARIOS.map((item) => (
                      <button
                        key={item.key}
                        className={`scenario-option ${activeScenario === item.key ? "scenario-selected" : ""}`}
                        onClick={() => chooseScenario(item.key)}
                        disabled={busy}
                      >
                        <span className={`scenario-dot ${item.dot}`} />
                        {item.label}
                        {activeScenario === item.key && <CheckCircle2 size={16} />}
                      </button>
                    ))}
                  </div>

                  <div className="recommendation">
                    <div className="recommendation-icon"><Sparkles size={17} /></div>
                    <div>
                      <span>FOG GUARDIAN SUGGESTS</span>
                      <strong>{recommendation}</strong>
                    </div>
                  </div>

                  <div className="action-row">
                    <button className="mini-button" onClick={rerun} disabled={busy}>
                      <RefreshCw size={13} className={busy ? "spin" : ""} />
                      Re-run model
                    </button>
                    <button className="mini-button" onClick={compareWithoutFog} disabled={busy || !ev}>
                      <CloudFog size={13} />
                      Compare without fog data
                    </button>
                  </div>

                  <button className="alternatives-button" onClick={() => setShowAlternatives((previous) => !previous)}>
                    {showAlternatives ? "Hide alternatives" : "Review alternatives"}
                    <ArrowUpRight size={15} />
                  </button>

                  {showAlternatives && (
                    <div className="options-list">
                      {options.length === 0 && <p className="option-empty">No alternatives available.</p>}

                      {options.map((o) => {
                        const lv = LEVEL[o.alert_level];
                        const isBest = o.option_id === best?.option_id && ev?.alert_level !== "GREEN";
                        return (
                          <div key={o.option_id} className={`option-row ${isBest ? "option-best" : ""}`}>
                            <div className="option-main">
                              <strong>{o.label}</strong>
                              <span>
                                {pct(o.p_miss)}% miss risk · {lv?.status || o.alert_level}
                                {o.requires_rebooking ? " · needs rebooking" : " · no rebooking"}
                                {isBest ? " · best" : ""}
                              </span>
                            </div>

                            {pendingOption === o.option_id ? (
                              <div className="option-actions">
                                <button className="mini-button mini-primary" onClick={() => confirmApprove(o.option_id)} disabled={busy}>
                                  Confirm
                                </button>
                                <button className="mini-button" onClick={() => setPendingOption(null)} disabled={busy}>
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button className="mini-button" onClick={() => setPendingOption(o.option_id)} disabled={busy}>
                                Choose
                              </button>
                            )}
                          </div>
                        );
                      })}

                      {pendingOption && (
                        <p className="option-warning">
                          Confirming records your choice and updates your transfer and flight. This is a mock
                          rebooking only. Nothing is actually booked.
                        </p>
                      )}

                      {trip.audit_log?.length > 0 && (
                        <div className="alternatives-note">
                          <strong>Your approvals</strong>
                          {trip.audit_log.map((a) => (
                            <p key={`${a.evaluation_id}-${a.option_id}-${a.approved_at}`}>
                              {fmtTime(a.approved_at)} · {trip.candidate_options?.find((c) => c.option_id === a.option_id)?.label || a.option_id}
                              {a.mock_rebooking ? " (mock rebooking)" : ""}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>
            </>
          )}

          {/* FOOTER */}
          <footer className="page-footer">
            <span>© 2026 Fog Guardian · Travel with clarity.</span>
            <span>
              <span className="footer-dot" />
              Prototype environment · {trip?.feed_mode === "LIVE" ? "Live feed" : "Scenario data"}
            </span>
          </footer>
        </div>
      </main>
    </div>
  );
}
