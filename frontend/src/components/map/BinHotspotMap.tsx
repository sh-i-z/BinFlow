import { Fragment, useEffect, useMemo } from "react";
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { OpsAssignment } from "../../services/operationsService";
import type { Bin } from "../../types/bin";
import { CHART_COLORS, TRUCK_ROUTE_COLORS } from "../../utils/chartTheme";

const depotIcon = (focused: boolean) =>
    L.divIcon({
        className: focused ? "depot-pin" : "depot-pin dim",
        html: `<span>D</span>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
    });

const stopIcon = (n: number, status: string, color: string) => {
    const cls =
        status === "collected"
            ? "stop-pin done"
            : status === "inaccessible" || status === "skipped"
                ? "stop-pin skipped"
                : "stop-pin";
    const bg =
        status === "collected"
            ? "#56866A"
            : status === "inaccessible" || status === "skipped"
                ? "#9ca3af"
                : color;
    return L.divIcon({
        className: cls,
        html: `<span style="background:${bg};border-color:#ffffff;color:#ffffff">${n}</span>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
    });
};

function FitBounds({ positions, focusKey }: { positions: [number, number][]; focusKey: string }) {
    const map = useMap();
    useEffect(() => {
        if (positions.length === 0) return;
        const bounds = L.latLngBounds(positions);
        if (bounds.isValid()) {
            map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 });
        }
    }, [map, positions, focusKey]);
    return null;
}

const getDepot = (a: OpsAssignment): [number, number] | null => {
    const lat = Number(a.depot_latitude);
    const lng = Number(a.depot_longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
        return [lat, lng];
    }
    return null;
};

