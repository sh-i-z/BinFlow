import { useEffect, useMemo } from "react";
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { OpsAssignment } from "../../services/operationsService";

const TRUCK_COLORS = [
    "#3f6a3c", // forest green
    "#c86022", // terracotta orange
    "#2f6f7e", // slate teal
    "#8c4a6b", // muted plum
    "#a87c24", // ochre gold
    "#4f5b93", // indigo
];

function FitBounds({ positions }: { positions: [number, number][] }) {
    const map = useMap();
    useEffect(() => {
        if (positions.length === 0) return;
        const bounds = L.latLngBounds(positions);
        if (bounds.isValid()) {
            map.fitBounds(bounds, { padding: [28, 28], maxZoom: 13 });
        }
    }, [map, positions]);
    return null;
}

export default function TruckRouteMap({ assignments }: { assignments: OpsAssignment[] }) {
    const activeRoutes = useMemo(
        () => assignments.filter((a) => a.stops_json && a.stops_json.length > 0),
        [assignments]
    );

    const allPoints = useMemo<[number, number][]>(() => {
        const pts: [number, number][] = [];
        for (const r of activeRoutes) {
            for (const s of r.stops_json) {
                pts.push([Number(s.latitude), Number(s.longitude)]);
            }
        }
        return pts;
    }, [activeRoutes]);

    const center: [number, number] = allPoints[0] ?? [28.6139, 77.209];

    if (activeRoutes.length === 0) {
        return (
            <div className="route-map-empty">
                <strong>No active truck routes to plot yet.</strong>
                <span>Open <a href="#/driver">Driver console</a> and click &ldquo;Generate dispatch plan&rdquo; to plot truck-wise coloured routes.</span>
            </div>
        );
    }

    return (
        <div className="route-map-wrap">
            <div className="route-map-legend">
                {activeRoutes.map((a, idx) => {
                    const color = TRUCK_COLORS[idx % TRUCK_COLORS.length];
                    return (
                        <span className="route-legend-chip" key={a.id}>
                            <i style={{ background: color }} />
                            <b>{a.truck_code}</b>
                            <small>{a.stops_json.length} stops · {Number(a.distance_km).toFixed(1)} km</small>
                        </span>
                    );
                })}
            </div>
            <div className="route-map-canvas">
                <MapContainer center={center} zoom={11} scrollWheelZoom={false} style={{ height: "100%", width: "100%" }}>
                    <TileLayer
                        attribution="&copy; OpenStreetMap contributors"
                        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                    />
                    <FitBounds positions={allPoints} />
                    {activeRoutes.map((a, idx) => {
                        const color = TRUCK_COLORS[idx % TRUCK_COLORS.length];
                        const path: [number, number][] = a.stops_json.map((s) => [
                            Number(s.latitude),
                            Number(s.longitude),
                        ]);
                        return (
                            <div key={a.id}>
                                <Polyline
                                    positions={path}
                                    pathOptions={{ color, weight: 3.5, opacity: 0.88 }}
                                />
                                {a.stops_json.map((s) => (
                                    <CircleMarker
                                        key={`${a.id}-${s.id}`}
                                        center={[Number(s.latitude), Number(s.longitude)]}
                                        radius={s.status === "collected" ? 4.5 : 6}
                                        pathOptions={{
                                            color: "#ffffff",
                                            weight: 1.5,
                                            fillColor: color,
                                            fillOpacity: s.status === "collected" ? 0.45 : 0.95,
                                        }}
                                    >
                                        <Tooltip direction="top" offset={[0, -6]}>
                                            <strong>{a.truck_code} · #{s.stop_order}</strong>
                                            <br />
                                            {s.name} ({s.fill_level}% · {s.status})
                                        </Tooltip>
                                    </CircleMarker>
                                ))}
                            </div>
                        );
                    })}
                </MapContainer>
            </div>
        </div>
    );
}
