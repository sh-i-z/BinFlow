import { useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
    Bar,
    BarChart,
    CartesianGrid,
    Cell,
    Legend,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from "recharts";
import "../atlas.css";
import Icon from "../components/layout/Icon";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Progress } from "../components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { useBinPredictionsQuery, useBinsQuery } from "../hooks/useBinFlowQueries";
import { useTheme } from "../hooks/useTheme";
import {
    createBin,
    deleteBin,
    getBinsExportCsvUrl,
    importBinsCsv,
    updateBin,
} from "../services/binService";
import type { Bin, BinPriority, BinStatus, LocationType } from "../types/bin";
import { CHART_COLORS, getChartPalette } from "../utils/chartTheme";

type TabId = "management" | "monitoring" | "predictions";
type SortKey = "id" | "fill_desc" | "last_collected" | "priority";
type PredFilter = "all" | "high_risk" | "overflow";

const PAGE_SIZE = 10;

const fillCategory = (fill: number): { label: string; variant: "sage" | "ochre" | "rust" | "outline"; color: string } => {
    if (fill > 80) return { label: "Critical", variant: "rust", color: CHART_COLORS.binFill.critical };
    if (fill > 60) return { label: "High", variant: "ochre", color: CHART_COLORS.binFill.high };
    if (fill > 30) return { label: "Medium", variant: "ochre", color: CHART_COLORS.binFill.medium };
    return { label: "Low", variant: "sage", color: CHART_COLORS.binFill.low };
};

const priorityBadge = (p?: BinPriority): "sage" | "ochre" | "rust" | "outline" => {
    if (p === "critical") return "rust";
    if (p === "high" || p === "medium") return "ochre";
    return "sage";
};

const fmtDate = (iso?: string | null) => {
    if (!iso) return "—";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
};

function parseCsvText(text: string): Record<string, string>[] {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) return [];
    const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
    return lines.slice(1).map((line) => {
        const vals = line.split(",").map((v) => v.trim().replace(/^"|"$/g, ""));
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => {
            obj[h] = vals[i] ?? "";
        });
        return obj;
    });
}

