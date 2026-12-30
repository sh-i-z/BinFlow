import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import "../atlas.css";
import { StrategyTrendLineChart } from "../components/charts/Charts";
import Icon from "../components/layout/Icon";
import BinHotspotMap from "../components/map/BinHotspotMap";
import { TRUCK_ROUTE_COLORS } from "../utils/chartTheme";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Progress } from "../components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import {
    useAppConfigQuery,
    useBinsQuery,
    useOpsStateQuery,
    useSimulationStatusQuery,
    useSixWayQuery,
} from "../hooks/useBinFlowQueries";
import { useTheme } from "../hooks/useTheme";
import {
    createDispatchPlan,
    submitDriverIncident,
    submitStopAction,
    updateAssignmentStatus,
    type OpsAssignment,
} from "../services/operationsService";
import {
    pauseSimulation,
    resetSimulation,
    resumeSimulation,
    setSimulationSpeed,
} from "../services/simulationService";
import type { StrategyName } from "../types/optimization";

const hm = (min: number) => {
    const m = Math.max(0, Math.round(min));
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
};

const STRATEGY_LABELS: Record<StrategyName, string> = {
    fixed_daily: "Fixed daily",
    every_3_days: "Every 3 days",
    threshold_only: "Threshold only",
    avg_rate_forecast: "Avg-rate forecast",
    ml_forecast: "ML forecast",
    ml_prob_forecast: "ML + probability",
};

const STRATEGY_ORDER: StrategyName[] = [
    "fixed_daily",
    "every_3_days",
    "threshold_only",
    "avg_rate_forecast",
    "ml_forecast",
    "ml_prob_forecast",
];

const WORKFLOW_STAGES = [
    { key: "planning", label: "1. Planning" },
    { key: "planned", label: "2. Route Generated" },
    { key: "dispatched", label: "3. Dispatched" },
    { key: "in_progress", label: "4. In Progress" },
    { key: "completed", label: "5. Completed" },
] as const;

const statusLabel = (s?: OpsAssignment["status"]) => {
    switch (s) {
        case "planned": return { text: "Planned", variant: "outline" as const };
        case "dispatched": return { text: "Dispatched", variant: "ochre" as const };
        case "in_progress": return { text: "In Progress", variant: "sage" as const };
        case "paused": return { text: "Paused", variant: "ochre" as const };
        case "completed": return { text: "Completed", variant: "sage" as const };
        case "breakdown": return { text: "Breakdown", variant: "rust" as const };
        case "delayed": return { text: "Delayed", variant: "ochre" as const };
        default: return { text: "Not Generated", variant: "outline" as const };
    }
};

const stageIndexOf = (a: OpsAssignment | null): number => {
    if (!a) return 0;
    if (a.status === "planned") return 1;
    if (a.status === "dispatched") return 2;
    if (a.status === "in_progress" || a.status === "paused" || a.status === "delayed" || a.status === "breakdown") return 3;
    if (a.status === "completed") return 4;
    return 1;
};

