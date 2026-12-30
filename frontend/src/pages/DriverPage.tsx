import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import "../atlas.css";
import { BinStatusDonut, FleetUtilizationGauge } from "../components/charts/Charts";
import Icon from "../components/layout/Icon";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Progress } from "../components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { useOpsStateQuery } from "../hooks/useBinFlowQueries";
import { useTheme } from "../hooks/useTheme";
import {
    createDispatchPlan,
    submitDriverIncident,
    submitStopAction,
} from "../services/operationsService";

type FilterMode = "all" | "planned" | "done";
const PAGE_SIZE = 10;

export default function DriverPage({ embedded = false }: { embedded?: boolean }) {
    const { dusk } = useTheme();
    const qc = useQueryClient();
    const { data: state, isLoading, isError, isFetching } = useOpsStateQuery();

    const [selectedTruckId, setSelectedTruckId] = useState<number | null>(null);
    const [filter, setFilter] = useState<FilterMode>("all");
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(0);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<{ text: string; tone: "sage" | "rust" } | null>(null);

    const assignment =
        state?.assignments.find((a) => Number(a.truck_id) === Number(selectedTruckId)) ??
        state?.assignments[0] ??
        null;

    const refreshCache = async () => {
        await Promise.all([
            qc.invalidateQueries({ queryKey: ["opsState"] }),
            qc.invalidateQueries({ queryKey: ["trucks"] }),
            qc.invalidateQueries({ queryKey: ["bins"] }),
        ]);
    };

    const handleDispatch = async () => {
        setBusy(true);
        setNotice(null);
        try {
            const created = await createDispatchPlan();
            setNotice({
                text: `Plan #${created.plan_id}: ${created.fleet_activation.dispatched_trucks} dispatched, ${created.fleet_activation.standby_trucks} standby.`,
                tone: "sage",
            });
            setPage(0);
            await refreshCache();
        } catch {
            setNotice({ text: "Failed to create dispatch plan.", tone: "rust" });
        } finally {
            setBusy(false);
        }
    };

    const handleStop = async (binId: number, action: "collected" | "inaccessible" | "skipped") => {
        if (!assignment) return;
        setBusy(true);
        setNotice(null);
        try {
            await submitStopAction({
                truckId: Number(assignment.truck_id),
                binId,
                action,
                reason: action === "collected" ? undefined : "Blocked / inaccessible",
            });
            setNotice({ text: `Bin #${binId} marked ${action}.`, tone: "sage" });
            await refreshCache();
        } catch {
            setNotice({ text: "Could not save stop action.", tone: "rust" });
        } finally {
            setBusy(false);
        }
    };

    const handleIncident = async (type: "breakdown" | "delay") => {
        if (!assignment) return;
        setBusy(true);
        setNotice(null);
        try {
            const res = await submitDriverIncident({
                truckId: Number(assignment.truck_id),
                type,
                note: type === "breakdown" ? "Driver console report" : "Traffic delay (+20 min)",
            });
            setNotice({ text: res.message, tone: type === "breakdown" ? "rust" : "sage" });
            await refreshCache();
        } catch {
            setNotice({ text: "Could not report incident.", tone: "rust" });
        } finally {
            setBusy(false);
        }
    };

    const stops = useMemo(() => assignment?.stops_json ?? [], [assignment]);
    const remaining = stops.filter((s) => s.status === "planned").length;
    const completed = stops.filter((s) => s.status === "collected").length;
    const missed = stops.filter((s) => s.status === "inaccessible" || s.status === "skipped").length;
    const donePct = stops.length > 0 ? Math.round(((completed + missed) / stops.length) * 100) : 0;
    const nextStop = stops.find((s) => s.status === "planned") ?? null;

    const filteredStops = useMemo(() => {
        const q = search.trim().toLowerCase();
        return stops.filter((s) => {
            if (filter === "planned" && s.status !== "planned") return false;
            if (filter === "done" && s.status === "planned") return false;
            if (q && !s.name.toLowerCase().includes(q) && !String(s.id).includes(q)) return false;
            return true;
        });
    }, [stops, filter, search]);

    const totalPages = Math.max(1, Math.ceil(filteredStops.length / PAGE_SIZE));
    const safePage = Math.min(page, totalPages - 1);
    const pagedStops = filteredStops.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

    const content = (
        <section className="page-main">
            <header className="page-head">
                <div>
                    <div className="eyebrow">Driver Console {isFetching && !isLoading ? "· Syncing…" : ""}</div>
                    <h1>
                        Driver<em>next stop, queue &amp; shift</em>
                    </h1>
                </div>
                <div className="page-tools">
                    <Button variant="primary" size="md" disabled={busy} onClick={() => void handleDispatch()}>
                        {busy ? "Working…" : "+ Dispatch Plan"}
                    </Button>
                </div>
            </header>

            {notice && (
                <div className={`ui-alert ${notice.tone === "rust" ? "tone-rust" : "tone-sage"}`}>
                    {notice.text}
                </div>
            )}
            {isError && <div className="ui-alert tone-rust">Cannot reach /ops/state.</div>}
            {isLoading && <p className="page-note">Loading active route…</p>}

            {!isLoading && !isError && !assignment && (
                <Card>
                    <CardContent className="empty-cta">
                        <h3>No active dispatch plan</h3>
                        <p>Generate a plan to assign trucks and ordered stops.</p>
                        <Button variant="primary" onClick={() => void handleDispatch()}>
                            Generate Dispatch Plan
                        </Button>
                    </CardContent>
                </Card>
            )}

            {assignment && state && (
                <>
                    {/* Truck Switcher Strip */}
                    <div className="drv-truck-tabs">
                        {state.assignments.map((a) => (
                            <button
                                key={a.id}
                                className={`drv-truck-pill${Number(a.truck_id) === Number(assignment.truck_id) ? " active" : ""}`}
                                onClick={() => {
                                    setSelectedTruckId(Number(a.truck_id));
                                    setPage(0);
                                }}
                            >
                                <Icon name="truck" size={14} />
                                <b>{a.truck_code}</b>
                                <small>{a.stops_json.length} stops</small>
                                <Badge variant={a.status === "breakdown" ? "rust" : "sage"}>{a.status}</Badge>
                            </button>
                        ))}
                    </div>

                    {/* Visual Summary Row */}
                    <div className="dash-grid-3">
                        <Card>
                            <CardHeader>
                                <Icon name="checkCircle" size={18} weight="duotone" />
                                <CardTitle>Stop Completion</CardTitle>
                            </CardHeader>
                            <CardContent>
                                <BinStatusDonut
                                    dusk={dusk}
                                    totalLabel={stops.length}
                                    slices={[
                                        { name: "Collected", value: completed, colorKey: "green" },
                                        { name: "Remaining", value: remaining, colorKey: "yellow" },
                                        { name: "Skipped", value: missed, colorKey: "red" },
                                    ]}
                                />
                            </CardContent>
                        </Card>

                        <Card>
                            <CardHeader>
                                <Icon name="gauge" size={18} weight="duotone" />
                                <CardTitle>{assignment.truck_code} Load</CardTitle>
                            </CardHeader>
                            <CardContent>
                                <FleetUtilizationGauge
                                    dusk={dusk}
                                    utilizationPct={Number(assignment.utilization_pct)}
                                    loadKg={Number(assignment.load_kg)}
                                    capacityKg={Number(assignment.capacity_kg)}
                                />
                            </CardContent>
                        </Card>

                        <Card>
                            <CardHeader>
                                <Icon name="clock" size={18} weight="duotone" />
                                <CardTitle>Next Stop &amp; Shift</CardTitle>
                            </CardHeader>
                            <CardContent className="drv-shift-panel">
                                {nextStop ? (
                                    <div className="next-stop-spot">
                                        <div className="next-stop-top">
                                            <Badge variant="ochre">Next #{nextStop.stop_order}</Badge>
                                            <a
                                                className="head-link"
                                                href={`https://www.openstreetmap.org/directions?to=${nextStop.latitude},${nextStop.longitude}`}
                                                target="_blank"
                                                rel="noreferrer"
                                            >
                                                Directions →
                                            </a>
                                        </div>
                                        <b>{nextStop.name}</b>
                                        <small className="mono muted">
                                            {nextStop.fill_level}% full · {Math.round(nextStop.estimated_waste_kg)} kg
                                        </small>
                                        <div className="drv-inc-btns">
                                            <Button
                                                variant="primary"
                                                size="sm"
                                                disabled={busy}
                                                onClick={() => void handleStop(nextStop.id, "collected")}
                                            >
                                                Mark Collected
                                            </Button>
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                disabled={busy}
                                                onClick={() => void handleStop(nextStop.id, "inaccessible")}
                                            >
                                                Skip
                                            </Button>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="next-stop-spot">
                                        <Badge variant="sage">All stops handled</Badge>
                                        <b>Route complete</b>
                                    </div>
                                )}
                                <div className="meter-row">
                                    <span>Shift {Math.round(assignment.duration_min)} min · {Number(assignment.distance_km).toFixed(1)} km</span>
                                    <b>{donePct}%</b>
                                </div>
                                <Progress value={donePct} tone="sage" />
                                <div className="drv-inc-btns">
                                    <Button variant="outline" size="sm" disabled={busy} onClick={() => void handleIncident("delay")}>
                                        Delay
                                    </Button>
                                    <Button variant="danger" size="sm" disabled={busy} onClick={() => void handleIncident("breakdown")}>
                                        Breakdown
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>
                    </div>

                    {/* Compact Paginated Stop Table (NO endless stacked boxes!) */}
                    <Card style={{ marginTop: 14 }}>
                        <CardHeader>
                            <Icon name="list" size={18} weight="duotone" />
                            <CardTitle>Stop Schedule ({filteredStops.length})</CardTitle>
                            <div className="ml-auto table-toolbar">
                                <input
                                    className="compact-search"
                                    type="search"
                                    placeholder="Search bin…"
                                    value={search}
                                    onChange={(e) => {
                                        setSearch(e.target.value);
                                        setPage(0);
                                    }}
                                />
                                <div className="drv-filter-tabs">
                                    {(["all", "planned", "done"] as FilterMode[]).map((f) => (
                                        <button
                                            key={f}
                                            className={`drv-ftab${filter === f ? " active" : ""}`}
                                            onClick={() => {
                                                setFilter(f);
                                                setPage(0);
                                            }}
                                        >
                                            {f === "all" ? "All" : f === "planned" ? "Left" : "Done"}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </CardHeader>
                        <CardContent>
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>#</TableHead>
                                        <TableHead>Bin</TableHead>
                                        <TableHead>Fill</TableHead>
                                        <TableHead>Weight</TableHead>
                                        <TableHead>Status</TableHead>
                                        <TableHead>Map</TableHead>
                                        <TableHead className="text-right">Action</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {pagedStops.map((s) => (
                                        <TableRow key={s.id}>
                                            <TableCell className="mono">{s.stop_order}</TableCell>
                                            <TableCell><b>{s.name}</b></TableCell>
                                            <TableCell className="mono">{s.fill_level}%</TableCell>
                                            <TableCell className="mono">{Math.round(s.estimated_waste_kg)} kg</TableCell>
                                            <TableCell>
                                                <Badge variant={s.status === "collected" ? "sage" : s.status === "planned" ? "ochre" : "rust"}>
                                                    {s.status}
                                                </Badge>
                                            </TableCell>
                                            <TableCell>
                                                <a
                                                    className="head-link"
                                                    href={`https://www.openstreetmap.org/directions?to=${s.latitude},${s.longitude}`}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                >
                                                    Open →
                                                </a>
                                            </TableCell>
                                            <TableCell className="text-right">
                                                <div className="tbl-acts">
                                                    <Button
                                                        variant="primary"
                                                        size="sm"
                                                        disabled={busy || s.status === "collected"}
                                                        onClick={() => void handleStop(s.id, "collected")}
                                                    >
                                                        {s.status === "collected" ? "Done" : "Collect"}
                                                    </Button>
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        disabled={busy || s.status !== "planned"}
                                                        onClick={() => void handleStop(s.id, "inaccessible")}
                                                    >
                                                        Skip
                                                    </Button>
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>

                            <div className="tbl-pager">
                                <span className="mono muted">
                                    Page {safePage + 1} of {totalPages} · {filteredStops.length} stops
                                </span>
                                <div className="drv-inc-btns">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        disabled={safePage === 0}
                                        onClick={() => setPage((p) => Math.max(0, p - 1))}
                                    >
                                        ← Prev
                                    </Button>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        disabled={safePage >= totalPages - 1}
                                        onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                                    >
                                        Next →
                                    </Button>
                                </div>
                            </div>
                        </CardContent>
                    </Card>
                </>
            )}
        </section>
    );

    if (embedded) return content;
    return <main className="hero page" data-light={dusk ? "dusk" : "day"}>{content}</main>;
}
