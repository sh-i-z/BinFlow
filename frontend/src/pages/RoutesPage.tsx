import { useCallback, useEffect, useState, type FormEvent } from "react";
import "../atlas.css";
import Icon from "../components/layout/Icon";
import PageNav from "../components/layout/PageNav";
import { getAppConfig } from "../services/configService";
import { getOptimization, getSimulation30 } from "../services/optimizationService";
import type {
    DailyAverageMetrics,
    OptimizationReport,
    PlanMetrics,
    PlannedRoute,
    Simulation30Report,
} from "../types/optimization";

const hm = (min: number) => {
    const m = Math.max(0, Math.round(min));
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
};

const pctChange = (base: number, now: number) =>
    base === 0 ? (now === 0 ? 0 : 100) : ((now - base) / base) * 100;

const describeLowerIsBetter = (
    savedLabel: string,
    extraLabel: string,
    base: number,
    now: number
) => {
    if (base === now) {
        return { label: `${savedLabel.split(" ")[0]} vs base`, value: "0.0%", cls: "n" };
    }
    const delta = pctChange(base, now);
    if (delta < 0) {
        return { label: savedLabel, value: `${delta.toFixed(1)}%`, cls: "g" };
    }
    return { label: extraLabel, value: `+${delta.toFixed(1)}%`, cls: "x" };
};

type SimRow = {
    label: string;
    key: keyof DailyAverageMetrics;
    fmt: (n: number) => string;
    better: "lower" | "higher" | "none";
};

const SIM_ROWS: SimRow[] = [
    { label: "Trucks used / day", key: "trucks_used", fmt: (n) => n.toFixed(2), better: "lower" },
    { label: "Distance / day", key: "distance_km", fmt: (n) => `${n.toFixed(1)} km`, better: "lower" },
    { label: "Fleet time / day", key: "fleet_time_min", fmt: hm, better: "lower" },
    { label: "Fuel cost / day", key: "fuel_cost", fmt: (n) => `₹${Math.round(n)}`, better: "lower" },
    { label: "Total cost / day", key: "total_cost", fmt: (n) => `₹${Math.round(n)}`, better: "lower" },
    { label: "Bins collected / day", key: "bins_collected", fmt: (n) => n.toFixed(1), better: "none" },
    { label: "Overflow events / day", key: "overflows", fmt: (n) => n.toFixed(2), better: "lower" },
];

type LiveRow = {
    label: string;
    key: keyof PlanMetrics;
    fmt: (n: number) => string;
    better: "lower" | "higher" | "none";
};

const LIVE_ROWS: LiveRow[] = [
    { label: "Trucks used", key: "trucks_used", fmt: String, better: "lower" },
    { label: "Total distance", key: "distance_km", fmt: (n) => `${n.toFixed(1)} km`, better: "lower" },
    { label: "Fleet time (all trucks)", key: "fleet_time_min", fmt: hm, better: "lower" },
    { label: "Fuel cost (est.)", key: "fuel_cost", fmt: (n) => `₹${Math.round(n)}`, better: "lower" },
    { label: "Total cost (fuel + truck)", key: "total_cost", fmt: (n) => `₹${Math.round(n)}`, better: "lower" },
    { label: "Bins collected", key: "bins_collected", fmt: String, better: "none" },
    { label: "Unserved candidate bins", key: "unassigned_bins", fmt: String, better: "lower" },
    { label: "Collection rounds", key: "rounds", fmt: String, better: "none" },
    { label: "Truck utilization", key: "utilization_pct", fmt: (n) => `${n}%`, better: "higher" },
];

