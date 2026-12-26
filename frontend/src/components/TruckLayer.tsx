import { Fragment, useEffect } from "react";
import { Marker, Polyline, Tooltip, useMap } from "react-leaflet";
import L from "leaflet";
import type { TruckSimView } from "../hooks/useMultiTruckSim";
import type { LatLng } from "../services/roadPath";

const TRUCK_SVG =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z"/><circle cx="7" cy="17.5" r="1.6"/><circle cx="17" cy="17.5" r="1.6"/></svg>';

const truckIcon = (focused: boolean) =>
    L.divIcon({
        className: focused ? "truck-dot" : "truck-dot dim",
        html: TRUCK_SVG,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
    });

const depotIcon = (label: string, focused: boolean) =>
    L.divIcon({
        className: focused ? "depot-pin" : "depot-pin dim",
        html: `<span>${label}</span>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
    });

const stopIcon = (n: number, done: boolean) =>
    L.divIcon({
        className: done ? "stop-pin done" : "stop-pin",
        html: `<span>${n}</span>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
    });

type Props = {
    truckViews: Record<number, TruckSimView>;
    selectedTruckId: number | null;
};

export default function TruckLayer({ truckViews, selectedTruckId }: Props) {
    const map = useMap();
    const selectedView = selectedTruckId !== null ? truckViews[selectedTruckId] : undefined;
    const selectedPath = selectedView?.path ?? [];

    useEffect(() => {
        if (selectedPath.length > 1) {
            map.fitBounds(L.latLngBounds(selectedPath), { padding: [90, 90] });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedTruckId, selectedPath.length, map]);

    const entries = Object.entries(truckViews).filter(
        ([, v]) => v.route && v.path.length > 0
    );

    if (entries.length === 0) return null;

    return (
        <>
            {entries.map(([idStr, view]) => {
                const truckId = Number(idStr);
                const focused = truckId === selectedTruckId;
                const route = view.route!;
                const travelled: LatLng[] = view.truckPos
                    ? [...view.path.slice(0, view.doneIdx + 1), view.truckPos]
                    : [];

                return (
                    <Fragment key={truckId}>
                        <Polyline
                            positions={view.path}
                            interactive={false}
                            pathOptions={{
                                color: focused ? "#241c14" : "#7a6b58",
                                weight: focused ? 3 : 2,
                                opacity: focused ? 0.55 : 0.3,
                                dashArray: "6 8",
                            }}
                        />
                        {travelled.length > 1 && (
                            <Polyline
                                positions={travelled}
                                interactive={false}
                                pathOptions={{
                                    color: focused ? "#b4532a" : "#7a6b58",
                                    weight: focused ? 4 : 2.5,
                                    opacity: focused ? 0.95 : 0.45,
                                }}
                            />
                        )}
                        <Marker
                            position={[route.depot.latitude, route.depot.longitude]}
                            icon={depotIcon("D", focused)}
                            interactive={false}
                        >
                            <Tooltip>{route.truckCode} depot</Tooltip>
                        </Marker>

                        {focused &&
                            route.route.map((s, i) => (
                                <Marker
                                    key={s.id}
                                    position={[s.latitude, s.longitude]}
                                    icon={stopIcon(i + 1, i < view.visited)}
                                    interactive={false}
                                />
                            ))}

                        {view.truckPos && (
                            <Marker
                                position={view.truckPos}
                                icon={truckIcon(focused)}
                                interactive={false}
                                zIndexOffset={focused ? 1000 : 500}
                            >
                                <Tooltip>{route.truckCode}</Tooltip>
                            </Marker>
                        )}
                    </Fragment>
                );
            })}
        </>
    );
}