export default function BinsPage({ embedded = false }: { embedded?: boolean }) {
    const { dusk } = useTheme();
    const pal = getChartPalette(dusk);
    const qc = useQueryClient();

    const { data: bins = [], isLoading, isError, isFetching } = useBinsQuery(15_000);
    const { data: predRes, isLoading: predLoading, isFetching: predFetching } = useBinPredictionsQuery();

    const [tab, setTab] = useState<TabId>("management");
    const [search, setSearch] = useState("");
    const [statusFilter, setStatusFilter] = useState("all");
    const [fillFilter, setFillFilter] = useState("all");
    const [priorityFilter, setPriorityFilter] = useState("all");
    const [sortBy, setSortBy] = useState<SortKey>("fill_desc");
    const [page, setPage] = useState(0);
    const [predFilter, setPredFilter] = useState<PredFilter>("all");

    const [notice, setNotice] = useState<{ text: string; tone: "sage" | "rust" } | null>(null);
    const [modalMode, setModalMode] = useState<"add" | "edit" | "view" | "import" | null>(null);
    const [selectedBin, setSelectedBin] = useState<Bin | null>(null);
    const [busy, setBusy] = useState(false);

    // Form state
    const [name, setName] = useState("");
    const [latitude, setLatitude] = useState("28.6139");
    const [longitude, setLongitude] = useState("77.2090");
    const [fillLevel, setFillLevel] = useState("0");
    const [capacityKg, setCapacityKg] = useState("100");
    const [locationType, setLocationType] = useState<LocationType>("residential");
    const [binStatus, setBinStatus] = useState<BinStatus>("active");
    const [formErr, setFormErr] = useState<string | null>(null);
    const [importResult, setImportResult] = useState<{ inserted: number; failed: number; errors: { row: number; message: string }[] } | null>(null);

    const refresh = async () => {
        await Promise.all([
            qc.invalidateQueries({ queryKey: ["bins"] }),
            qc.invalidateQueries({ queryKey: ["binPredictions"] }),
            qc.invalidateQueries({ queryKey: ["fleetPlan"] }),
        ]);
    };

    const openAdd = () => {
        setFormErr(null);
        setSelectedBin(null);
        setName("");
        setLatitude("28.6139");
        setLongitude("77.2090");
        setFillLevel("0");
        setCapacityKg("100");
        setLocationType("residential");
        setBinStatus("active");
        setModalMode("add");
    };

    const openEdit = (b: Bin) => {
        setFormErr(null);
        setSelectedBin(b);
        setName(b.name);
        setLatitude(String(b.latitude));
        setLongitude(String(b.longitude));
        setFillLevel(String(b.fill_level));
        setCapacityKg(String(b.max_waste_capacity_kg));
        setLocationType(b.location_type ?? "residential");
        setBinStatus(b.status ?? "active");
        setModalMode("edit");
    };

    const handleSaveBin = async (e: FormEvent) => {
        e.preventDefault();
        setFormErr(null);
        const trimmed = name.trim();
        const lat = Number(latitude);
        const lng = Number(longitude);
        const fill = Number(fillLevel);
        const cap = Number(capacityKg);

        if (!trimmed) return setFormErr("Bin name / location is required.");
        if (!Number.isFinite(lat) || lat < -90 || lat > 90) return setFormErr("Latitude must be between -90 and 90.");
        if (!Number.isFinite(lng) || lng < -180 || lng > 180) return setFormErr("Longitude must be between -180 and 180.");
        if (!Number.isFinite(fill) || fill < 0 || fill > 100) return setFormErr("Fill level must be between 0 and 100.");
        if (!Number.isFinite(cap) || cap <= 0) return setFormErr("Capacity must be greater than 0.");

        setBusy(true);
        try {
            if (modalMode === "edit" && selectedBin) {
                await updateBin(selectedBin.id, {
                    name: trimmed,
                    latitude: lat,
                    longitude: lng,
                    fill_level: fill,
                    max_waste_capacity_kg: cap,
                    waste_type: "general",
                    location_type: locationType,
                    status: binStatus,
                });
                setNotice({ text: `Updated bin #${selectedBin.id} (${trimmed}).`, tone: "sage" });
            } else {
                const created = await createBin({
                    name: trimmed,
                    latitude: lat,
                    longitude: lng,
                    fill_level: fill,
                    max_waste_capacity_kg: cap,
                    waste_type: "general",
                    location_type: locationType,
                    status: binStatus,
                });
                setNotice({ text: `Added bin #${created.id} (${created.name}).`, tone: "sage" });
            }
            setModalMode(null);
            await refresh();
        } catch (err) {
            setFormErr(err instanceof Error ? err.message : "Failed to save bin.");
        } finally {
            setBusy(false);
        }
    };

    const toggleActive = async (b: Bin) => {
        const next: BinStatus = b.status === "inactive" ? "active" : "inactive";
        setBusy(true);
        try {
            await updateBin(b.id, { status: next });
            setNotice({
                text: `Bin #${b.id} ${next === "active" ? "activated" : "deactivated (history preserved)"}.`,
                tone: "sage",
            });
            await refresh();
        } catch (err) {
            setNotice({ text: err instanceof Error ? err.message : "Status update failed.", tone: "rust" });
        } finally {
            setBusy(false);
        }
    };

    const handleDeleteBin = async (b: Bin) => {
        const ok = window.confirm(`Permanently delete Bin #${b.id} (${b.name})? This cannot be undone.`);
        if (!ok) return;
        setBusy(true);
        try {
            await deleteBin(b.id);
            setNotice({ text: `Deleted bin #${b.id} (${b.name}).`, tone: "sage" });
            if (modalMode === "view") setModalMode(null);
            await refresh();
        } catch (err) {
            setNotice({ text: err instanceof Error ? err.message : "Delete failed.", tone: "rust" });
        } finally {
            setBusy(false);
        }
    };

    const handleCsvFile = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setFormErr(null);
        setImportResult(null);
        try {
            const text = await file.text();
            const rows = parseCsvText(text);
            if (rows.length === 0) {
                setFormErr("CSV file is empty or missing header row.");
                return;
            }
            setBusy(true);
            const res = await importBinsCsv(rows);
            setImportResult(res);
            await refresh();
        } catch (err) {
            setFormErr(err instanceof Error ? err.message : "CSV import failed.");
        } finally {
            setBusy(false);
        }
    };

    // Filtered & sorted bins
    const filteredBins = useMemo(() => {
        const q = search.trim().toLowerCase();
        const priorityRank: Record<string, number> = { critical: 1, high: 2, medium: 3, low: 4 };

        const list = bins.filter((b) => {
            if (q && !b.name.toLowerCase().includes(q) && !String(b.id).includes(q)) return false;
            if (statusFilter !== "all" && (b.status ?? "active") !== statusFilter) return false;
            if (priorityFilter !== "all" && (b.priority ?? "low") !== priorityFilter) return false;
            if (fillFilter === "low" && b.fill_level > 30) return false;
            if (fillFilter === "medium" && (b.fill_level <= 30 || b.fill_level > 60)) return false;
            if (fillFilter === "high" && (b.fill_level <= 60 || b.fill_level > 80)) return false;
            if (fillFilter === "critical" && b.fill_level <= 80) return false;
            return true;
        });

        list.sort((a, b) => {
            if (sortBy === "fill_desc") return b.fill_level - a.fill_level;
            if (sortBy === "priority") return (priorityRank[a.priority ?? "low"] ?? 4) - (priorityRank[b.priority ?? "low"] ?? 4) || b.fill_level - a.fill_level;
            if (sortBy === "last_collected") return (b.last_collected_at ?? "").localeCompare(a.last_collected_at ?? "");
            return a.id - b.id;
        });
        return list;
    }, [bins, search, statusFilter, fillFilter, priorityFilter, sortBy]);

    const totalPages = Math.max(1, Math.ceil(filteredBins.length / PAGE_SIZE));
    const safePage = Math.min(page, totalPages - 1);
    const pagedBins = filteredBins.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

    // Live Monitoring KPIs & distribution (0-30, 31-60, 61-80, >80)
    const activeBinsCount = bins.filter((b) => b.status !== "inactive").length;
    const criticalBinsCount = bins.filter((b) => b.fill_level > 80).length;
    const avgFill = bins.length > 0 ? Math.round(bins.reduce((s, b) => s + b.fill_level, 0) / bins.length) : 0;

    const distData = useMemo(() => {
        const counts = [0, 0, 0, 0];
        for (const b of bins) {
            if (b.fill_level > 80) counts[3]++;
            else if (b.fill_level > 60) counts[2]++;
            else if (b.fill_level > 30) counts[1]++;
            else counts[0]++;
        }
        return [
            { name: "Low (0–30%)", count: counts[0], color: CHART_COLORS.binFill.low },
            { name: "Medium (31–60%)", count: counts[1], color: CHART_COLORS.binFill.medium },
            { name: "High (61–80%)", count: counts[2], color: CHART_COLORS.binFill.high },
            { name: "Critical (>80%)", count: counts[3], color: CHART_COLORS.binFill.critical },
        ];
    }, [bins]);

    const filteredPreds = useMemo(() => {
        const rows = predRes?.predictions ?? [];
        if (predFilter === "high_risk") return rows.filter((r) => r.overflow_probability >= 0.4);
        if (predFilter === "overflow") return rows.filter((r) => r.predicted_24h >= 100);
        return rows;
    }, [predRes, predFilter]);

    const predChartData = useMemo(
        () =>
            (predRes?.predictions ?? []).slice(0, 12).map((r) => ({
                name: `#${r.bin_id}`,
                Current: r.current_fill,
                Predicted24h: r.predicted_24h,
            })),
        [predRes]
    );

    const content = (
        <section className="page-main">
            <header className="page-head">
                <div>
                    <div className="eyebrow">Bins {isFetching && !isLoading ? "· Syncing…" : ""}</div>
                    <h1>
                        Bins<em>management, live monitoring &amp; ML predictions</em>
                    </h1>
                </div>
                <div className="page-tools">
                    <Button variant="outline" size="sm" onClick={() => { setFormErr(null); setImportResult(null); setModalMode("import"); }}>
                        Import CSV
                    </Button>
                    <a className="ui-btn ui-btn-outline ui-btn-sm" href={getBinsExportCsvUrl()} download>
                        Export CSV
                    </a>
                    <Button variant="primary" size="sm" onClick={openAdd}>
                        + Add Bin
                    </Button>
                </div>
            </header>

            {notice && <div className={`ui-alert tone-${notice.tone}`}>{notice.text}</div>}
            {isError && <div className="ui-alert tone-rust">Cannot load bins from backend API.</div>}

            {/* Single unified layout: LEFT = Tabs + Filters + Active Table | RIGHT = 2x2 KPIs + recycle_bin.gif */}
            <div className="bins-hero-split">
                <div className="bins-hero-left">
                    {/* Exactly 3 Modules Tabs */}
                    <div className="drv-truck-tabs" style={{ marginTop: 0 }}>
                        <button className={`drv-truck-pill${tab === "management" ? " active" : ""}`} onClick={() => setTab("management")}>
                            <Icon name="bins" size={16} weight="duotone" /> <b>1. Bin Management</b>
                        </button>
                        <button className={`drv-truck-pill${tab === "monitoring" ? " active" : ""}`} onClick={() => setTab("monitoring")}>
                            <Icon name="activity" size={16} weight="duotone" /> <b>2. Live Bin Monitoring</b>
                        </button>
                        <button className={`drv-truck-pill${tab === "predictions" ? " active" : ""}`} onClick={() => setTab("predictions")}>
                            <Icon name="brain" size={16} weight="duotone" /> <b>3. ML Predictions</b>
                        </button>
                    </div>

                    {/* SHARED FILTERS FOR MANAGEMENT & MONITORING */}
                    {tab !== "predictions" && (
                        <div className="bins-filter-bar">
                            <input
                                className="compact-search"
                                style={{ width: 190 }}
                                type="search"
                                placeholder="Search Bin ID or name…"
                                value={search}
                                onChange={(e) => { setSearch(e.target.value); setPage(0); }}
                            />
                            <select className="ops-select" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }}>
                        <option value="all">All statuses</option>
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                    </select>
                    <select className="ops-select" value={fillFilter} onChange={(e) => { setFillFilter(e.target.value); setPage(0); }}>
                        <option value="all">All fill levels</option>
                        <option value="low">Low (0–30%)</option>
                        <option value="medium">Medium (31–60%)</option>
                        <option value="high">High (61–80%)</option>
                        <option value="critical">Critical (&gt;80%)</option>
                    </select>
                    <select className="ops-select" value={priorityFilter} onChange={(e) => { setPriorityFilter(e.target.value); setPage(0); }}>
                        <option value="all">All priorities</option>
                        <option value="critical">Critical</option>
                        <option value="high">High</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low</option>
                    </select>
                    <select className="ops-select" value={sortBy} onChange={(e) => setSortBy(e.target.value as SortKey)}>
                        <option value="fill_desc">Sort: Highest Fill</option>
                        <option value="priority">Sort: Priority / Risk</option>
                        <option value="last_collected">Sort: Last Collection</option>
                        <option value="id">Sort: Bin ID</option>
                    </select>
                </div>
            )}

            {/* MODULE 1: BIN MANAGEMENT */}
            {tab === "management" && (
                <Card style={{ marginTop: 14 }}>
                    <CardHeader>
                        <Icon name="bins" size={18} weight="duotone" />
                        <CardTitle>Bin Registry ({filteredBins.length})</CardTitle>
                        <Badge variant="outline" className="ml-auto">Soft deactivation preserves history</Badge>
                    </CardHeader>
                    <CardContent>
                        {isLoading ? (
                            <p className="chart-empty">Loading bins…</p>
                        ) : pagedBins.length === 0 ? (
                            <p className="chart-empty">No bins match the current filters.</p>
                        ) : (
                            <>
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>Bin ID</TableHead>
                                            <TableHead>Location</TableHead>
                                            <TableHead>Waste</TableHead>
                                            <TableHead>Capacity</TableHead>
                                            <TableHead>Fill</TableHead>
                                            <TableHead>Priority</TableHead>
                                            <TableHead>Status</TableHead>
                                            <TableHead className="text-right">Actions</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {pagedBins.map((b) => (
                                            <TableRow key={b.id}>
                                                <TableCell className="mono">#{b.id}</TableCell>
                                                <TableCell><b>{b.name}</b></TableCell>
                                                <TableCell className="mono">{b.waste_type ?? "general"}</TableCell>
                                                <TableCell className="mono">{b.max_waste_capacity_kg} kg</TableCell>
                                                <TableCell className="mono">{b.fill_level}%</TableCell>
                                                <TableCell><Badge variant={priorityBadge(b.priority)}>{b.priority ?? "low"}</Badge></TableCell>
                                                <TableCell><Badge variant={b.status === "inactive" ? "outline" : "sage"}>{b.status ?? "active"}</Badge></TableCell>
                                                <TableCell className="text-right">
                                                    <div className="tbl-acts">
                                                        <Button variant="ghost" size="sm" onClick={() => { setSelectedBin(b); setModalMode("view"); }}>View</Button>
                                                        <Button variant="outline" size="sm" onClick={() => openEdit(b)}>Edit</Button>
                                                        <Button
                                                            variant={b.status === "inactive" ? "primary" : "outline"}
                                                            size="sm"
                                                            disabled={busy}
                                                            onClick={() => void toggleActive(b)}
                                                        >
                                                            {b.status === "inactive" ? "Activate" : "Deactivate"}
                                                        </Button>
                                                        <Button
                                                            variant="danger"
                                                            size="sm"
                                                            disabled={busy}
                                                            onClick={() => void handleDeleteBin(b)}
                                                        >
                                                            Delete
                                                        </Button>
                                                    </div>
                                                </TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                                <div className="tbl-pager">
                                    <span className="mono muted">Page {safePage + 1} of {totalPages} · {filteredBins.length} bins</span>
                                    <div className="drv-inc-btns">
                                        <Button variant="outline" size="sm" disabled={safePage === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>← Prev</Button>
                                        <Button variant="outline" size="sm" disabled={safePage >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}>Next →</Button>
                                    </div>
                                </div>
                            </>
                        )}
                    </CardContent>
                </Card>
            )}

            {/* MODULE 2: LIVE BIN MONITORING */}
            {tab === "monitoring" && (
                <>
                    <div className="kpi-grid-4" style={{ marginTop: 14 }}>
                        <Card><CardContent className="kpi-body"><span className="kpi-ico tone-charcoal"><Icon name="hex" size={18} /></span><div><div className="kpi-val">{bins.length}</div><div className="kpi-lbl">Total bins</div></div></CardContent></Card>
                        <Card><CardContent className="kpi-body"><span className="kpi-ico tone-sage"><Icon name="truck" size={18} /></span><div><div className="kpi-val">{activeBinsCount}</div><div className="kpi-lbl">Active bins</div></div></CardContent></Card>
                        <Card><CardContent className="kpi-body"><span className="kpi-ico tone-rust"><Icon name="flame" size={18} /></span><div><div className="kpi-val">{criticalBinsCount}</div><div className="kpi-lbl">Critical (&gt;80%)</div></div></CardContent></Card>
                        <Card><CardContent className="kpi-body"><span className="kpi-ico tone-ochre"><Icon name="ruler" size={18} /></span><div><div className="kpi-val">{avgFill}%</div><div className="kpi-lbl">Average fill</div></div></CardContent></Card>
                    </div>

                    <Card style={{ marginTop: 14 }}>
                        <CardHeader>
                            <Icon name="analytics" size={18} weight="duotone" />
                            <CardTitle>Fill-Level Distribution</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <ResponsiveContainer width="100%" height={205}>
                                <BarChart data={distData} margin={{ top: 10, right: 12, left: -14, bottom: 2 }}>
                                    <CartesianGrid stroke={pal.grid} strokeDasharray="3 3" vertical={false} />
                                    <XAxis dataKey="name" tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                                    <YAxis tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                                    <Tooltip contentStyle={{ background: pal.tooltipBg, border: `1px solid ${pal.tooltipBorder}`, borderRadius: 8, fontSize: 12 }} />
                                    <Bar dataKey="count" name="Bins" radius={[5, 5, 0, 0]} maxBarSize={52}>
                                        {distData.map((d) => <Cell key={d.name} fill={d.color} />)}
                                    </Bar>
                                </BarChart>
                            </ResponsiveContainer>
                        </CardContent>
                    </Card>

                    <Card style={{ marginTop: 14 }}>
                        <CardHeader>
                            <Icon name="activity" size={18} weight="duotone" />
                            <CardTitle>Live Monitoring Table</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>Bin ID</TableHead>
                                        <TableHead>Location</TableHead>
                                        <TableHead>Waste Type</TableHead>
                                        <TableHead style={{ minWidth: 140 }}>Current Fill</TableHead>
                                        <TableHead>Status</TableHead>
                                        <TableHead>Collection Priority</TableHead>
                                        <TableHead>Last Collection</TableHead>
                                        <TableHead className="text-right">Actions</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {pagedBins.map((b) => {
                                        const cat = fillCategory(b.fill_level);
                                        return (
                                            <TableRow key={b.id}>
                                                <TableCell className="mono">#{b.id}</TableCell>
                                                <TableCell><b>{b.name}</b></TableCell>
                                                <TableCell className="mono">{b.waste_type ?? "general"}</TableCell>
                                                <TableCell>
                                                    <div className="meter-row"><span>{b.fill_level}%</span></div>
                                                    <Progress value={b.fill_level} tone={b.fill_level > 80 ? "rust" : b.fill_level > 60 ? "ochre" : "sage"} />
                                                </TableCell>
                                                <TableCell><Badge variant={cat.variant}>{cat.label}</Badge></TableCell>
                                                <TableCell><Badge variant={priorityBadge(b.priority)}>{b.priority ?? "low"}</Badge></TableCell>
                                                <TableCell className="mono">{fmtDate(b.last_collected_at)}</TableCell>
                                                <TableCell className="text-right">
                                                    <div className="tbl-acts">
                                                        <Button variant="ghost" size="sm" onClick={() => { setSelectedBin(b); setModalMode("view"); }}>View</Button>
                                                        <Button variant="outline" size="sm" onClick={() => openEdit(b)}>Edit</Button>
                                                    </div>
                                                </TableCell>
                                            </TableRow>
                                        );
                                    })}
                                </TableBody>
                            </Table>
                        </CardContent>
                    </Card>
                </>
            )}

            {/* MODULE 3: ML PREDICTIONS */}
            {tab === "predictions" && (
                <>
                    {predLoading || predFetching ? (
                        <p className="page-note">Loading ML predictions from FastAPI…</p>
                    ) : null}

                    {predRes?.source !== "fastapi" ? (
                        <Card style={{ marginTop: 14 }}>
                            <CardContent className="empty-cta">
                                <Badge variant="rust">Service Unavailable</Badge>
                                <h3>Real ML prediction service is offline</h3>
                                <p>{predRes?.message ?? "Start ml/serve.py to serve live 6h / 12h / 24h fill forecasts and overflow probabilities. Fallback values are never disguised as ML predictions."}</p>
                            </CardContent>
                        </Card>
                    ) : (
                        <>
                            <Card style={{ marginTop: 14 }}>
                                <CardHeader>
                                    <Icon name="brain" size={18} weight="duotone" />
                                    <CardTitle>Current vs Predicted 24h Fill (Top 12 bins)</CardTitle>
                                    <Badge variant="sage" className="ml-auto">Model: {predRes.model_name}</Badge>
                                </CardHeader>
                                <CardContent>
                                    <ResponsiveContainer width="100%" height={230}>
                                        <BarChart data={predChartData} margin={{ top: 10, right: 12, left: -12, bottom: 2 }}>
                                            <CartesianGrid stroke={pal.grid} strokeDasharray="3 3" vertical={false} />
                                            <XAxis dataKey="name" tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                                            <YAxis tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} unit="%" />
                                            <Tooltip contentStyle={{ background: pal.tooltipBg, border: `1px solid ${pal.tooltipBorder}`, borderRadius: 8, fontSize: 12 }} />
                                            <Legend wrapperStyle={{ fontSize: 11 }} />
                                            <Bar dataKey="Current" fill={CHART_COLORS.mlRegression.mae} radius={[4, 4, 0, 0]} maxBarSize={24} />
                                            <Bar dataKey="Predicted24h" name="Predicted 24h" fill={CHART_COLORS.mlRegression.rmse} radius={[4, 4, 0, 0]} maxBarSize={24} />
                                        </BarChart>
                                    </ResponsiveContainer>
                                </CardContent>
                            </Card>

                            <Card style={{ marginTop: 14 }}>
                                <CardHeader>
                                    <Icon name="list" size={18} weight="duotone" />
                                    <CardTitle>ML Predictions Table ({filteredPreds.length})</CardTitle>
                                    <div className="ml-auto drv-filter-tabs">
                                        {(["all", "high_risk", "overflow"] as PredFilter[]).map((f) => (
                                            <button key={f} className={`drv-ftab${predFilter === f ? " active" : ""}`} onClick={() => setPredFilter(f)}>
                                                {f === "all" ? "All" : f === "high_risk" ? "High Risk" : "Pred Overflow"}
                                            </button>
                                        ))}
                                    </div>
                                </CardHeader>
                                <CardContent>
                                    <Table>
                                        <TableHeader>
                                            <TableRow>
                                                <TableHead>Bin</TableHead>
                                                <TableHead>Current</TableHead>
                                                <TableHead>+6h</TableHead>
                                                <TableHead>+12h</TableHead>
                                                <TableHead>+24h</TableHead>
                                                <TableHead>Overflow Prob</TableHead>
                                                <TableHead className="text-right">Time to 80%</TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {filteredPreds.slice(0, 25).map((r) => (
                                                <TableRow key={r.bin_id}>
                                                    <TableCell><b>#{r.bin_id}</b> {r.name}</TableCell>
                                                    <TableCell className="mono">{r.current_fill}%</TableCell>
                                                    <TableCell className="mono">{r.predicted_6h}%</TableCell>
                                                    <TableCell className="mono">{r.predicted_12h}%</TableCell>
                                                    <TableCell className="mono strong">{r.predicted_24h}%</TableCell>
                                                    <TableCell>
                                                        <Badge variant={r.overflow_probability >= 0.4 ? "rust" : "sage"}>
                                                            {Math.round(r.overflow_probability * 100)}%
                                                        </Badge>
                                                    </TableCell>
                                                    <TableCell className="mono text-right">
                                                        {r.hours_to_critical_80 === 0 ? "Critical now" : r.hours_to_critical_80 !== null ? `${r.hours_to_critical_80}h` : "—"}
                                                    </TableCell>
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                </Table>
                            </CardContent>
                        </Card>
                    </>
                )}
            </>
        )}
    </div>

    <div className="bins-hero-right">
        <div className="bins-kpi-2x2">
            <Card>
                <CardContent className="kpi-body">
                    <span className="kpi-ico tone-charcoal"><Icon name="bins" size={18} weight="duotone" /></span>
                    <div>
                        <div className="kpi-val">{bins.length}</div>
                        <div className="kpi-lbl">Total Bins</div>
                    </div>
                </CardContent>
            </Card>
            <Card>
                <CardContent className="kpi-body">
                    <span className="kpi-ico tone-sage"><Icon name="checkCircle" size={18} weight="duotone" /></span>
                    <div>
                        <div className="kpi-val">{activeBinsCount}</div>
                        <div className="kpi-lbl">Active Bins</div>
                    </div>
                </CardContent>
            </Card>
            <Card>
                <CardContent className="kpi-body">
                    <span className="kpi-ico tone-rust"><Icon name="warning" size={18} weight="duotone" /></span>
                    <div>
                        <div className="kpi-val">{criticalBinsCount}</div>
                        <div className="kpi-lbl">Critical (&gt;80%)</div>
                    </div>
                </CardContent>
            </Card>
            <Card>
                <CardContent className="kpi-body">
                    <span className="kpi-ico tone-ochre"><Icon name="gauge" size={18} weight="duotone" /></span>
                    <div>
                        <div className="kpi-val">{avgFill}%</div>
                        <div className="kpi-lbl">Average Fill</div>
                    </div>
                </CardContent>
            </Card>
        </div>
        <div className="bins-recycle-wrap">
            <img
                src="/recycle_bin.gif"
                alt="Animated recycle bin"
                className="bins-recycle-gif"
            />
        </div>
    </div>
</div>

            {/* Add / Edit Modal */}
            {(modalMode === "add" || modalMode === "edit") && (
                <div className="modal-backdrop" role="dialog" aria-modal="true">
                    <div className="modal-card">
                        <div className="modal-head">
                            <h3>{modalMode === "edit" ? `Edit Bin #${selectedBin?.id}` : "Add New Bin"}</h3>
                            <button type="button" className="modal-close" aria-label="Close modal" onClick={() => setModalMode(null)}>
                                <Icon name="close" size={18} weight="bold" />
                            </button>
                        </div>
                        {formErr && <div className="ui-alert tone-rust" style={{ marginTop: 8 }}>{formErr}</div>}
                        <form className="modal-form" onSubmit={(e) => void handleSaveBin(e)}>
                            <label><span>Name / Location *</span><input value={name} onChange={(e) => setName(e.target.value)} required /></label>
                            <div className="modal-row-2">
                                <label><span>Latitude *</span><input type="number" step="0.0001" value={latitude} onChange={(e) => setLatitude(e.target.value)} required /></label>
                                <label><span>Longitude *</span><input type="number" step="0.0001" value={longitude} onChange={(e) => setLongitude(e.target.value)} required /></label>
                            </div>
                            <div className="modal-row-2">
                                <label><span>Fill Level (%)</span><input type="number" min={0} max={100} value={fillLevel} onChange={(e) => setFillLevel(e.target.value)} required /></label>
                                <label><span>Capacity (kg)</span><input type="number" min={1} value={capacityKg} onChange={(e) => setCapacityKg(e.target.value)} required /></label>
                            </div>
                            <label>
                                <span>Status</span>
                                <select value={binStatus} onChange={(e) => setBinStatus(e.target.value as BinStatus)}>
                                    <option value="active">Active</option>
                                    <option value="inactive">Inactive</option>
                                </select>
                            </label>
                            <div className="modal-actions">
                                <Button type="button" variant="outline" onClick={() => setModalMode(null)}>Cancel</Button>
                                <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : "Save Bin"}</Button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* View Details Modal */}
            {modalMode === "view" && selectedBin && (
                <div className="modal-backdrop" role="dialog" aria-modal="true">
                    <div className="modal-card">
                        <div className="modal-head">
                            <h3>Bin #{selectedBin.id} — {selectedBin.name}</h3>
                            <button type="button" className="modal-close" aria-label="Close modal" onClick={() => setModalMode(null)}>
                                <Icon name="close" size={18} weight="bold" />
                            </button>
                        </div>
                        <div className="modal-form">
                            <p className="mono muted">Coords: {selectedBin.latitude}, {selectedBin.longitude}</p>
                            <p>Location type: <b>{selectedBin.location_type ?? "residential"}</b></p>
                            <p>Capacity: <b>{selectedBin.max_waste_capacity_kg} kg</b> · Current fill: <b>{selectedBin.fill_level}%</b></p>
                            <p>Priority: <Badge variant={priorityBadge(selectedBin.priority)}>{selectedBin.priority ?? "low"}</Badge> · Status: <Badge variant={selectedBin.status === "inactive" ? "outline" : "sage"}>{selectedBin.status ?? "active"}</Badge></p>
                            <p>Last collection: <b>{fmtDate(selectedBin.last_collected_at)}</b></p>
                            <div className="modal-actions">
                                <Button variant="danger" disabled={busy} onClick={() => void handleDeleteBin(selectedBin)}>Delete</Button>
                                <Button variant="outline" onClick={() => setModalMode(null)}>Close</Button>
                                <Button variant="primary" onClick={() => openEdit(selectedBin)}>Edit Bin</Button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* CSV Import Modal */}
            {modalMode === "import" && (
                <div className="modal-backdrop" role="dialog" aria-modal="true">
                    <div className="modal-card">
                        <div className="modal-head">
                            <h3>Bulk Import Bins (CSV)</h3>
                            <button type="button" className="modal-close" aria-label="Close modal" onClick={() => setModalMode(null)}>
                                <Icon name="close" size={18} weight="bold" />
                            </button>
                        </div>
                        <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                            Required columns: <code>name,latitude,longitude,fill_level</code> (optional: <code>max_waste_capacity_kg,waste_type,location_type,status</code>).
                        </p>
                        {formErr && <div className="ui-alert tone-rust">{formErr}</div>}
                        <input type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => void handleCsvFile(e)} style={{ marginTop: 12 }} />
                        {importResult && (
                            <div className="ui-alert tone-sage" style={{ marginTop: 12 }}>
                                Imported <b>{importResult.inserted}</b> row(s). Failed: <b>{importResult.failed}</b>.
                                {importResult.errors.slice(0, 5).map((err) => (
                                    <div key={err.row} style={{ fontSize: 11 }}>Row {err.row}: {err.message}</div>
                                ))}
                            </div>
                        )}
                        <div className="modal-actions">
                            <Button variant="outline" onClick={() => setModalMode(null)}>Close</Button>
                        </div>
                    </div>
                </div>
            )}
        </section>
    );

    if (embedded) return content;
    return <main className="hero page" data-light={dusk ? "dusk" : "day"}>{content}</main>;
}
