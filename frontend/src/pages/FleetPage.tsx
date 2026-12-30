import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import "../atlas.css";
import { FleetUtilizationGauge, TruckCapacityChart } from "../components/charts/Charts";
import Icon from "../components/layout/Icon";
import TruckRouteMap from "../components/map/TruckRouteMap";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Progress } from "../components/ui/progress";
import { useAppConfigQuery, useFleetPlanQuery, useOpsStateQuery } from "../hooks/useBinFlowQueries";
import { useTheme } from "../hooks/useTheme";
import { createTruck, deleteTruck, updateTruckStatus } from "../services/fleetService";
import type { FleetTruck, TruckStatus } from "../types/fleet";

const MAX_FLEET_SIZE = 10;

const hm = (min: number) => {
    const m = Math.max(0, Math.round(min));
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
};

export default function FleetPage({ embedded = false }: { embedded?: boolean }) {
    const { dusk } = useTheme();
    const qc = useQueryClient();
    const { data: cfg } = useAppConfigQuery();
    const { data: plan, isLoading, isError, isFetching } = useFleetPlanQuery(cfg?.simulation.refreshMs ?? 15_000);
    const { data: ops } = useOpsStateQuery();

    const trucks = plan?.trucks ?? [];
    const req = plan?.fleet_requirement;
    const atLimit = trucks.length >= MAX_FLEET_SIZE;

    const [updatingId, setUpdatingId] = useState<number | null>(null);
    const [deletingId, setDeletingId] = useState<number | null>(null);
    const [fleetErr, setFleetErr] = useState<string | null>(null);
    const [showModal, setShowModal] = useState(false);
    const [truckCode, setTruckCode] = useState("");
    const [capacityKg, setCapacityKg] = useState("1000");
    const [shiftMin, setShiftMin] = useState("480");
    const [depotLat, setDepotLat] = useState("28.6139");
    const [depotLng, setDepotLng] = useState("77.2090");
    const [status, setStatus] = useState<TruckStatus>("available");
    const [formErr, setFormErr] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    const activeCount = trucks.filter((t) => t.status === "active").length;
    const maintCount = trucks.filter((t) => t.status === "maintenance").length;
    const assignedCount = trucks.reduce((s, t) => s + t.assigned_bins.length, 0);
    const onBoard = Math.round(trucks.reduce((s, t) => s + t.load_kg, 0));
    const capacity = Math.round(trucks.reduce((s, t) => s + t.capacity_kg, 0));
    const totalRounds = trucks.reduce((s, t) => s + t.rounds.length, 0);
    const util = capacity ? Math.round((onBoard / capacity) * 100) : 0;

    const refreshAll = async () => {
        await Promise.all([
            qc.invalidateQueries({ queryKey: ["fleetPlan"] }),
            qc.invalidateQueries({ queryKey: ["trucks"] }),
            qc.invalidateQueries({ queryKey: ["opsState"] }),
        ]);
    };

    const toggleStatus = async (t: FleetTruck) => {
        if (t.status === "maintenance" || updatingId === t.id) return;
        setFleetErr(null);
        setUpdatingId(t.id);
        try {
            await updateTruckStatus(t.id, t.status === "active" ? "available" : "active");
            await refreshAll();
        } catch (err) {
            setFleetErr(err instanceof Error ? err.message : "Failed to update truck status.");
        } finally {
            setUpdatingId(null);
        }
    };

    const handleDeleteTruck = async (t: FleetTruck) => {
        if (deletingId === t.id) return;
        if (t.status === "active") {
            setFleetErr(`Set ${t.truck_code} to standby before deleting.`);
            return;
        }
        if (!window.confirm(`Delete ${t.truck_code}? This removes the truck from the fleet.`)) {
            return;
        }
        setFleetErr(null);
        setDeletingId(t.id);
        try {
            await deleteTruck(t.id);
            await refreshAll();
        } catch (err) {
            setFleetErr(err instanceof Error ? err.message : "Failed to delete truck.");
        } finally {
            setDeletingId(null);
        }
    };

    const handleAddTruck = async (e: FormEvent) => {
        e.preventDefault();
        setFormErr(null);
        const code = truckCode.trim().toUpperCase();
        if (!code) return setFormErr("Truck ID is required (e.g. TRUCK-04).");
        if (atLimit) return setFormErr(`Maximum fleet capacity reached (${MAX_FLEET_SIZE} trucks).`);
        if (trucks.some((t) => t.truck_code.toUpperCase() === code)) {
            return setFormErr(`Truck ID "${code}" already exists.`);
        }
        const cap = Number(capacityKg);
        const shift = Number(shiftMin);
        const lat = Number(depotLat);
        const lng = Number(depotLng);
        if (!Number.isFinite(cap) || cap <= 0) return setFormErr("Capacity must be a positive number.");
        if (!Number.isFinite(shift) || shift < 30) return setFormErr("Shift duration must be at least 30 minutes.");
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return setFormErr("Valid depot latitude & longitude are required.");

        setSaving(true);
        try {
            await createTruck({
                truck_code: code,
                capacity_kg: cap,
                shift_duration_minutes: shift,
                depot_latitude: lat,
                depot_longitude: lng,
                status,
            });
            setTruckCode("");
            setShowModal(false);
            await refreshAll();
        } catch (err) {
            setFormErr(err instanceof Error ? err.message : "Failed to register truck.");
        } finally {
            setSaving(false);
        }
    };

    const reqTone =
        req?.status === "insufficient"
            ? "rust"
            : req?.status === "fully_utilised"
                ? "ochre"
                : "sage";

    const content = (
        <section className="page-main">
            <header className="page-head">
                <div>
                    <div className="eyebrow">Fleet Management {isFetching && !isLoading ? "· Syncing…" : ""}</div>
                    <h1>
                        Fleet<em>allocation, capacity &amp; standby</em>
                    </h1>
                </div>
                <div className="page-tools">
                    <Badge variant="outline">{trucks.length} / {MAX_FLEET_SIZE} registered</Badge>
                    <Button
                        variant="primary"
                        size="sm"
                        disabled={atLimit}
                        title={atLimit ? `Maximum fleet capacity reached (${MAX_FLEET_SIZE} trucks).` : "Register a new truck"}
                        onClick={() => {
                            setFormErr(null);
                            setShowModal(true);
                        }}
                    >
                        + Add Truck
                    </Button>
                </div>
            </header>

            {atLimit && (
                <div className="ui-alert tone-rust">
                    Maximum fleet capacity reached ({MAX_FLEET_SIZE} trucks).
                </div>
            )}

            {/* Smart Fleet Requirement Recommendation Banner */}
            {req && (
                <Card className={`fleet-req-banner tone-${reqTone}`} style={{ marginTop: 14 }}>
                    <CardContent className="fleet-req-body">
                        <div className="fleet-req-layout">
                            <div className="fleet-req-main">
                                <div className="fleet-req-top">
                                    <span className={`fleet-rec-pill tone-${reqTone}`}>
                                        {req.shortage_trucks > 0
                                            ? `Shortage: add ${req.shortage_trucks} truck${req.shortage_trucks === 1 ? "" : "s"}`
                                            : req.standby_trucks > 0
                                                ? `No extra truck needed (${req.standby_trucks} spare)`
                                                : "Fleet matches current demand"}
                                    </span>
                                </div>
                                <div className="fleet-req-metrics">
                                    <span>Required: <b>{req.required_trucks}</b></span>
                                    <span>Available: <b>{req.available_trucks}</b></span>
                                    <span>Dispatched: <b>{req.dispatched_trucks}</b></span>
                                    <span>Standby: <b>{req.standby_trucks}</b></span>
                                    <span>Maintenance: <b>{req.maintenance_trucks}</b></span>
                                    <span>Demand: <b>{req.total_demand_kg} kg</b></span>
                                </div>
                                <ul className="fleet-req-reasons">
                                    {req.reasons.map((r) => (
                                        <li key={r}>{r}</li>
                                    ))}
                                </ul>
                            </div>

                            <div className="fleet-req-aside" aria-hidden="true">
                                <img
                                    src="/ufsc-reciclado.gif"
                                    alt="Recycled illustration"
                                    className="fleet-ufsc-gif"
                                />
                            </div>
                        </div>
                    </CardContent>
                </Card>
            )}

            {/* KPI Strip */}
            <div className="kpi-grid-4">
                <Card>
                    <CardContent className="kpi-body">
                        <span className="kpi-ico tone-sage"><Icon name="truck" size={20} weight="duotone" /></span>
                        <div>
                            <div className="kpi-val">{isLoading ? <span className="skel skel-lg" /> : `${activeCount} / ${trucks.length}`}</div>
                            <div className="kpi-lbl">Active / Registered</div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="kpi-body">
                        <span className="kpi-ico tone-charcoal"><Icon name="mapPin" size={20} weight="duotone" /></span>
                        <div>
                            <div className="kpi-val">{isLoading ? <span className="skel skel-lg" /> : assignedCount}</div>
                            <div className="kpi-lbl">Stops assigned</div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="kpi-body">
                        <span className="kpi-ico tone-ochre"><Icon name="scales" size={20} weight="duotone" /></span>
                        <div>
                            <div className="kpi-val">{isLoading ? <span className="skel skel-lg" /> : `${onBoard} kg`}</div>
                            <div className="kpi-lbl">Planned load ({util}%)</div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="kpi-body">
                        <span className="kpi-ico tone-rust"><Icon name="routes" size={20} weight="duotone" /></span>
                        <div>
                            <div className="kpi-val">{isLoading ? <span className="skel skel-lg" /> : totalRounds}</div>
                            <div className="kpi-lbl">Rounds ({maintCount} maint)</div>
                        </div>
                    </CardContent>
                </Card>
            </div>

            {isError && <p className="ui-alert tone-rust">Cannot reach fleet API.</p>}
            {fleetErr && <p className="ui-alert tone-rust">{fleetErr}</p>}

            {/* Compact Responsive Truck Cards Grid */}
            <div className="fleet-compact-grid">
                {isLoading && [0, 1, 2].map((n) => (
                    <Card key={`sk-${n}`} className="skel-card">
                        <CardContent style={{ padding: 14 }}>
                            <span className="skel skel-md" />
                            <span className="skel skel-bar" />
                        </CardContent>
                    </Card>
                ))}

                {!isLoading && trucks.map((t) => {
                    const loadPct = t.capacity_kg > 0 ? Math.min(100, (t.load_kg / t.capacity_kg) * 100) : 0;
                    const shiftPct = t.shift_duration_minutes > 0 ? Math.min(100, (t.shift_used_minutes / t.shift_duration_minutes) * 100) : 0;
                    const left = t.shift_duration_minutes - t.shift_used_minutes;
                    const badgeVar = t.status === "active" ? "sage" : t.status === "maintenance" ? "rust" : "outline";

                    return (
                        <Card key={t.id} className="swiss-fleet-card">
                            <CardContent className="fleet-mini-card">
                                <div className="fleet-mini-head">
                                    <b>{t.truck_code}</b>
                                    <Badge variant={badgeVar}>{t.status}</Badge>
                                </div>

                                <div className="fleet-mini-meta">
                                    <span><b>{t.rounds.length}</b> rnd</span>
                                    <span><b>{t.assigned_bins.length}</b> stops</span>
                                    <span><b>{t.total_distance_km.toFixed(1)}</b> km</span>
                                </div>

                                <div className="fleet-meters">
                                    <div>
                                        <div className="meter-row">
                                            <span>Load</span>
                                            <b>{Math.round(t.load_kg)}/{t.capacity_kg} kg</b>
                                        </div>
                                        <Progress value={loadPct} tone={loadPct >= 95 ? "rust" : "sage"} />
                                    </div>
                                    <div>
                                        <div className="meter-row">
                                            <span>Shift left</span>
                                            <b>{hm(left)}</b>
                                        </div>
                                        <Progress value={shiftPct} tone={shiftPct >= 90 ? "ochre" : "charcoal"} />
                                    </div>
                                </div>

                                <div className="fleet-card-actions">
                                    <Button
                                        variant={t.status === "active" ? "outline" : "primary"}
                                        size="sm"
                                        className="fleet-full-btn"
                                        disabled={t.status === "maintenance" || updatingId === t.id || deletingId === t.id}
                                        onClick={() => void toggleStatus(t)}
                                    >
                                        {updatingId === t.id ? "Saving…" : t.status === "active" ? "Set standby" : "Activate"}
                                    </Button>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        className="fleet-del-btn"
                                        disabled={t.status === "active" || deletingId === t.id}
                                        onClick={() => void handleDeleteTruck(t)}
                                        title={t.status === "active" ? "Set truck to standby before deleting" : `Delete ${t.truck_code}`}
                                        aria-label={`Delete ${t.truck_code}`}
                                    >
                                        <Icon name="delete" size={14} weight="regular" />
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>
                    );
                })}
            </div>

            {/* Analytics Row */}
            <div className="dash-grid-3" style={{ marginTop: 14 }}>
                <Card>
                    <CardHeader>
                        <Icon name="gauge" size={18} weight="duotone" />
                        <CardTitle>Fleet Utilization</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <FleetUtilizationGauge dusk={dusk} utilizationPct={util} loadKg={onBoard} capacityKg={capacity || 1000} />
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <Icon name="scales" size={18} weight="duotone" />
                        <CardTitle>Load Distribution (kg)</CardTitle>
                    </CardHeader>
                    <CardContent>
                        {trucks.length > 0 ? (
                            <TruckCapacityChart
                                dusk={dusk}
                                trucks={trucks.map((t) => ({
                                    name: t.truck_code,
                                    load: Math.round(t.load_kg),
                                    capacity: Math.round(t.capacity_kg),
                                }))}
                            />
                        ) : (
                            <p className="chart-empty">No truck data.</p>
                        )}
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <Icon name="clock" size={18} weight="duotone" />
                        <CardTitle>Operational Events</CardTitle>
                        <a className="ml-auto head-link" href="#/analytics">View all →</a>
                    </CardHeader>
                    <CardContent>
                        {ops && ops.events.length > 0 ? (
                            <ul className="ev-feed">
                                {ops.events.slice(0, 4).map((ev) => (
                                    <li className={`ev-item sev-${ev.severity}`} key={ev.id}>
                                        <span className="ev-dot" />
                                        <div className="ev-body">
                                            <b>{ev.event_type}</b>
                                            <p>{ev.message}</p>
                                        </div>
                                        <time>{new Date(ev.created_at).toLocaleTimeString()}</time>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className="chart-empty">No events yet.</p>
                        )}
                    </CardContent>
                </Card>
            </div>

            {/* Live Fleet Locations Map at the very bottom */}
            <Card className="fleet-map-card" style={{ marginTop: 14 }}>
                <CardHeader>
                    <Icon name="mapPin" size={18} weight="duotone" />
                    <CardTitle>Live Fleet Locations</CardTitle>
                    <Badge variant="outline" className="ml-auto">Simulated</Badge>
                </CardHeader>
                <CardContent>
                    <TruckRouteMap assignments={ops?.assignments ?? []} />
                </CardContent>
            </Card>

            {/* + Add Truck Modal */}
            {showModal && (
                <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Register new truck">
                    <div className="modal-card">
                        <div className="modal-head">
                            <h3>Register New Truck</h3>
                            <button type="button" className="modal-close" aria-label="Close modal" onClick={() => setShowModal(false)}>
                                <Icon name="close" size={18} weight="bold" />
                            </button>
                        </div>
                        {formErr && <div className="ui-alert tone-rust" style={{ marginTop: 8 }}>{formErr}</div>}
                        <form className="modal-form" onSubmit={(e) => void handleAddTruck(e)}>
                            <label>
                                <span>Truck ID *</span>
                                <input placeholder="TRUCK-04" value={truckCode} onChange={(e) => setTruckCode(e.target.value)} required />
                            </label>
                            <div className="modal-row-2">
                                <label>
                                    <span>Capacity (kg) *</span>
                                    <input type="number" min={100} max={20000} value={capacityKg} onChange={(e) => setCapacityKg(e.target.value)} required />
                                </label>
                                <label>
                                    <span>Shift (minutes) *</span>
                                    <input type="number" min={30} max={1440} value={shiftMin} onChange={(e) => setShiftMin(e.target.value)} required />
                                </label>
                            </div>
                            <div className="modal-row-2">
                                <label>
                                    <span>Depot Latitude *</span>
                                    <input type="number" step="0.0001" value={depotLat} onChange={(e) => setDepotLat(e.target.value)} required />
                                </label>
                                <label>
                                    <span>Depot Longitude *</span>
                                    <input type="number" step="0.0001" value={depotLng} onChange={(e) => setDepotLng(e.target.value)} required />
                                </label>
                            </div>
                            <label>
                                <span>Initial Status</span>
                                <select value={status} onChange={(e) => setStatus(e.target.value as TruckStatus)}>
                                    <option value="available">Available (Standby)</option>
                                    <option value="active">Active</option>
                                    <option value="maintenance">Maintenance</option>
                                </select>
                            </label>
                            <div className="modal-actions">
                                <Button type="button" variant="outline" onClick={() => setShowModal(false)}>Cancel</Button>
                                <Button type="submit" variant="primary" disabled={saving}>
                                    {saving ? "Saving…" : "Save Truck"}
                                </Button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </section>
    );

    if (embedded) return content;
    return <main className="hero page" data-light={dusk ? "dusk" : "day"}>{content}</main>;
}