/** Renders a normalized SVG preview strictly from the saved PostgreSQL route assignment. */
function AssignmentShapeSvg({ assignment, stroke }: { assignment: OpsAssignment; stroke: string }) {
    const W = 200;
    const H = 96;
    const pad = 14;
    const coords: [number, number][] = [];
    const hasDepot =
        assignment.depot_latitude !== undefined &&
        assignment.depot_latitude !== null &&
        assignment.depot_longitude !== undefined &&
        assignment.depot_longitude !== null;
    if (hasDepot) coords.push([Number(assignment.depot_latitude), Number(assignment.depot_longitude)]);
    for (const s of assignment.stops_json) {
        coords.push([Number(s.latitude), Number(s.longitude)]);
    }
    if (coords.length === 0) return null;

    const lats = coords.map((p) => p[0]);
    const lngs = coords.map((p) => p[1]);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const spanLng = Math.max(maxLng - minLng, 0.001);
    const spanLat = Math.max(maxLat - minLat, 0.001);

    const pt = ([lat, lng]: [number, number]): [number, number] => [
        pad + ((lng - minLng) / spanLng) * (W - pad * 2),
        H - pad - ((lat - minLat) / spanLat) * (H - pad * 2),
    ];

    const pts = coords.map(pt);
    const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const [dx, dy] = pts[0];

    return (
        <svg viewBox={`0 0 ${W} ${H}`} className="route-shape-svg" aria-hidden="true">
            <g stroke={stroke} strokeOpacity="0.14" strokeWidth="1">
                <line x1={W * 0.33} y1="0" x2={W * 0.33} y2={H} />
                <line x1={W * 0.66} y1="0" x2={W * 0.66} y2={H} />
                <line x1="0" y1={H * 0.5} x2={W} y2={H * 0.5} />
            </g>
            <polyline fill="none" stroke={stroke} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" points={line} />
            {pts.slice(hasDepot ? 1 : 0).map(([cx, cy], i) => {
                const st = assignment.stops_json[i]?.status;
                const fill = st === "collected" ? "#56866A" : st === "skipped" || st === "inaccessible" ? "#9ca3af" : stroke;
                return <circle key={i} cx={cx} cy={cy} r="3.2" fill={fill} stroke="#ffffff" strokeWidth="1" />;
            })}
            {hasDepot && <rect x={dx - 5} y={dy - 5} width="10" height="10" rx="2" fill="#232c27" stroke="#ffffff" strokeWidth="1.2" />}
        </svg>
    );
}