export default function BinHotspotMap({
    bins,
    assignments = [],
    selectedTruckId = null,
    onSelectTruck,
}: {
    bins: Bin[];
    assignments?: OpsAssignment[];
    selectedTruckId?: number | null;
    onSelectTruck?: (truckId: number | null) => void;
    dusk?: boolean;
}) {
    const selectedAssignment = useMemo(
        () =>
            selectedTruckId !== null
                ? assignments.find((a) => Number(a.truck_id) === Number(selectedTruckId)) ?? null
                : null,
        [assignments, selectedTruckId]
    );

    const selectedStopBinIds = useMemo(
        () => new Set((selectedAssignment?.stops_json ?? []).map((s) => Number(s.id))),
        [selectedAssignment]
    );

    const fitPositions = useMemo<[number, number][]>(() => {
        if (selectedAssignment && selectedAssignment.stops_json.length > 0) {
            const pts: [number, number][] = selectedAssignment.stops_json.map((s) => [
                Number(s.latitude),
                Number(s.longitude),
            ]);
            const depot = getDepot(selectedAssignment);
            if (depot) pts.unshift(depot);
            return pts;
        }
        return bins.map((b) => [Number(b.latitude), Number(b.longitude)]);
    }, [selectedAssignment, bins]);

    const center: [number, number] = fitPositions[0] ?? [28.6139, 77.209];
    const c = CHART_COLORS.binFill;

    const colorOf = (fill: number) => {
        if (fill >= 80) return c.critical;
        if (fill >= 60) return c.high;
        if (fill >= 40) return c.medium;
        return c.low;
    };

    const labelOf = (fill: number) => {
        if (fill >= 80) return "Critical";
        if (fill >= 60) return "High";
        if (fill >= 40) return "Medium";
        return "Low";
    };

    return (
        <div className="route-map-wrap">
            <div className="route-map-legend">
                <span className="legend-group-label">Bin fill risk:</span>
                <span className="route-legend-chip"><i style={{ background: c.low }} /><b>Low</b><small>&lt;40%</small></span>
                <span className="route-legend-chip"><i style={{ background: c.medium }} /><b>Med</b><small>40–59%</small></span>
                <span className="route-legend-chip"><i style={{ background: c.high }} /><b>High</b><small>60–79%</small></span>
                <span className="route-legend-chip"><i style={{ background: c.critical }} /><b>Crit</b><small>≥80%</small></span>
                {assignments.length > 0 && (
                    <>
                        <span className="legend-sep" aria-hidden="true">|</span>
                        <span className="legend-group-label">Saved routes:</span>
                        {onSelectTruck && (
                            <button
                                type="button"
                                className={`route-legend-btn${selectedTruckId === null ? " active" : ""}`}
                                onClick={() => onSelectTruck(null)}
                            >
                                All ({assignments.length})
                            </button>
                        )}
                        {assignments.map((a, idx) => {
                            const stroke = TRUCK_ROUTE_COLORS[idx % TRUCK_ROUTE_COLORS.length];
                            const isSel = Number(a.truck_id) === Number(selectedTruckId);
                            return (
                                <button
                                    key={a.id}
                                    type="button"
                                    className={`route-legend-btn${isSel ? " active" : ""}`}
                                    style={isSel ? { borderColor: stroke, background: `${stroke}16`, color: stroke } : undefined}
                                    onClick={() => onSelectTruck?.(isSel ? null : Number(a.truck_id))}
                                >
                                    <i style={{ background: stroke, borderRadius: 2, width: 12, height: 4 }} />
                                    <b>{a.truck_code}</b>
                                    <small>{a.stops_json.length}</small>
                                </button>
                            );
                        })}
                    </>
                )}
            </div>

            <div className="route-map-canvas" style={{ height: 410 }}>
                <MapContainer center={center} zoom={12} scrollWheelZoom={false} style={{ height: "100%", width: "100%" }}>
                    <TileLayer
                        attribution="&copy; OpenStreetMap contributors"
                        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                    />
                    <FitBounds
                        positions={fitPositions}
                        focusKey={selectedAssignment ? `t-${selectedAssignment.truck_id}-${selectedAssignment.stops_json.length}` : `all-${bins.length}`}
                    />

                    {/* Background bin markers: muted cleanly when a specific truck route is selected */}
                    {bins.map((b) => {
                        const f = Number(b.fill_level);
                        const onSelectedRoute = selectedAssignment !== null && selectedStopBinIds.has(Number(b.id));
                        if (onSelectedRoute) return null; // represented by numbered stop pins below
                        const muted = selectedAssignment !== null;
                        return (
                            <CircleMarker
                                key={b.id}
                                center={[Number(b.latitude), Number(b.longitude)]}
                                radius={muted ? 3.2 : f >= 80 ? 6 : 4.8}
                                pathOptions={{
                                    color: muted ? "transparent" : "#ffffff",
                                    weight: muted ? 0 : 1.2,
                                    fillColor: colorOf(f),
                                    fillOpacity: muted ? 0.24 : 0.88,
                                }}
                            >
                                {!muted && (
                                    <Tooltip direction="top" offset={[0, -5]}>
                                        <strong>{b.name}</strong> ({labelOf(f)})
                                        <br />
                                        Fill: {f}%
                                    </Tooltip>
                                )}
                            </CircleMarker>
                        );
                    })}

                    {/* Saved truck route polylines, depots, and numbered stops */}
                    {assignments.map((a, idx) => {
                        const stroke = TRUCK_ROUTE_COLORS[idx % TRUCK_ROUTE_COLORS.length];
                        const isSelected = selectedAssignment !== null && Number(a.truck_id) === Number(selectedAssignment.truck_id);
                        const hasSelection = selectedAssignment !== null;

                        // Hide other trucks' routes when a specific truck is focused
                        if (hasSelection && !isSelected) return null;

                        const depot = getDepot(a);
                        const stopCoords: [number, number][] = a.stops_json.map((s) => [
                            Number(s.latitude),
                            Number(s.longitude),
                        ]);
                        if (stopCoords.length === 0) return null;

                        // Outbound: depot -> stops in exact saved order
                        const routeLine: [number, number][] = depot ? [depot, ...stopCoords] : stopCoords;
                        // Return leg: last stop -> depot (dashed)
                        const returnLeg: [number, number][] | null = depot ? [stopCoords[stopCoords.length - 1], depot] : null;

                        // Highlight completed prefix segment when in progress / completed
                        const completedStops = a.stops_json.filter((s) => s.status !== "planned");
                        const doneLine: [number, number][] =
                            completedStops.length > 0
                                ? [
                                    ...(depot ? [depot] : []),
                                    ...completedStops.map((s): [number, number] => [Number(s.latitude), Number(s.longitude)]),
                                ]
                                : [];

                        return (
                            <Fragment key={`rt-${a.id}`}>
                                <Polyline
                                    positions={routeLine}
                                    pathOptions={{
                                        color: stroke,
                                        weight: isSelected ? 4.5 : 2.8,
                                        opacity: isSelected ? 0.96 : 0.72,
                                    }}
                                />
                                {returnLeg && (
                                    <Polyline
                                        positions={returnLeg}
                                        pathOptions={{
                                            color: stroke,
                                            weight: isSelected ? 2.8 : 1.8,
                                            opacity: isSelected ? 0.65 : 0.4,
                                            dashArray: "6 7",
                                        }}
                                    />
                                )}
                                {isSelected && doneLine.length > 1 && (
                                    <Polyline
                                        positions={doneLine}
                                        pathOptions={{
                                            color: "#56866A",
                                            weight: 5,
                                            opacity: 0.9,
                                        }}
                                    />
                                )}
                                {depot && (
                                    <Marker
                                        position={depot}
                                        icon={depotIcon(isSelected || !hasSelection)}
                                        zIndexOffset={isSelected ? 950 : 400}
                                    >
                                        <Tooltip direction="top" offset={[0, -8]}>
                                            <strong>{a.truck_code} Depot</strong>
                                            <br />
                                            Start &amp; return point
                                        </Tooltip>
                                    </Marker>
                                )}
                                {isSelected &&
                                    a.stops_json.map((s) => (
                                        <Marker
                                            key={`pin-${a.id}-${s.id}`}
                                            position={[Number(s.latitude), Number(s.longitude)]}
                                            icon={stopIcon(s.stop_order, s.status, stroke)}
                                            zIndexOffset={800 + s.stop_order}
                                        >
                                            <Tooltip direction="top" offset={[0, -8]}>
                                                <strong>{a.truck_code} · Stop #{s.stop_order}</strong>
                                                <br />
                                                {s.name} · {s.fill_level}% fill ({Math.round(s.estimated_waste_kg)} kg)
                                                <br />
                                                Status: <b>{s.status}</b>
                                            </Tooltip>
                                        </Marker>
                                    ))}
                            </Fragment>
                        );
                    })}
                </MapContainer>
            </div>
        </div>
    );
}
