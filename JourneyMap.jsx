import { MapContainer, TileLayer, CircleMarker, Polyline, Popup, ZoomControl } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { FOG_LABEL, LEVEL, fmtVis, parseRoute } from "../format";

// Coordinates are display-only; the backend does not send any.
const POINTS = {
  LKO: { name: "Lucknow", coordinates: [26.8467, 80.9462] },
  DEL: { name: "Indira Gandhi International Airport", coordinates: [28.5562, 77.1] },
  BOM: { name: "Chhatrapati Shivaji Maharaj International Airport", coordinates: [19.0896, 72.8656] },
};

export default function JourneyMap({ trip }) {
  const route = parseRoute(trip?.trip_id);
  const level = trip?.evaluation?.alert_level;
  const hubColor = LEVEL[level]?.color || "#5bd8d0";
  const wx = trip?.weather_feed;

  const origin = POINTS[route.origin];
  const hub = POINTS[route.hub];
  const dest = POINTS[route.dest];
  const known = origin && hub && dest;

  return (
    <div className="journey-map-wrapper">
      <div className="journey-map">
        <MapContainer
          center={[23.5, 78]}
          zoom={5}
          minZoom={3}
          maxZoom={12}
          scrollWheelZoom={false}
          zoomControl={false}
          className="leaflet-map"
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <ZoomControl position="topright" />

          {known && (
            <>
              {/* Train leg */}
              <Polyline
                positions={[origin.coordinates, hub.coordinates]}
                pathOptions={{ color: "#5bd8d0", weight: 3, opacity: 0.95 }}
              />
              {/* Flight leg */}
              <Polyline
                positions={[hub.coordinates, dest.coordinates]}
                pathOptions={{ color: "#ffad45", weight: 3, opacity: 0.95, dashArray: "8 9" }}
              />

              <CircleMarker
                center={origin.coordinates}
                radius={9}
                pathOptions={{ color: "#ffad45", fillColor: "#ffad45", fillOpacity: 1, weight: 3 }}
              >
                <Popup>
                  <strong>{route.origin} · {route.originCity}</strong>
                  <br />
                  Train departs from here
                </Popup>
              </CircleMarker>

              <CircleMarker
                center={hub.coordinates}
                radius={10}
                pathOptions={{ color: hubColor, fillColor: hubColor, fillOpacity: 1, weight: 3 }}
              >
                <Popup>
                  <strong>{route.hub} · {route.hubCity}</strong>
                  <br />
                  {hub.name}
                  <br />
                  Connection point
                  {wx && (
                    <>
                      <br />
                      Visibility {fmtVis(wx.visibility_meters)} · {FOG_LABEL[wx.imd_fog_class] || wx.imd_fog_class}
                    </>
                  )}
                </Popup>
              </CircleMarker>

              <CircleMarker
                center={dest.coordinates}
                radius={9}
                pathOptions={{ color: "#65c7ff", fillColor: "#65c7ff", fillOpacity: 1, weight: 3 }}
              >
                <Popup>
                  <strong>{route.dest} · {route.destCity}</strong>
                  <br />
                  {dest.name}
                  <br />
                  Final destination
                </Popup>
              </CircleMarker>
            </>
          )}
        </MapContainer>
      </div>

      <div className="map-legend">
        <div className="map-legend-item">
          <span className="map-dot departure-dot" />
          <span>Train from · {route.origin}</span>
        </div>
        <div className="map-legend-item">
          <span className="map-dot arrival-dot" style={{ background: hubColor }} />
          <span>Connection · {route.hub}</span>
        </div>
        <div className="map-legend-item">
          <span className="map-dot" style={{ background: "#65c7ff" }} />
          <span>Flight to · {route.dest}</span>
        </div>
        <div className="map-route-label">
          <span />
          Train (solid) · Flight (dashed)
        </div>
      </div>
    </div>
  );
}