export default function RoutesPage({ embedded = false }: { embedded?: boolean }) {
    const { dusk } = useTheme();
    const qc = useQueryClient();
    const { data: cfg } = useAppConfigQuery();
    const { data: bins = [] } = useBinsQuery(10_000);
    const { data: ops, isFetching: opsFetching } = useOpsStateQuery(10_000);
    const { data: simStatus } = useSimulationStatusQuery(10_000);

    const [selectedTruckId, setSelectedTruckId] = useState<number | null>(null);
    const [collectionSpeed, setCollectionSpeed] = useState<number>(1);
    const [busy, setBusy] = useState(false);
    const [simBusy, setSimBusy] = useState(false);
    const [notice, setNotice] = useState<{ text: string; tone: "sage" | "rust" | "ochre" } | null>(null);

    const [threshold, setThreshold] = useState("");
    const [fuelPrice, setFuelPrice] = useState("");
    const [truckCost, setTruckCost] = useState("");
    const [applied, setApplied] = useState<{ threshold?: number; fuelPrice?: number; truckCost?: number }>({});
    const { data: sixWay, isLoading: simLoading, isFetching: simFetching } = useSixWayQuery(applied);

    const assignments = useMemo(() => ops?.assignments ?? [], [ops?.assignments]);

    const activeAssignment = useMemo(() => {
        if (selectedTruckId !== null) {
            return assignments.find((a) => Number(a.truck_id) === Number(selectedTruckId)) ?? null;
        }
        return null;
    }, [assignments, selectedTruckId]);

    const refreshAll = useCallback(async () => {
        await Promise.all([
            qc.invalidateQueries({ queryKey: ["opsState"] }),
            qc.invalidateQueries({ queryKey: ["bins"] }),
            qc.invalidateQueries({ queryKey: ["fleetPlan"] }),
            qc.invalidateQueries({ queryKey: ["trucks"] }),
            qc.invalidateQueries({ queryKey: ["simulationStatus"] }),
        ]);
    }, [qc]);

    // Sequential simulated collection runner: ONLY runs for assignments explicitly started (`in_progress`).
    // Never starts when generating routes or dispatching.
    const steppingRef = useRef(false);
    const inProgressAssignments = useMemo(
        () => assignments.filter((a) => a.status === "in_progress"),
        [assignments]
    );

    useEffect(() => {
        if (inProgressAssignments.length === 0) return;
        const intervalMs = Math.max(600, Math.round(3000 / collectionSpeed));
        const timer = setInterval(() => {
            if (steppingRef.current) return;
            const target = inProgressAssignments.find((a) =>
                a.stops_json.some((s) => s.status === "planned")
            );
            if (!target) return;
            const nextStop = target.stops_json.find((s) => s.status === "planned");
            if (!nextStop) return;

            steppingRef.current = true;
            void (async () => {
                try {
                    await submitStopAction({
                        truckId: Number(target.truck_id),
                        binId: nextStop.id,
                        action: "collected",
                    });
                    await refreshAll();
                } catch (e) {
                    setNotice({
                        text: e instanceof Error ? e.message : "Failed to record stop collection.",
                        tone: "rust",
                    });
                } finally {
                    steppingRef.current = false;
                }
            })();
        }, intervalMs);

        return () => clearInterval(timer);
    }, [inProgressAssignments, collectionSpeed, refreshAll]);

    const handleGeneratePlan = async () => {
        setBusy(true);
        setNotice(null);
        try {
            const res = await createDispatchPlan();
            await refreshAll();
            const firstTruckId = res.trucks?.[0]?.id ? Number(res.trucks[0].id) : null;
            setSelectedTruckId(firstTruckId);
            if (!res.trucks || res.trucks.length === 0) {
                setNotice({
                    text: `Plan #${res.plan_id}: 0 bins currently need collection (all bins below threshold and overflow risk). Wait for fills to rise or adjust Settings.`,
                    tone: "ochre",
                });
            } else {
                setNotice({
                    text: `Plan #${res.plan_id} saved: ${res.fleet_activation.dispatched_trucks} route(s) generated as Planned. Click "Dispatch Truck" and then "Start Collection" to begin.`,
                    tone: "sage",
                });
            }
        } catch (e) {
            setNotice({
                text: e instanceof Error ? e.message : "Failed to generate route plan.",
                tone: "rust",
            });
        } finally {
            setBusy(false);
        }
    };

    const handleStage = async (truckId: number, status: "dispatched" | "in_progress" | "paused") => {
        setBusy(true);
        setNotice(null);
        try {
            const res = await updateAssignmentStatus({ truckId, status });
            setNotice({ text: res.message, tone: status === "paused" ? "ochre" : "sage" });
            await refreshAll();
        } catch (e) {
            setNotice({
                text: e instanceof Error ? e.message : "Could not update truck status.",
                tone: "rust",
            });
        } finally {
            setBusy(false);
        }
    };

    const handleManualStop = async (truckId: number, binId: number, action: "collected" | "skipped" | "inaccessible") => {
        setBusy(true);
        setNotice(null);
        try {
            await submitStopAction({
                truckId,
                binId,
                action,
                reason: action === "collected" ? undefined : `Marked ${action} from Routes panel`,
            });
            setNotice({ text: `Stop #${binId} marked ${action}.`, tone: action === "collected" ? "sage" : "ochre" });
            await refreshAll();
        } catch (e) {
            setNotice({
                text: e instanceof Error ? e.message : "Could not update stop.",
                tone: "rust",
            });
        } finally {
            setBusy(false);
        }
    };

    const handleBreakdown = async (truckId: number, truckCode: string) => {
        setBusy(true);
        setNotice(null);
        try {
            const res = await submitDriverIncident({
                truckId,
                type: "breakdown",
                note: `Breakdown reported for ${truckCode}`,
            });
            setNotice({ text: res.message, tone: "rust" });
            await refreshAll();
        } catch (e) {
            setNotice({ text: e instanceof Error ? e.message : "Could not report breakdown.", tone: "rust" });
        } finally {
            setBusy(false);
        }
    };

    const handleCitySimToggle = async () => {
        if (!simStatus || simBusy) return;
        setSimBusy(true);
        try {
            if (simStatus.running) await pauseSimulation();
            else await resumeSimulation();
            await refreshAll();
        } finally {
            setSimBusy(false);
        }
    };

    const handleCitySimSpeed = async () => {
        if (!simStatus || simBusy) return;
        const list = simStatus.allowedSpeeds.length > 0 ? simStatus.allowedSpeeds : [1, 2, 4];
        const nextSpeed = list[(list.indexOf(simStatus.speed) + 1) % list.length];
        setSimBusy(true);
        try {
            await setSimulationSpeed(nextSpeed);
            await refreshAll();
        } finally {
            setSimBusy(false);
        }
    };

    const handleCitySimReset = async () => {
        if (simBusy) return;
        setSimBusy(true);
        try {
            await resetSimulation("spread");
            setNotice({
                text: "City fill levels reset to 5–55%. Existing collection_records and dispatch history were preserved.",
                tone: "ochre",
            });
            await refreshAll();
        } finally {
            setSimBusy(false);
        }
    };

    const effTh = threshold || String(cfg?.routing.minCollectFill ?? 60);
    const effFp = fuelPrice || String(cfg?.routing.fuelCostPerLitre ?? 95);
    const effTc = truckCost || String(cfg?.routing.truckCostPerDay ?? 2500);

    const handleRerun = (e: FormEvent) => {
        e.preventDefault();
        setApplied({
            threshold: Number(effTh) || 60,
            fuelPrice: Number(effFp) || 95,
            truckCost: Number(effTc) || 2500,
        });
    };

    const chartData = useMemo(() => {
        if (!sixWay) return [];
        return STRATEGY_ORDER.map((k) => ({
            name: STRATEGY_LABELS[k].split(" ")[0],
            cost: Math.round(sixWay.methods[k].total_cost),
            overflows: Number(sixWay.methods[k].overflows.toFixed(2)),
        }));
    }, [sixWay]);

    const currentStageIdx = activeAssignment
        ? stageIndexOf(activeAssignment)
        : assignments.length > 0
            ? Math.max(...assignments.map(stageIndexOf))
            : 0;

    const selStops = activeAssignment?.stops_json ?? [];
    const selCollected = selStops.filter((s) => s.status === "collected").length;
    const selMissed = selStops.filter((s) => s.status === "skipped" || s.status === "inaccessible").length;
    const selRemaining = selStops.filter((s) => s.status === "planned").length;
    const selNextStop = selStops.find((s) => s.status === "planned") ?? null;
    const selLoadPct = activeAssignment && activeAssignment.capacity_kg > 0
        ? Math.min(100, Math.round((Number(activeAssignment.load_kg) / Number(activeAssignment.capacity_kg)) * 100))
        : 0;
    const selBadge = statusLabel(activeAssignment?.status);

    const citySecPerTick = simStatus ? (simStatus.effectiveIntervalMs / 1000).toFixed(1) : "7.0";
    const collSecPerStop = (3 / collectionSpeed).toFixed(1);

    const content = (
        <section className="page-main">
            <header className="page-head">
                <div>
                    <div className="eyebrow">Routes &amp; Collection Workflow {opsFetching ? "· Syncing…" : ""}</div>
                    <h1>
                        Routes<em>plan, dispatch, collect &amp; verify saved routes</em>
                    </h1>
                </div>
                <div className="page-tools">
                    {ops?.plan?.distance_source && <Badge variant="sage">{ops.plan.distance_source}</Badge>}
                    <Button variant="primary" size="sm" disabled={busy} onClick={() => void handleGeneratePlan()}>
                        {busy ? "Working…" : assignments.length > 0 ? "Regenerate Routes" : "Generate Routes"}
                    </Button>
                </div>
            </header>

            {notice && <div className={`ui-alert tone-${notice.tone}`}>{notice.text}</div>}

            {/* Top Hero: Truck GIF | Two Side-by-Side Divs (Flow LEFT | City & Truck Sim RIGHT) */}
            <div className="rt-hero-split">
                <div className="rt-hero-media" aria-hidden="true">
                    <img src="/garbage_truck.gif" alt="" className="rt-hero-gif" />
                </div>

                <div className="rt-hero-right">
                    {/* LEFT DIV: Compact 3-row S-Shaped Oval Workflow */}
                    <div className="rt-snake-wrap" aria-label="Route workflow stages">
                        {/* Row 1: 01 Planning → 02 Route Generated */}
                        <div className="rt-snake-row">
                            {[0, 1].map((idx) => {
                                const st = WORKFLOW_STAGES[idx];
                                const done = idx < currentStageIdx;
                                const curr = idx === currentStageIdx;
                                const num = String(idx + 1).padStart(2, "0");
                                const label = st.label.replace(/^\d+\.\s*/, "");
                                return (
                                    <div className="rt-snake-pair" key={st.key}>
                                        <div className={`rt-oval-stage${curr ? " active" : done ? " done" : ""}`}>
                                            <span className="rt-oval-num">{num}</span>
                                            <span className="rt-oval-name">{label}</span>
                                        </div>
                                        {idx === 0 && (
                                            <span className="rt-snake-arrow" aria-hidden="true">
                                                <Icon name="arrowRight" size={14} weight="bold" />
                                            </span>
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        {/* Right Turn: 02 ↓ 03 */}
                        <div className="rt-snake-turn right" aria-hidden="true">
                            <span className="rt-turn-icon">
                                <Icon name="arrowDown" size={13} weight="bold" />
                            </span>
                        </div>

                        {/* Row 2 (Reversed): 04 In Progress ← 03 Dispatched */}
                        <div className="rt-snake-row">
                            {[3, 2].map((idx, pos) => {
                                const st = WORKFLOW_STAGES[idx];
                                const done = idx < currentStageIdx;
                                const curr = idx === currentStageIdx;
                                const num = String(idx + 1).padStart(2, "0");
                                const label = st.label.replace(/^\d+\.\s*/, "");
                                return (
                                    <div className="rt-snake-pair" key={st.key}>
                                        <div className={`rt-oval-stage${curr ? " active" : done ? " done" : ""}`}>
                                            <span className="rt-oval-num">{num}</span>
                                            <span className="rt-oval-name">{label}</span>
                                        </div>
                                        {pos === 0 && (
                                            <span className="rt-snake-arrow" aria-hidden="true">
                                                <Icon name="arrowLeft" size={14} weight="bold" />
                                            </span>
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        {/* Left Turn: 04 ↓ 05 */}
                        <div className="rt-snake-turn left" aria-hidden="true">
                            <span className="rt-turn-icon">
                                <Icon name="arrowDown" size={13} weight="bold" />
                            </span>
                        </div>

                        {/* Row 3: 05 Completed */}
                        <div className="rt-snake-row single">
                            {(() => {
                                const idx = 4;
                                const st = WORKFLOW_STAGES[idx];
                                const done = idx < currentStageIdx;
                                const curr = idx === currentStageIdx;
                                const label = st.label.replace(/^\d+\.\s*/, "");
                                return (
                                    <div className="rt-snake-pair">
                                        <div className={`rt-oval-stage${curr ? " active" : done ? " done" : ""}`}>
                                            <span className="rt-oval-num">05</span>
                                            <span className="rt-oval-name">{label}</span>
                                        </div>
                                    </div>
                                );
                            })()}
                        </div>
                    </div>

                    {/* RIGHT DIV: City Fill Sim + Truck Collection Sim */}
                    <div className="rt-sim-card">
                        <div className="rt-sim-section">
                            <span className="rt-sim-label">
                                <b>City Fill Sim</b>
                                <small>{simStatus ? (simStatus.running ? "Running" : "Paused") : "—"} · tick #{simStatus?.tickCount ?? 0} · 1x = 1 tick / {citySecPerTick}s</small>
                            </span>
                            <div className="rt-sim-btns">
                                <Button variant="outline" size="sm" disabled={!simStatus || simBusy} onClick={() => void handleCitySimToggle()}>
                                    {simStatus?.running ? "Pause Fill" : "Resume Fill"}
                                </Button>
                                <Button variant="outline" size="sm" disabled={!simStatus || simBusy} onClick={() => void handleCitySimSpeed()} title="Changes how fast city bins fill up">
                                    {simStatus ? `${simStatus.speed}x` : "1x"}
                                </Button>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={simBusy}
                                    onClick={() => void handleCitySimReset()}
                                    title="Resets bin fill levels to 5–55% and clears pending readings. Keeps collection_records."
                                >
                                    Reset Fills
                                </Button>
                            </div>
                        </div>

                        <div className="rt-sim-divider" aria-hidden="true" />

                        <div className="rt-sim-section">
                            <span className="rt-sim-label">
                                <b>Truck Collection Sim</b>
                                <small>
                                    {inProgressAssignments.length > 0 ? `Collecting (${inProgressAssignments.length} truck${inProgressAssignments.length > 1 ? "s" : ""})` : "Idle (starts on Start Collection)"} · 1x = 1 stop / {collSecPerStop}s
                                </small>
                            </span>
                            <div className="rt-sim-btns">
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setCollectionSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))}
                                    title="Changes how fast an in-progress truck moves through its stops"
                                >
                                    Speed: {collectionSpeed}x
                                </Button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Map + Selected Truck Control Panel */}
            <div className="rt-map-panel-grid" style={{ marginTop: 14 }}>
                <Card>
                    <CardHeader>
                        <Icon name="mapPin" size={18} weight="duotone" />
                        <CardTitle>
                            {activeAssignment
                                ? `${activeAssignment.truck_code} — Saved Route (${activeAssignment.stops_json.length} stops)`
                                : "All Saved Truck Routes & Bin Fill Risk"}
                        </CardTitle>
                        <div className="ml-auto" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            {activeAssignment && (
                                <Button variant="outline" size="sm" onClick={() => setSelectedTruckId(null)}>
                                    Show all trucks
                                </Button>
                            )}
                            <a className="ui-btn ui-btn-outline ui-btn-sm" href="#/overview">
                                Full Overview →
                            </a>
                        </div>
                    </CardHeader>
                    <CardContent>
                        <BinHotspotMap
                            bins={bins}
                            assignments={assignments}
                            selectedTruckId={selectedTruckId}
                            onSelectTruck={setSelectedTruckId}
                            dusk={dusk}
                        />
                    </CardContent>
                </Card>

                {/* Dedicated Selected Truck Control Panel */}
                <Card className="rt-control-card">
                    <CardHeader>
                        <Icon name="truck" size={18} weight="duotone" />
                        <CardTitle>Truck Control Panel</CardTitle>
                    </CardHeader>
                    <CardContent className="rt-ctrl-body">
                        {assignments.length === 0 ? (
                            <div className="rt-ctrl-empty">
                                <p>No saved dispatch plan yet.</p>
                                <small>Generating routes saves each truck&apos;s ordered stops as <b>Planned</b>. It will not start collection automatically.</small>
                                <Button variant="primary" size="sm" disabled={busy} onClick={() => void handleGeneratePlan()}>
                                    Generate Routes
                                </Button>
                            </div>
                        ) : !activeAssignment ? (
                            <div className="rt-ctrl-empty">
                                <p>Select a truck to highlight its exact saved route, numbered stops, and depot start/return point.</p>
                                <div className="rt-pick-list">
                                    {assignments.map((a, idx) => {
                                        const st = statusLabel(a.status);
                                        const stroke = TRUCK_ROUTE_COLORS[idx % TRUCK_ROUTE_COLORS.length];
                                        return (
                                            <button
                                                key={a.id}
                                                type="button"
                                                className="rt-pick-row"
                                                onClick={() => setSelectedTruckId(Number(a.truck_id))}
                                            >
                                                <i style={{ background: stroke }} />
                                                <b>{a.truck_code}</b>
                                                <small>{a.stops_json.length} stops · {Number(a.distance_km).toFixed(1)} km</small>
                                                <Badge variant={st.variant}>{st.text}</Badge>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        ) : (
                            <div className="rt-ctrl-detail">
                                <div className="rt-ctrl-head">
                                    <div>
                                        <h3>{activeAssignment.truck_code}</h3>
                                        <small className="muted">Availability: <b>{activeAssignment.truck_status ?? "available"}</b></small>
                                    </div>
                                    <Badge variant={selBadge.variant}>{selBadge.text}</Badge>
                                </div>

                                <div className="rt-ctrl-metrics">
                                    <div><span>Assigned</span><b>{selStops.length} bins</b></div>
                                    <div><span>Collected</span><b>{selCollected}</b></div>
                                    <div><span>Skipped</span><b>{selMissed}</b></div>
                                    <div><span>Remaining</span><b>{selRemaining}</b></div>
                                    <div><span>Distance</span><b>{Number(activeAssignment.distance_km).toFixed(1)} km</b></div>
                                    <div><span>Duration</span><b>{hm(Number(activeAssignment.duration_min))}</b></div>
                                </div>

                                <div className="rt-load-wrap">
                                    <div className="meter-row">
                                        <span>Load / Max capacity</span>
                                        <b>{Math.round(Number(activeAssignment.load_kg))} / {Math.round(Number(activeAssignment.capacity_kg))} kg ({selLoadPct}%)</b>
                                    </div>
                                    <Progress value={selLoadPct} tone={selLoadPct >= 95 ? "rust" : "sage"} />
                                </div>

                                {/* Explicit stage action buttons */}
                                <div className="rt-action-stack">
                                    <Button variant="outline" size="sm" disabled={busy} onClick={() => void handleGeneratePlan()}>
                                        Generate Route (Replan)
                                    </Button>

                                    {activeAssignment.status === "planned" && (
                                        <Button
                                            variant="primary"
                                            size="sm"
                                            disabled={busy || activeAssignment.truck_status === "maintenance"}
                                            onClick={() => void handleStage(Number(activeAssignment.truck_id), "dispatched")}
                                        >
                                            Dispatch Truck
                                        </Button>
                                    )}

                                    {(activeAssignment.status === "dispatched" || activeAssignment.status === "delayed") && selRemaining > 0 && (
                                        <Button
                                            variant="primary"
                                            size="sm"
                                            disabled={busy || activeAssignment.truck_status === "maintenance"}
                                            onClick={() => void handleStage(Number(activeAssignment.truck_id), "in_progress")}
                                        >
                                            Start Collection
                                        </Button>
                                    )}

                                    {activeAssignment.status === "in_progress" && (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            disabled={busy}
                                            onClick={() => void handleStage(Number(activeAssignment.truck_id), "paused")}
                                        >
                                            Pause Collection
                                        </Button>
                                    )}

                                    {activeAssignment.status === "paused" && selRemaining > 0 && (
                                        <Button
                                            variant="primary"
                                            size="sm"
                                            disabled={busy}
                                            onClick={() => void handleStage(Number(activeAssignment.truck_id), "in_progress")}
                                        >
                                            Resume Collection
                                        </Button>
                                    )}

                                    {activeAssignment.status !== "completed" && activeAssignment.status !== "breakdown" && (
                                        <Button
                                            variant="danger"
                                            size="sm"
                                            disabled={busy}
                                            onClick={() => void handleBreakdown(Number(activeAssignment.truck_id), activeAssignment.truck_code)}
                                        >
                                            Report Breakdown
                                        </Button>
                                    )}
                                </div>

                                {selNextStop ? (
                                    <div className="rt-next-stop">
                                        <small>Next ordered stop</small>
                                        <b>#{selNextStop.stop_order} · {selNextStop.name} ({selNextStop.fill_level}%)</b>
                                        <div className="rt-stop-btns">
                                            <Button
                                                variant="primary"
                                                size="sm"
                                                disabled={busy}
                                                onClick={() => void handleManualStop(Number(activeAssignment.truck_id), selNextStop.id, "collected")}
                                            >
                                                Collect
                                            </Button>
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                disabled={busy}
                                                onClick={() => void handleManualStop(Number(activeAssignment.truck_id), selNextStop.id, "skipped")}
                                            >
                                                Skip
                                            </Button>
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                disabled={busy}
                                                onClick={() => void handleManualStop(Number(activeAssignment.truck_id), selNextStop.id, "inaccessible")}
                                            >
                                                Inaccessible
                                            </Button>
                                        </div>
                                    </div>
                                ) : (
                                    <p className="rt-done-note">All stops on this route are completed.</p>
                                )}
                            </div>
                        )}
                    </CardContent>
                </Card>
            </div>

            {/* 30-Day Strategy Comparison + Summary */}
            <div className="dash-grid-2" style={{ marginTop: 14 }}>
                <Card>
                    <CardHeader>
                        <Icon name="analytics" size={18} weight="duotone" />
                        <CardTitle>30-Day Strategy Comparison</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <form className="inline-sim-form" onSubmit={handleRerun}>
                            <label>
                                <span>Threshold %</span>
                                <input type="number" min={1} max={100} value={effTh} onChange={(e) => setThreshold(e.target.value)} />
                            </label>
                            <label>
                                <span>Fuel ₹/L</span>
                                <input type="number" min={0} max={500} value={effFp} onChange={(e) => setFuelPrice(e.target.value)} />
                            </label>
                            <label>
                                <span>Truck ₹/day</span>
                                <input type="number" min={0} max={50000} step={100} value={effTc} onChange={(e) => setTruckCost(e.target.value)} />
                            </label>
                            <Button type="submit" variant="primary" size="sm" disabled={simFetching}>
                                {simFetching ? "Running…" : "Rerun"}
                            </Button>
                        </form>
                        {chartData.length > 0 ? (
                            <StrategyTrendLineChart data={chartData} dusk={dusk} />
                        ) : (
                            <p className="chart-empty">{simLoading ? "Running 30-day simulation…" : "No data."}</p>
                        )}
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <Icon name="list" size={18} weight="duotone" />
                        <CardTitle>Strategy Summary (avg / day)</CardTitle>
                    </CardHeader>
                    <CardContent>
                        {sixWay ? (
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>Strategy</TableHead>
                                        <TableHead>Trucks</TableHead>
                                        <TableHead>km</TableHead>
                                        <TableHead>Cost</TableHead>
                                        <TableHead className="text-right">Overflows</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {STRATEGY_ORDER.map((k) => {
                                        const m = sixWay.methods[k];
                                        return (
                                            <TableRow key={k} className={k === "ml_prob_forecast" ? "hl-col" : undefined}>
                                                <TableCell><b>{STRATEGY_LABELS[k]}</b></TableCell>
                                                <TableCell className="mono">{m.trucks_used.toFixed(2)}</TableCell>
                                                <TableCell className="mono">{m.distance_km.toFixed(1)}</TableCell>
                                                <TableCell className="mono">₹{m.total_cost}</TableCell>
                                                <TableCell className="text-right">
                                                    <Badge variant={m.overflows === 0 ? "sage" : m.overflows < 0.5 ? "ochre" : "rust"}>
                                                        {m.overflows.toFixed(2)}
                                                    </Badge>
                                                </TableCell>
                                            </TableRow>
                                        );
                                    })}
                                </TableBody>
                            </Table>
                        ) : (
                            <p className="chart-empty">Loading strategies…</p>
                        )}
                    </CardContent>
                </Card>
            </div>

            {/* Saved Route Assignment Cards (single source of truth matching the map & control panel) */}
            {assignments.length > 0 && (
                <>
                    <div className="eyebrow list-title">
                        Saved routes ({assignments.length}) · click a card to highlight it on the map above
                    </div>
                    <div className="rcards">
                        {assignments.map((a, i) => {
                            const stroke = TRUCK_ROUTE_COLORS[i % TRUCK_ROUTE_COLORS.length];
                            const utilPct = a.capacity_kg > 0 ? Math.round((Number(a.load_kg) / Number(a.capacity_kg)) * 100) : 0;
                            const isSel = Number(a.truck_id) === Number(selectedTruckId);
                            const st = statusLabel(a.status);
                            const doneCnt = a.stops_json.filter((s) => s.status === "collected").length;
                            return (
                                <button
                                    type="button"
                                    key={a.id}
                                    className={`rcard rcard-btn${isSel ? " rcard-selected" : ""}`}
                                    style={isSel ? { borderColor: stroke } : undefined}
                                    onClick={() => setSelectedTruckId(isSel ? null : Number(a.truck_id))}
                                >
                                    <header>
                                        <b>{a.truck_code}</b>
                                        <Badge variant={st.variant}>{st.text}</Badge>
                                    </header>
                                    <AssignmentShapeSvg assignment={a} stroke={stroke} />
                                    <dl>
                                        <div>
                                            <dt>Progress</dt>
                                            <dd>{doneCnt} / {a.stops_json.length} stops</dd>
                                        </div>
                                        <div>
                                            <dt>Load ({utilPct}%)</dt>
                                            <dd>{Math.round(Number(a.load_kg))} / {Math.round(Number(a.capacity_kg))} kg</dd>
                                        </div>
                                        <div>
                                            <dt>Distance</dt>
                                            <dd>{Number(a.distance_km).toFixed(1)} km</dd>
                                        </div>
                                        <div>
                                            <dt>Duration</dt>
                                            <dd>{hm(Number(a.duration_min))}</dd>
                                        </div>
                                    </dl>
                                    <div className="rcard-cta" style={{ color: stroke }}>
                                        {isSel ? "Showing on map" : "Highlight on map →"}
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                </>
            )}
        </section>
    );

    if (embedded) return content;
    return <main className="hero page" data-light={dusk ? "dusk" : "day"}>{content}</main>;
}