function MiniMap({ route }: { route: PlannedRoute }) {
    const W = 220;
    const H = 120;
    const pad = 14;
    if (route.points.length === 0) return null;

    const pt = ([x, y]: [number, number]) =>
        `${pad + x * (W - pad * 2)},${pad + y * (H - pad * 2)}`;
    const line = route.points.map(pt).join(" ");
    const [dx, dy] = pt(route.points[0]).split(",").map(Number);

    return (
        <svg
            className="mini"
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`Route map for ${route.truck_code} round ${route.round}`}
        >
            <g className="mini-grid">
                {[1, 2, 3].map((n) => (
                    <line key={`v${n}`} x1={(W / 4) * n} y1="0" x2={(W / 4) * n} y2={H} />
                ))}
                {[1, 2].map((n) => (
                    <line key={`h${n}`} x1="0" y1={(H / 3) * n} x2={W} y2={(H / 3) * n} />
                ))}
            </g>
            <polyline className="mini-line" points={line} />
            {route.points.slice(1, -1).map((p, n) => {
                const [x, y] = pt(p).split(",").map(Number);
                return <circle key={n} className="mini-stop" cx={x} cy={y} r="3.5" />;
            })}
            <rect className="mini-depot" x={dx - 5} y={dy - 5} width="10" height="10" rx="1.5" />
        </svg>
    );
}

