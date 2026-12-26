import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Map as LeafletMap } from "leaflet";
import { latLngToCell } from "h3-js";
import "../atlas.css";
import Sidebar from "../components/layout/Sidebar";
import Icon from "../components/layout/Icon";
import MapView from "../components/MapView";
import TruckLayer from "../components/TruckLayer";
import ZoneLayer from "../components/ZoneLayer";
import { useMultiTruckSim } from "../hooks/useMultiTruckSim";
import { getBins, collectBin } from "../services/binService";
import { getAppConfig } from "../services/configService";
import { getTrucks } from "../services/fleetService";
import {
    getSimulationStatus,
    pauseSimulation,
    resetSimulation,
    resumeSimulation,
    setSimulationSpeed,
} from "../services/simulationService";
import type { Bin } from "../types/bin";
import type { AppConfig, SimulationStatus } from "../types/config";
import type { FleetTruck } from "../types/fleet";
import { DEFAULT_PRIORITY_THRESHOLDS, getPriority } from "../utils/priority";

export default function Dashboard() {
    const [config, setConfig] = useState<AppConfig | null>(null);
    const [simStatus, setSimStatus] = useState<SimulationStatus | null>(null);
    const [simBusy, setSimBusy] = useState(false);
    const [simError, setSimError] = useState(false);

    const [bins, setBins] = useState<Bin[]>([]);
    const [trucks, setTrucks] = useState<FleetTruck[]>([]);
    const [truckIdx, setTruckIdx] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [selectedId, setSelectedId] = useState<Bin["id"] | null>(null);
    const [selectedCell, setSelectedCell] = useState<string | null>(null);
    const [showZones, setShowZones] = useState(true);
    const [filter, setFilter] = useState<string | null>(null);
    const [query, setQuery] = useState("");
    const [map, setMap] = useState<LeafletMap | null>(null);
    const [dusk, setDusk] = useState(false);
    const [focus, setFocus] = useState(false);
    const [collecting, setCollecting] = useState(false);
    const [collectError, setCollectError] = useState(false);
    const [openMenu, setOpenMenu] = useState<"alerts" | "status" | null>(null);
    const [autoDispatch, setAutoDispatch] = useState(false);
    const autoDispatchBusyRef = useRef(false);

    const thresholds = config?.priorityThresholds ?? DEFAULT_PRIORITY_THRESHOLDS;
    const h3Res = config?.h3Resolution ?? 8;
    const refreshMs = config?.simulation.refreshMs ?? 7000;
    const speeds = config?.simulation.speeds ?? [1, 2, 4];

    const refreshData = useCallback(async () => {
        try {
            const [binData, truckData, statusData] = await Promise.all([
                getBins(),
                getTrucks(),
                getSimulationStatus(),
            ]);
            setBins(binData);
            setTrucks(truckData);
            setSimStatus(statusData);
            setError(false);
        } catch (e) {
            console.error("Error loading dashboard data:", e);
            setError(true);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        let cancelled = false;

        async function init() {
            try {
                const [cfg, binData, truckData, statusData] = await Promise.all([
                    getAppConfig(),
                    getBins(),
                    getTrucks(),
                    getSimulationStatus(),
                ]);
                if (cancelled) return;
                setConfig(cfg);
                setBins(binData);
                setTrucks(truckData);
                setSimStatus(statusData);
                setError(false);
            } catch (e) {
                if (cancelled) return;
                console.error("Error initializing dashboard:", e);
                setError(true);
            } finally {
                if (!cancelled) setLoading(false);
            }
        }

        void init();
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        const id = setInterval(() => {
            void refreshData();
        }, refreshMs);
        return () => clearInterval(id);
    }, [refreshData, refreshMs]);

    useEffect(() => {
        document.body.style.background = dusk ? "#14170f" : "";
    }, [dusk]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                setFocus(false);
                setOpenMenu(null);
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    const collectOne = useCallback(async (id: number) => {
        try {
            const updated = await collectBin(id);
            setBins((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
        } catch (e) {
            console.error("Error collecting bin:", e);
        }
    }, []);

    const multiSim = useMultiTruckSim({
        onCollect: collectOne,
        truckSpeedMps: config?.simulation.truckSpeedMps ?? 200,
        dwellMs: config?.simulation.dwellMs ?? 900,
        defaultSpeed: config?.simulation.defaultSpeed ?? 1,
    });

    const safeTruckIdx = trucks.length > 0 ? truckIdx % trucks.length : 0;
    const activeTruck = trucks[safeTruckIdx] ?? null;
    const sim = activeTruck ? multiSim.getView(activeTruck.id) : null;

    // Auto dispatch (off by default): when enabled and bins cross the threshold,
    // idle available trucks receive and start a route from the shared planner.
    useEffect(() => {
        if (!autoDispatch || loading || trucks.length === 0) return;
        const threshold = config?.routing.minCollectFill ?? thresholds.mediumMax;
        const hasEligibleBins = bins.some((b) => b.fill_level >= threshold);
        if (!hasEligibleBins || autoDispatchBusyRef.current) return;

        const nextTruck = trucks.find((t) => {
            if (t.status === "maintenance") return false;
            if (t.assigned_bins.length === 0) return false;
            const view = multiSim.views[t.id];
            const st = view?.status ?? "idle";
            return st === "idle" || st === "done" || st === "empty";
        });
        if (!nextTruck) return;

        autoDispatchBusyRef.current = true;
        void (async () => {
            try {
                await multiSim.generate(nextTruck.id);
                multiSim.play(nextTruck.id);
            } finally {
                autoDispatchBusyRef.current = false;
            }
        })();
    }, [autoDispatch, bins, config?.routing.minCollectFill, loading, multiSim, thresholds.mediumMax, trucks]);

    const zones = useMemo(() => {
        const m = new Map<string, Bin[]>();
        for (const b of bins) {
            const cell = latLngToCell(b.latitude, b.longitude, h3Res);
            const list = m.get(cell);
            if (list) list.push(b);
            else m.set(cell, [b]);
        }
        return m;
    }, [bins, h3Res]);

    const q = query.trim().toLowerCase();
    const visible = bins.filter(
        (b) =>
            (!filter || getPriority(b.fill_level, thresholds) === filter) &&
            (!q || b.name.toLowerCase().includes(q) || String(b.id) === q)
    );
    const filtering = Boolean(filter || q);

    const criticalBins = useMemo(
        () =>
            bins
                .filter((b) => b.fill_level > thresholds.highMax)
                .sort((a, b) => b.fill_level - a.fill_level),
        [bins, thresholds.highMax]
    );

    const selected = bins.find((b) => b.id === selectedId) ?? null;
    const priority = selected ? getPriority(selected.fill_level, thresholds) : "";

    const zoneBins = selectedCell ? zones.get(selectedCell) ?? [] : [];
    const zoneAvg = zoneBins.length
        ? Math.round(zoneBins.reduce((s, b) => s + b.fill_level, 0) / zoneBins.length)
        : 0;
    const zoneCritical = zoneBins.filter((b) => b.fill_level > thresholds.highMax).length;
    const zoneHigh = zoneBins.filter(
        (b) => b.fill_level > thresholds.mediumMax && b.fill_level <= thresholds.highMax
    ).length;
    const zonePriority = getPriority(zoneAvg, thresholds);
    const zoneAction =
        zoneCritical >= 3
            ? "Several bins are critical. Dispatch a truck to this zone now."
            : zoneCritical > 0
                ? "Include this zone in the next route. Critical bins are waiting."
                : zoneAvg > thresholds.mediumMax
                    ? "Filling fast. Plan a pickup within this shift."
                    : "No action needed for now.";
    const zoneTop = [...zoneBins].sort((a, b) => b.fill_level - a.fill_level).slice(0, 5);

    const pick = (b: Bin) => {
        setSelectedId(b.id);
        setSelectedCell(null);
        setCollectError(false);
        setOpenMenu(null);
    };

    const pickZone = (cell: string) => {
        setSelectedCell(cell);
        setSelectedId(null);
    };

    const handleCollect = async () => {
        if (!selected || collecting) return;
        setCollecting(true);
        setCollectError(false);
        try {
            const updated = await collectBin(selected.id);
            setBins((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
        } catch (e) {
            console.error("Error collecting bin:", e);
            setCollectError(true);
        } finally {
            setCollecting(false);
        }
    };

    const handleSimToggle = async () => {
        if (!simStatus || simBusy) return;
        setSimBusy(true);
        setSimError(false);
        try {
            const next = simStatus.running
                ? await pauseSimulation()
                : await resumeSimulation();
            setSimStatus(next);
        } catch (e) {
            console.error("Simulation toggle failed:", e);
            setSimError(true);
        } finally {
            setSimBusy(false);
        }
    };

    const handleSimSpeed = async () => {
        if (!simStatus || simBusy) return;
        const list = simStatus.allowedSpeeds.length > 0 ? simStatus.allowedSpeeds : speeds;
        const nextSpeed = list[(list.indexOf(simStatus.speed) + 1) % list.length];
        setSimBusy(true);
        setSimError(false);
        try {
            const next = await setSimulationSpeed(nextSpeed);
            setSimStatus(next);
        } catch (e) {
            console.error("Simulation speed failed:", e);
            setSimError(true);
        } finally {
            setSimBusy(false);
        }
    };

    const handleSimReset = async () => {
        if (simBusy) return;
        setSimBusy(true);
        setSimError(false);
        try {
            const { status } = await resetSimulation("spread");
            setSimStatus(status);
            await refreshData();
        } catch (e) {
            console.error("Simulation reset failed:", e);
            setSimError(true);
        } finally {
            setSimBusy(false);
        }
    };

    const stepTruck = (delta: number) => {
        if (trucks.length === 0) return;
        setTruckIdx((prev) => (prev + delta + trucks.length) % trucks.length);
    };

    const caption = error
        ? "Cannot reach the API. Is the backend running?"
        : loading
            ? "Loading bins…"
            : selected
                ? selected.name
                : selectedCell
                    ? `Zone · ${zoneBins.length} bins`
                    : filtering
                        ? `${visible.length} of ${bins.length} bins shown`
                        : "Tap a bin or a zone to read its plate.";

    const i = (n: number) => ({ ["--i" as string]: n });

    const simActive = sim
        ? ["ready", "running", "paused", "done"].includes(sim.status)
        : false;
    const totalStops = sim?.route?.route.length ?? 0;
    const nextStop = sim?.route?.route[sim.visited];
    const leftKm = sim ? Math.max(0, sim.totalM - sim.travelled) / 1000 : 0;
    const pct = sim && sim.totalM > 0 ? (sim.travelled / sim.totalM) * 100 : 0;
    const cycleTruckSpeed = () => {
        if (!activeTruck || !sim) return;
        const next = speeds[(speeds.indexOf(sim.speed) + 1) % speeds.length];
        multiSim.setSpeed(activeTruck.id, next);
    };

    const runningTruckCount = Object.values(multiSim.views).filter(
        (v) => v.status === "running"
    ).length;

    return (
        <main
            className={`hero${focus ? " focus" : ""}`}
            data-light={dusk ? "dusk" : "day"}
        >
            <div className="stage-map">
                <MapView
                    bins={visible}
                    allBins={bins}
                    selected={selected}
                    thresholds={thresholds}
                    onSelect={pick}
                    onReady={setMap}
                >
                    {showZones && (
                        <ZoneLayer
                            zones={zones}
                            selectedCell={selectedCell}
                            thresholds={thresholds}
                            onSelect={pickZone}
                        />
                    )}
                    <TruckLayer
                        truckViews={multiSim.views}
                        selectedTruckId={activeTruck?.id ?? null}
                    />
                </MapView>
            </div>

            <Sidebar
                bins={bins}
                loading={loading}
                filter={filter}
                thresholds={thresholds}
                onFilter={setFilter}
                onPick={pick}
            />

            <section className="main">
                <div className="stage">
                    <div className="plate" aria-hidden="true">
                        <i /><i /><i /><i />
                    </div>

                    <div className="sim">
                        <div className="sim-top-row">
                            <span className="eyebrow">Truck route</span>
                            {trucks.length > 0 && (
                                <div className="truck-pager" aria-label="Switch truck">
                                    <button
                                        aria-label="Previous truck"
                                        onClick={() => stepTruck(-1)}
                                        disabled={trucks.length <= 1}
                                    >
                                        <Icon name="chevLeft" size={13} />
                                    </button>
                                    <span>
                                        Truck {safeTruckIdx + 1} of {trucks.length}
                                    </span>
                                    <button
                                        aria-label="Next truck"
                                        onClick={() => stepTruck(1)}
                                        disabled={trucks.length <= 1}
                                    >
                                        <Icon name="chev" size={13} />
                                    </button>
                                </div>
                            )}
                        </div>

                        {!activeTruck ? (
                            <p className="sim-text">
                                {error
                                    ? "Cannot load trucks from backend."
                                    : loading
                                        ? "Loading fleet…"
                                        : "No trucks available in database."}
                            </p>
                        ) : (
                            <>
                                <div className="sim-truck-head">
                                    <strong>{activeTruck.truck_code}</strong>
                                    <span className="sim-cap">
                                        {sim?.route
                                            ? `${sim.route.loadKg.toFixed(0)} / ${activeTruck.capacity_kg} kg`
                                            : `${activeTruck.load_kg.toFixed(0)} / ${activeTruck.capacity_kg} kg`}
                                    </span>
                                </div>

                                {activeTruck.status === "maintenance" ? (
                                    <p className="sim-text">Truck is in maintenance.</p>
                                ) : (
                                    <>
                                        {(!sim ||
                                            sim.status === "idle" ||
                                            sim.status === "error" ||
                                            sim.status === "empty") && (
                                            <>
                                                <p className="sim-text">
                                                    {sim?.status === "error"
                                                        ? "Could not plan a route. Is the backend running?"
                                                        : sim?.status === "empty"
                                                            ? "No bins assigned to this truck right now."
                                                            : `${activeTruck.assigned_bins.length} bins queued from live plan.`}
                                                </p>
                                                <button
                                                    className="sim-btn wide"
                                                    onClick={() => void multiSim.generate(activeTruck.id)}
                                                >
                                                    Generate route
                                                </button>
                                            </>
                                        )}

                                        {sim?.status === "loading" && (
                                            <p className="sim-text">Planning route…</p>
                                        )}

                                        {simActive && sim && (
                                            <>
                                                <h4>
                                                    {sim.status === "done"
                                                        ? "Route complete"
                                                        : `Stop ${Math.min(sim.visited + 1, totalStops)} of ${totalStops}`}
                                                </h4>
                                                <p className="sim-text">
                                                    {sim.status === "done"
                                                        ? `${totalStops} stops · returned to depot`
                                                        : nextStop
                                                            ? `Next: ${nextStop.name} · ${nextStop.fill_level}%`
                                                            : "Returning to depot"}
                                                </p>

                                                <div className="sim-bar">
                                                    <u style={{ width: `${pct}%` }} />
                                                </div>
                                                <p className="sim-meta">
                                                    {leftKm.toFixed(1)} km left · {sim.route?.totalDistance.toFixed(1)} km round-trip
                                                </p>

                                                <div className="sim-controls">
                                                    {sim.status !== "done" &&
                                                        (sim.status === "running" ? (
                                                            <button
                                                                className="sim-btn"
                                                                aria-label="Pause"
                                                                onClick={() => multiSim.pause(activeTruck.id)}
                                                            >
                                                                <Icon name="pause" size={15} />
                                                            </button>
                                                        ) : (
                                                            <button
                                                                className="sim-btn"
                                                                aria-label={sim.status === "paused" ? "Continue" : "Start"}
                                                                onClick={() => multiSim.play(activeTruck.id)}
                                                            >
                                                                <Icon name="play" size={15} />
                                                            </button>
                                                        ))}
                                                    {sim.status !== "done" && (
                                                        <button
                                                            className="sim-btn"
                                                            aria-label="Change truck speed"
                                                            onClick={cycleTruckSpeed}
                                                        >
                                                            {sim.speed}x
                                                        </button>
                                                    )}
                                                    {sim.status === "done" ? (
                                                        <button
                                                            className="sim-btn wide"
                                                            onClick={() => void multiSim.generate(activeTruck.id)}
                                                        >
                                                            New route
                                                        </button>
                                                    ) : (
                                                        <button
                                                            className="sim-btn"
                                                            aria-label="Clear route"
                                                            onClick={() => multiSim.clear(activeTruck.id)}
                                                        >
                                                            <Icon name="close" size={15} />
                                                        </button>
                                                    )}
                                                </div>

                                                {!sim.real && (
                                                    <p className="sim-meta">
                                                        Road routing unavailable, straight lines shown.
                                                    </p>
                                                )}
                                            </>
                                        )}
                                    </>
                                )}
                                {runningTruckCount > 0 && (
                                    <p className="sim-meta sim-active-note">
                                        {runningTruckCount} truck{runningTruckCount > 1 ? "s" : ""} moving
                                    </p>
                                )}
                            </>
                        )}

                        <div className="sim-divider" />
                        <div className="sim-top-row">
                            <span className="eyebrow">City sim</span>
                            <span className="sim-meta-inline">
                                {simStatus
                                    ? `${simStatus.running ? "Live" : "Paused"} · #${simStatus.tickCount}`
                                    : "—"}
                            </span>
                        </div>
                        <div className="sim-controls">
                            <button
                                className="sim-btn"
                                disabled={!simStatus || simBusy}
                                aria-label={simStatus?.running ? "Pause simulation" : "Resume simulation"}
                                onClick={() => void handleSimToggle()}
                            >
                                <Icon name={simStatus?.running ? "pause" : "play"} size={14} />
                            </button>
                            <button
                                className="sim-btn"
                                disabled={!simStatus || simBusy}
                                aria-label="Change simulation speed"
                                onClick={() => void handleSimSpeed()}
                            >
                                {simStatus ? `${simStatus.speed}x` : "1x"}
                            </button>
                            <button
                                className="sim-btn wide"
                                disabled={simBusy}
                                aria-label="Reset bin fill levels"
                                onClick={() => void handleSimReset()}
                            >
                                <Icon name="reset" size={13} />
                                <span>Reset</span>
                            </button>
                        </div>
                        {simError && (
                            <p className="sim-meta sim-err">Simulation action failed.</p>
                        )}
                        <label className="auto-dispatch-row">
                            <span>Auto dispatch</span>
                            <input
                                type="checkbox"
                                checked={autoDispatch}
                                onChange={(e) => setAutoDispatch(e.target.checked)}
                            />
                        </label>
                    </div>

                    <div className="rail" role="toolbar" aria-label="Viewer tools">
                        <button aria-label="Zoom in" onClick={() => map?.zoomIn()}>
                            <Icon name="plus" size={17} />
                        </button>
                        <button aria-label="Zoom out" onClick={() => map?.zoomOut()}>
                            <Icon name="minus" size={17} />
                        </button>
                        <button
                            className={showZones ? "on" : ""}
                            aria-pressed={showZones}
                            aria-label={showZones ? "Hide zones" : "Show zones"}
                            onClick={() => {
                                setShowZones((z) => !z);
                                setSelectedCell(null);
                            }}
                        >
                            <Icon name="hex" size={17} />
                        </button>
                        <button
                            className={focus ? "on" : ""}
                            aria-pressed={focus}
                            aria-label={focus ? "Close expanded viewer" : "Expand viewer"}
                            onClick={() => setFocus((f) => !f)}
                        >
                            <Icon name="expand" size={17} />
                        </button>
                        <button
                            className={dusk ? "on" : ""}
                            aria-pressed={dusk}
                            aria-label={dusk ? "Switch to daylight" : "Switch to dusk lighting"}
                            onClick={() => setDusk((d) => !d)}
                        >
                            <Icon name="sun" size={17} />
                        </button>
                    </div>

                    <ul className="legend">
                        <li><span style={{ background: "#5f7f4b" }} />Low</li>
                        <li><span style={{ background: "#c9a227" }} />Medium</li>
                        <li><span style={{ background: "#c8742a" }} />High</li>
                        <li><span style={{ background: "#b4402a" }} />Critical</li>
                    </ul>

                    <p className="caption">{caption}</p>
                </div>
            </section>

            <section className="info">
                <div className="top">
                    <label className="search">
                        <Icon name="search" size={15} />
                        <input
                            placeholder="Search bins by name or ID…"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                        />
                    </label>
                    <div className="top-pop-wrap">
                        <button
                            className="iconbtn"
                            aria-label="Critical alerts"
                            aria-expanded={openMenu === "alerts"}
                            onClick={() => setOpenMenu((m) => (m === "alerts" ? null : "alerts"))}
                        >
                            <Icon name="bell" size={18} />
                            {criticalBins.length > 0 && (
                                <span className="notif-dot">{Math.min(criticalBins.length, 99)}</span>
                            )}
                        </button>
                        {openMenu === "alerts" && (
                            <div className="top-pop">
                                <div className="eyebrow">Critical bins · {criticalBins.length}</div>
                                {criticalBins.length === 0 ? (
                                    <p className="sim-text">No critical bins right now.</p>
                                ) : (
                                    <ul className="zone-list">
                                        {criticalBins.slice(0, 8).map((b) => (
                                            <li key={b.id}>
                                                <button onClick={() => pick(b)}>
                                                    <span>{b.name}</span>
                                                    <span>{b.fill_level}%</span>
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                        )}
                    </div>
                    <div className="top-pop-wrap">
                        <button
                            className="iconbtn"
                            aria-label="System status"
                            aria-expanded={openMenu === "status"}
                            onClick={() => setOpenMenu((m) => (m === "status" ? null : "status"))}
                        >
                            <span className="avatar"><Icon name="user" size={15} /></span>
                        </button>
                        {openMenu === "status" && (
                            <div className="top-pop">
                                <div className="eyebrow">System status</div>
                                <dl className="pop-dl">
                                    <div><dt>Backend</dt><dd>{error ? "Offline" : "Connected"}</dd></div>
                                    <div><dt>Bins</dt><dd>{bins.length}</dd></div>
                                    <div><dt>Trucks</dt><dd>{trucks.length}</dd></div>
                                    <div><dt>H3 res</dt><dd>{h3Res}</dd></div>
                                    <div><dt>Sim tick</dt><dd>{simStatus ? `#${simStatus.tickCount}` : "—"}</dd></div>
                                </dl>
                                <button
                                    className="sim-btn wide"
                                    onClick={() => {
                                        void refreshData();
                                        setOpenMenu(null);
                                    }}
                                >
                                    Refresh now
                                </button>
                            </div>
                        )}
                    </div>
                </div>

                <div className="card">
                    {selected ? (
                        <article className="detail" key={String(selected.id)} aria-live="polite">
                            <div className="eyebrow" style={i(0)}>
                                Bin · No. {String(selected.id).padStart(3, "0")}
                            </div>
                            <h1 style={i(1)}>
                                {selected.name}
                                <em>{priority} priority</em>
                            </h1>
                            <div className="tags" style={i(2)}>
                                <span>{priority}</span>
                                <span>{selected.fill_level}% full</span>
                                <span>+{selected.fill_rate_per_tick}/tick</span>
                            </div>
                            <p className="lede" style={i(3)}>
                                {priority === "Critical"
                                    ? "Close to overflowing. Send a collector as soon as possible."
                                    : priority === "High"
                                        ? "Filling fast. Schedule a pickup on the next route."
                                        : priority === "Medium"
                                            ? "Half full. No action needed yet, keep an eye on it."
                                            : "Plenty of room. Nothing to do here."}
                            </p>

                            <div className="era" style={i(4)}>
                                <div className="bar">
                                    <b /><b /><b />
                                    <u style={{ left: 0, width: `${Math.max(0.6, selected.fill_level)}%` }} />
                                </div>
                                <div className="lab">
                                    <span>Empty</span><span>Half</span><span>Full</span>
                                </div>
                            </div>

                            <h2 style={i(5)}>Field notes</h2>
                            <dl className="traits" style={i(6)}>
                                <div><Icon name="ruler" size={18} /><dt>Fill level</dt><dd>{selected.fill_level}%</dd></div>
                                <div><Icon name="time" size={18} /><dt>Est. waste</dt><dd>{selected.estimated_waste_kg} / {selected.max_waste_capacity_kg} kg</dd></div>
                                <div><Icon name="range" size={18} /><dt>Latitude</dt><dd>{Number(selected.latitude).toFixed(4)}</dd></div>
                                <div><Icon name="range" size={18} /><dt>Longitude</dt><dd>{Number(selected.longitude).toFixed(4)}</dd></div>
                            </dl>

                            <div className="action-wrap" style={i(7)}>
                                <button
                                    className="action"
                                    onClick={handleCollect}
                                    disabled={collecting || selected.fill_level === 0}
                                >
                                    <span>
                                        {collecting
                                            ? "Collecting…"
                                            : selected.fill_level === 0
                                                ? "Already empty"
                                                : "Mark as collected"}
                                    </span>
                                    <Icon name="chev" size={18} />
                                </button>
                                {collectError && (
                                    <p className="action-error">Could not reach the API. Try again.</p>
                                )}
                            </div>
                        </article>
                    ) : selectedCell && zoneBins.length > 0 ? (
                        <article className="detail" key={selectedCell} aria-live="polite">
                            <div className="eyebrow" style={i(0)}>Zone · H3 resolution {h3Res}</div>
                            <h1 style={i(1)}>
                                {zoneBins.length} bins
                                <em>{selectedCell}</em>
                            </h1>
                            <div className="tags" style={i(2)}>
                                <span>{zonePriority}</span>
                                <span>{zoneAvg}% average</span>
                            </div>
                            <p className="lede" style={i(3)}>{zoneAction}</p>

                            <div className="era" style={i(4)}>
                                <div className="bar">
                                    <b /><b /><b />
                                    <u style={{ left: 0, width: `${Math.max(0.6, zoneAvg)}%` }} />
                                </div>
                                <div className="lab">
                                    <span>Empty</span><span>Half</span><span>Full</span>
                                </div>
                            </div>

                            <h2 style={i(5)}>Zone notes</h2>
                            <dl className="traits" style={i(6)}>
                                <div><Icon name="hex" size={18} /><dt>Bins</dt><dd>{zoneBins.length}</dd></div>
                                <div><Icon name="ruler" size={18} /><dt>Average fill</dt><dd>{zoneAvg}%</dd></div>
                                <div><Icon name="time" size={18} /><dt>Critical</dt><dd>{zoneCritical}</dd></div>
                                <div><Icon name="time" size={18} /><dt>High</dt><dd>{zoneHigh}</dd></div>
                            </dl>

                            <h2 style={i(7)}>Fullest bins</h2>
                            <ul className="zone-list" style={i(8)}>
                                {zoneTop.map((b) => (
                                    <li key={b.id}>
                                        <button onClick={() => pick(b)}>
                                            <span>{b.name}</span>
                                            <span>{b.fill_level}%</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>

                            <div className="action-wrap" style={i(9)}>
                                <button className="action" onClick={() => setSelectedCell(null)}>
                                    <span>Close zone</span>
                                    <Icon name="close" size={18} />
                                </button>
                            </div>
                        </article>
                    ) : (
                        <article className="detail empty">
                            <div className="eyebrow">Nothing selected</div>
                            <h1>Pick a bin<em>or a zone on the map</em></h1>
                            <p className="lede">
                                Click a marker for bin details, or a hexagon for a zone summary and recommended action.
                            </p>
                        </article>
                    )}
                </div>
            </section>
        </main>
    );
}
