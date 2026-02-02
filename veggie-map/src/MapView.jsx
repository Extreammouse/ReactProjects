import { MapContainer, TileLayer, Marker, Popup } from "react-leaflet";
import MarkerClusterGroup from "react-leaflet-cluster";
import locations from './data/locations.json'; //**this**//

export default function MapView() {
  return (
    <div style={{ height: "100vh", width: "100vw" }}>
      <MapContainer
        center={[37.9838, 23.7275]} // Center on Athens/Greece generally since data is widespread
        zoom={7} // Zoom out to see whole country
        minZoom={6}
        maxZoom={18}
        style={{ height: "100%", width: "100%" }}
      >
        <TileLayer
          attribution='&copy; OpenStreetMap contributors &copy; CARTO'
          url="https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png"
        />

        <MarkerClusterGroup chunkedLoading>
          {locations.map((r, i) => {
            if (!r.lat || !r.lng) return null;
            return (
              <Marker key={i} position={[r.lat, r.lng]}>
                <Popup>
                  {/* Render image if provided in the location data */}
                  {r.image && ( //**this**//
                    <img
                      src={r.image}
                      alt={r.name}
                      style={{ width: "100%", height: "120px", objectFit: "cover", borderRadius: "4px", marginBottom: "8px" }}
                    />
                  )}
                  <strong>{r.name}</strong>
                  <br />
                  <a
                    href={r.url} //**this**//
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontSize: '0.9em', color: '#007bff', textDecoration: 'none' }}
                  >
                    View on Maps
                  </a>
                </Popup>
              </Marker>
            );
          })}
        </MarkerClusterGroup>
      </MapContainer>
    </div>
  );
}