export default function RoutesPage() {
    const [report, setReport] = useState<OptimizationReport | null>(null);
    const [sim30, setSim30] = useState<Simulation30Report | null>(null);
    const [simLoading, setSimLoading] = useState(true);
    const [simError, setSimError] = useState(false);

    const [threshold, setThreshold] = useState("60");
    const [fuelPrice, setFuelPrice] = useState("95");
    const [truckCost, setTruckCost] = useState("2500");

    const [refreshMs, setRefreshMs] = useState(7000);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [dusk, setDusk] = useState(false);

    const refreshLive = useCallback(async () => {
        try {
            const data = await getOptimization();
            setReport(data);
            setError(false);
        } catch (e) {
            console.error("Error fetching optimization:", e);
            setError(true);
        } finally {
            setLoading(false);
        }
    }, []);

    const runSim = useCallback(async (t?: number, fp?: number, tc?: number) => {
        setSimLoading(true);
        setSimError(false);
        try {
            const data = await getSimulation30({
                threshold: t,
                fuelPrice: fp,
                truckCost: tc,
            });
            setSim30(data);
        } catch (e) {
            console.error("Error running 30-day simulation:", e);
            setSimError(true);
        } finally {
            setSimLoading(false);
        }
    }, []);

    useEffect(() => {
        let cancelled = false;

        async function init() {
            try {
                const [cfg, liveData, simData] = await Promise.all([
                    getAppConfig(),
                    getOptimization(),
                    getSimulation30(),
                ]);
                if (cancelled) return;
                setRefreshMs(cfg.simulation.refreshMs);
                setThreshold(String(cfg.routing.minCollectFill));
                setFuelPrice(String(cfg.routing.fuelCostPerLitre));
                setTruckCost(String(cfg.routing.truckCostPerDay));
                setReport(liveData);
                setSim30(simData);
                setError(false);
                setSimError(false);
            } catch (e) {
                if (cancelled) return;
                console.error("Error initializing routes page:", e);
                setError(true);
                setSimError(true);
            } finally {
                if (!cancelled) {
                    setLoading(false);
                    setSimLoading(false);
                }
            }
        }

        void init();
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        const id = setInterval(() => {
            void refreshLive();
        }, refreshMs);
        return () => clearInterval(id);
    }, [refreshLive, refreshMs]);

    useEffect(() => {
        document.body.style.background = dusk ? "#14170f" : "";
        return () => {
            document.body.style.background = "";
        };
    }, [dusk]);

    const handleRerun = (e: FormEvent) => {
        e.preventDefault();
        const t = Number(threshold);
        const fp = Number(fuelPrice);
        const tc = Number(truckCost);
        if (!Number.isFinite(t) || t < 1 || t > 100) return;
        if (!Number.isFinite(fp) || fp < 0) return;
        if (!Number.isFinite(tc) || tc < 0) return;
        void runSim(t, fp, tc);
    };

    const i = (n: number) => ({ ["--i" as string]: n });

    const sb = sim30?.baseline;
    const s3 = sim30?.every_3_days;
    const sf = sim30?.binflow;
    const simCostCmp = sb && sf ? describeLowerIsBetter("Cost saved", "Extra cost", sb.total_cost, sf.total_cost) : null;
    const simFuelCmp = sb && sf ? describeLowerIsBetter("Fuel saved", "Extra fuel", sb.fuel_cost, sf.fuel_cost) : null;
    const simDistCmp = sb && sf ? describeLowerIsBetter("Distance saved", "Extra distance", sb.distance_km, sf.distance_km) : null;
    const simOvCmp = sb && sf ? describeLowerIsBetter("Overflow change", "Overflow increase", sb.overflows, sf.overflows) : null;

    const simStats =
        sb && sf && simCostCmp && simFuelCmp && simDistCmp && simOvCmp
            ? [
                { icon: "ruler", label: simCostCmp.label, value: simCostCmp.value, cls: simCostCmp.cls },
                { icon: "time", label: simFuelCmp.label, value: simFuelCmp.value, cls: simFuelCmp.cls },
                { icon: "truck", label: simDistCmp.label, value: simDistCmp.value, cls: simDistCmp.cls },
                { icon: "flame", label: "Overflows / day", value: `${sf.overflows.toFixed(2)} vs ${sb.overflows.toFixed(2)}`, cls: simOvCmp.cls },
            ]
            : [];

    const b = report?.baseline;
    const f = report?.binflow;
    const maxMin = report
        ? Math.max(...report.trucks.flatMap((t) => [t.baseline_min, t.binflow_min]), 1)
        : 1;

    return (
        <main className="hero page" data-light={dusk ? "dusk" : "day"}>
            <aside className="side" aria-label="BinFlow sections">
                <a className="brand brand-link" href="#/">
                    BinFlow
                    <small>Smart Waste · Vol. I</small>
                </a>
                <PageNav current="routes" />
                <div className="feature">
                    <div className="eyebrow">30-day average</div>
                    <h3>
                        {simLoading || !sim30
                            ? "…"
                            : sim30.outcome.cheaper === "binflow"
                                ? `Save ₹${Math.abs(sim30.outcome.daily_cost_delta)}/day`
                                : sim30.outcome.cheaper === "baseline"
                                    ? `+₹${Math.abs(sim30.outcome.daily_cost_delta)}/day`
                                    : "Same cost"}
                    </h3>
                    <p>
                        {sim30
                            ? sim30.outcome.overflow_increased
                                ? "Note: overflow increased at this threshold."
                                : "No increase in daily overflows."
                            : "Paired 30-day × 10-seed simulation."}
                    </p>
                </div>
            </aside>

            <section className="page-main">
                <header className="page-head">
                    <div>
                        <div className="eyebrow">Routes · 30-day simulation &amp; live plan</div>
                        <h1>
                            Route optimization<em>lower daily cost, same truck rule</em>
                        </h1>
                    </div>
                    <div className="page-tools">
                        <button
                            className={`iconbtn sq${dusk ? " on" : ""}`}
                            aria-pressed={dusk}
                            aria-label={dusk ? "Switch to daylight" : "Switch to dusk lighting"}
                            onClick={() => setDusk((d) => !d)}
                        >
                            <Icon name="sun" size={17} />
                        </button>
                    </div>
                </header>

                <div className="eyebrow list-title">30-day comparison (10 random seeds, averages per day)</div>

                <form className="sim-params" onSubmit={handleRerun}>
                    <label>
                        <span>Threshold (%)</span>
                        <input
                            type="number"
                            min={1}
                            max={100}
                            step={1}
                            value={threshold}
                            onChange={(e) => setThreshold(e.target.value)}
                        />
                    </label>
                    <label>
                        <span>Fuel price (₹/L)</span>
                        <input
                            type="number"
                            min={0}
                            max={1000}
                            step={1}
                            value={fuelPrice}
                            onChange={(e) => setFuelPrice(e.target.value)}
                        />
                    </label>
                    <label>
                        <span>Truck cost (₹/day)</span>
                        <input
                            type="number"
                            min={0}
                            max={100000}
                            step={100}
                            value={truckCost}
                            onChange={(e) => setTruckCost(e.target.value)}
                        />
                    </label>
                    <button className="sim-btn rerun" type="submit" disabled={simLoading}>
                        {simLoading ? "Running…" : "Rerun"}
                    </button>
                </form>

                {simError && (
                    <p className="page-note">Could not run 30-day simulation. Is the backend running?</p>
                )}

                {sim30 && sb && s3 && sf && (
                    <>
                        {sim30.distance_meta && (
                            <p className={`dist-badge ${sim30.distance_meta.source}`}>
                                <strong>
                                    {sim30.distance_meta.source === "osrm_road"
                                        ? "OSRM road distances"
                                        : sim30.distance_meta.source === "mixed"
                                            ? "Mixed road + straight-line fallback"
                                            : "Straight-line fallback"}
                                </strong>
                                {" — "}
                                {sim30.distance_meta.note}
                            </p>
                        )}

                        <div className="stats">
                            {simStats.map((s, n) => (
                                <div className="stat" key={s.label} style={i(n)}>
                                    <Icon name={s.icon} size={18} />
                                    <div>
                                        <b className={s.cls !== "n" ? `stat-val-${s.cls}` : ""}>{s.value}</b>
                                        <small>{s.label}</small>
                                    </div>
                                </div>
                            ))}
                        </div>

                        <p className={`sim-verdict ${sim30.outcome.cheaper === "binflow" && !sim30.outcome.overflow_increased ? "good" : "warn"}`}>
                            <strong>{sim30.outcome.headline}</strong> {sim30.outcome.detail}
                        </p>

                        <div className="compare" style={i(4)}>
                            <div className="cmp-head cmp-5">
                                <span>Metric (avg / day)</span>
                                <span>Fixed daily</span>
                                <span>Every 3 days</span>
                                <span>BinFlow (≥ {sim30.params.threshold}%)</span>
                                <span>vs Daily</span>
                            </div>
                            {SIM_ROWS.map((r) => {
                                const bv = sb[r.key];
                                const v3 = s3[r.key];
                                const fv = sf[r.key];
                                const diff = pctChange(bv, fv);
                                const good =
                                    r.better === "none" ? null : r.better === "lower" ? fv < bv : fv > bv;
                                const cls = good === null || fv === bv ? "n" : good ? "g" : "x";
                                return (
                                    <div className="cmp-row cmp-5" key={r.label}>
                                        <span>{r.label}</span>
                                        <span className="mono">{r.fmt(bv)}</span>
                                        <span className="mono">{r.fmt(v3)}</span>
                                        <span className="mono strong">{r.fmt(fv)}</span>
                                        <span className={`delta ${cls}`}>
                                            {fv === bv ? "same" : `${diff > 0 ? "+" : ""}${diff.toFixed(1)}%`}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>

                        {sim30.straight_line_comparison && (
                            <>
                                <div className="eyebrow list-title">Road vs straight-line distance (avg / day)</div>
                                <div className="compare" style={i(4)}>
                                    <div className="cmp-head cmp-5">
                                        <span>Method</span>
                                        <span>Road km</span>
                                        <span>Straight km</span>
                                        <span>Road cost</span>
                                        <span>Straight cost</span>
                                    </div>
                                    {(
                                        [
                                            ["Fixed daily", sb, sim30.straight_line_comparison.baseline],
                                            ["Every 3 days", s3, sim30.straight_line_comparison.every_3_days],
                                            ["BinFlow", sf, sim30.straight_line_comparison.binflow],
                                        ] as const
                                    ).map(([label, roadM, straightM]) => (
                                        <div className="cmp-row cmp-5" key={label}>
                                            <span>{label}</span>
                                            <span className="mono">{roadM.distance_km.toFixed(1)} km</span>
                                            <span className="mono">{straightM.distance_km.toFixed(1)} km</span>
                                            <span className="mono strong">₹{roadM.total_cost}</span>
                                            <span className="mono">₹{straightM.total_cost}</span>
                                        </div>
                                    ))}
                                </div>
                            </>
                        )}

                        <ul className="assumptions-list">
                            {sim30.assumptions.map((a) => (
                                <li key={a}>{a}</li>
                            ))}
                        </ul>
                    </>
                )}

                <div className="eyebrow list-title">Live snapshot (right now from PostgreSQL)</div>
                {error && <p className="page-note">Cannot reach the analytics API. Is the backend running?</p>}
                {loading && <p className="page-note">Loading…</p>}

                {report && b && f && (
                    <>
                        <div className="compare" style={i(5)}>
                            <div className="cmp-head">
                                <span>Metric</span>
                                <span>Fixed daily</span>
                                <span>BinFlow</span>
                                <span>Change</span>
                            </div>
                            {LIVE_ROWS.map((r) => {
                                const bv = b[r.key];
                                const fv = f[r.key];
                                const diff = pctChange(bv, fv);
                                const good =
                                    r.better === "none" ? null : r.better === "lower" ? fv < bv : fv > bv;
                                const cls = good === null || fv === bv ? "n" : good ? "g" : "x";
                                return (
                                    <div className="cmp-row" key={r.label}>
                                        <span>{r.label}</span>
                                        <span className="mono">{r.fmt(bv)}</span>
                                        <span className="mono strong">{r.fmt(fv)}</span>
                                        <span className={`delta ${cls}`}>
                                            {fv === bv ? "same" : `${diff > 0 ? "+" : ""}${diff.toFixed(1)}%`}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>

                        <div className="eyebrow list-title">Truck workload (live snapshot)</div>
                        {report.trucks.length === 0 ? (
                            <p className="page-note">No trucks found in the database.</p>
                        ) : (
                            <div className="workload" style={i(6)}>
                                {report.trucks.map((t) => (
                                    <div className="wl-row" key={t.truck_code}>
                                        <b>{t.truck_code}</b>
                                        <div className="wl-bars">
                                            <div className="wl-line">
                                                <small>Fixed</small>
                                                <div className="meter-bar">
                                                    <u className="base" style={{ width: `${(t.baseline_min / maxMin) * 100}%` }} />
                                                </div>
                                                <span className="mono">
                                                    {hm(t.baseline_min)} · {t.baseline_km.toFixed(1)} km
                                                </span>
                                            </div>
                                            <div className="wl-line">
                                                <small>BinFlow</small>
                                                <div className="meter-bar">
                                                    <u style={{ width: `${(t.binflow_min / maxMin) * 100}%` }} />
                                                </div>
                                                <span className="mono">
                                                    {hm(t.binflow_min)} · {t.binflow_km.toFixed(1)} km
                                                </span>
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}

                        <div className="eyebrow list-title">Planned rounds (live snapshot)</div>
                        {report.routes.length === 0 ? (
                            <p className="page-note">No rounds planned right now (no bins above threshold or no available trucks).</p>
                        ) : (
                            <div className="rcards">
                                {report.routes.map((r, n) => (
                                    <article className="rcard" key={r.id} style={i(n + 7)}>
                                        <header>
                                            <b>#{r.id}</b>
                                            <span>
                                                {r.truck_code} · Round {r.round}
                                            </span>
                                        </header>
                                        <MiniMap route={r} />
                                        <dl>
                                            <div>
                                                <dt>Status</dt>
                                                <dd>
                                                    <span className={`dot ${r.status}`} />
                                                    {r.status}
                                                </dd>
                                            </div>
                                            <div>
                                                <dt>Stops</dt>
                                                <dd>{r.stops.length}</dd>
                                            </div>
                                            <div>
                                                <dt>Load</dt>
                                                <dd>{Math.round(r.load_kg)} / {r.capacity_kg} kg</dd>
                                            </div>
                                            <div>
                                                <dt>Start</dt>
                                                <dd>{r.start}</dd>
                                            </div>
                                            <div>
                                                <dt>End</dt>
                                                <dd>{r.end}</dd>
                                            </div>
                                            <div>
                                                <dt>Distance</dt>
                                                <dd>{r.distance_km.toFixed(1)} km</dd>
                                            </div>
                                            <div>
                                                <dt>Duration</dt>
                                                <dd>{hm(r.duration_min)}</dd>
                                            </div>
                                        </dl>
                                    </article>
                                ))}
                            </div>
                        )}
                    </>
                )}
            </section>
        </main>
    );
}
