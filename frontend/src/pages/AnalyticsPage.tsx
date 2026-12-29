import { useEffect, useState } from "react";
import "../atlas.css";
import Icon from "../components/layout/Icon";
import PageNav from "../components/layout/PageNav";
import { useTheme } from "../hooks/useTheme";
import {
    getOpsState,
    getReportCsvUrl,
    type OpsStateResponse,
} from "../services/operationsService";
import { getBinFlow2Report } from "../services/optimizationService";

export default function AnalyticsPage() {
    const { dusk } = useTheme();
    const [ops, setOps] = useState<OpsStateResponse | null>(null);
    const [bf2, setBf2] = useState<{
        phase3?: {
            same_40_bin_comparison?: {
                greedy?: { total_distance_km: number; estimated_travel_time_min: number; fuel_litres: number; co2_kg: number };
                ortools_cvrp?: { total_distance_km: number; estimated_travel_time_min: number; fuel_litres: number; co2_kg: number };
                distance_pct?: number;
                co2_kg_saved?: number;
            };
        };
    } | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let cancelled = false;
        void Promise.allSettled([getOpsState(), getBinFlow2Report()]).then(([opsRes, bf2Res]) => {
            if (cancelled) return;
            if (opsRes.status === "fulfilled") setOps(opsRes.value);
            if (bf2Res.status === "fulfilled") setBf2(bf2Res.value as typeof bf2);
            setLoading(false);
        });
        return () => {
            cancelled = true;
        };
    }, []);

    const p = ops?.plan;
    const c = ops?.collections;
    const coveragePct =
        c && c.total > 0 ? Math.round((c.collected / c.total) * 100) : 0;
    const co2PerBin =
        p && p.assigned_bins > 0 ? (Number(p.co2_kg) / p.assigned_bins).toFixed(2) : "—";
    const co2PerKm =
        p && p.total_distance_km > 0 ? (Number(p.co2_kg) / p.total_distance_km).toFixed(2) : "—";

    const eq = bf2?.phase3?.same_40_bin_comparison;

    return (
        <main className="hero page" data-light={dusk ? "dusk" : "day"}>
            <aside className="side" aria-label="BinFlow sections">
                <a className="brand brand-link" href="#/">
                    BinFlow
                    <small>Smart Waste · Vol. I</small>
                </a>
                <PageNav current="analytics" />
                <div className="feature">
                    <div className="eyebrow">Reports</div>
                    <h3>CSV exports</h3>
                    <p>Download live fleet, collection, and missed-bin operational logs.</p>
                </div>
            </aside>

            <section className="page-main">
                <header className="page-head">
                    <div>
                        <div className="eyebrow">Analytics &amp; sustainability</div>
                        <h1>
                            Analytics<em>collection, fleet, fuel &amp; CO₂</em>
                        </h1>
                    </div>
                    <div className="page-tools">
                        <a className="sim-btn rerun" href={getReportCsvUrl("fleet")} download>
                            Fleet CSV
                        </a>
                        <a className="sim-btn rerun" href={getReportCsvUrl("collections")} download>
                            Collections CSV
                        </a>
                        <a className="sim-btn" href={getReportCsvUrl("missed")} download>
                            Missed CSV
                        </a>
                    </div>
                </header>

                {loading && <p className="page-note">Loading analytics…</p>}

                <div className="stats">
                    <div className="stat">
                        <Icon name="hex" size={18} />
                        <div>
                            <b>{c ? `${coveragePct}%` : "—"}</b>
                            <small>{c ? `${c.collected}/${c.total} collected` : "No active plan"}</small>
                        </div>
                    </div>
                    <div className="stat">
                        <Icon name="truck" size={18} />
                        <div>
                            <b>{p ? `${p.dispatched_trucks}/${p.available_trucks}` : "—"}</b>
                            <small>{p ? `${p.standby_trucks} standby` : "Fleet activation"}</small>
                        </div>
                    </div>
                    <div className="stat">
                        <Icon name="ruler" size={18} />
                        <div>
                            <b>{p ? `${Number(p.fuel_litres).toFixed(1)} L` : "—"}</b>
                            <small>{p ? `${Number(p.total_distance_km).toFixed(1)} km est.` : "Est. diesel"}</small>
                        </div>
                    </div>
                    <div className="stat">
                        <Icon name="flame" size={18} />
                        <div>
                            <b>{p ? `${Number(p.co2_kg).toFixed(1)} kg` : "—"}</b>
                            <small>CO₂ ({co2PerBin}/bin · {co2PerKm}/km)</small>
                        </div>
                    </div>
                </div>

                {!p && !loading && (
                    <p className="sim-verdict warn">
                        No persisted dispatch plan yet. Open <strong>Driver</strong> and click &ldquo;Generate dispatch plan&rdquo; to populate live collection &amp; sustainability analytics.
                    </p>
                )}

                {ops?.simulated_notice && (
                    <p className="page-note">
                        <strong>Note:</strong> {ops.simulated_notice}
                    </p>
                )}

                {eq?.greedy && eq.ortools_cvrp && (
                    <>
                        <div className="eyebrow list-title">
                            Equal-coverage benchmark (40 real containers, 100% coverage)
                        </div>
                        <div className="compare">
                            <div className="cmp-head cmp-5">
                                <span>Algorithm</span>
                                <span>Distance</span>
                                <span>Travel time</span>
                                <span>Fuel (L)</span>
                                <span>CO₂ (kg)</span>
                            </div>
                            <div className="cmp-row cmp-5">
                                <span>Greedy baseline</span>
                                <span className="mono">{eq.greedy.total_distance_km.toFixed(2)} km</span>
                                <span className="mono">{eq.greedy.estimated_travel_time_min.toFixed(1)} min</span>
                                <span className="mono">{eq.greedy.fuel_litres.toFixed(2)} L</span>
                                <span className="mono">{eq.greedy.co2_kg.toFixed(2)} kg</span>
                            </div>
                            <div className="cmp-row cmp-5">
                                <span>Google OR-Tools CVRP</span>
                                <span className="mono strong">{eq.ortools_cvrp.total_distance_km.toFixed(2)} km</span>
                                <span className="mono strong">{eq.ortools_cvrp.estimated_travel_time_min.toFixed(1)} min</span>
                                <span className="mono strong">{eq.ortools_cvrp.fuel_litres.toFixed(2)} L</span>
                                <span className="mono strong">{eq.ortools_cvrp.co2_kg.toFixed(2)} kg</span>
                            </div>
                        </div>
                        <p className="page-note">
                            Assumptions: 0.35 L diesel/km, 2.68 kg CO₂/L diesel, 25 km/h avg speed, 4 min service/stop. OR-Tools changed distance by <strong>{eq.distance_pct?.toFixed(2)}%</strong> and saved <strong>{eq.co2_kg_saved?.toFixed(2)} kg CO₂</strong>.
                        </p>
                    </>
                )}

                <div className="eyebrow list-title">Recent operational events</div>
                {ops && ops.events.length > 0 ? (
                    <div className="compare">
                        <div className="cmp-head cmp-4">
                            <span>Type</span>
                            <span>Severity</span>
                            <span>Message</span>
                            <span>Time</span>
                        </div>
                        {ops.events.slice(0, 12).map((ev) => (
                            <div className="cmp-row cmp-4" key={ev.id}>
                                <span className="mono">{ev.event_type}</span>
                                <span className={`delta ${ev.severity === "critical" ? "x" : ev.severity === "warning" ? "x" : "g"}`}>
                                    {ev.severity}
                                </span>
                                <span>{ev.message}</span>
                                <span className="mono">{new Date(ev.created_at).toLocaleTimeString()}</span>
                            </div>
                        ))}
                    </div>
                ) : (
                    <p className="page-note">No operational events logged yet.</p>
                )}
            </section>
        </main>
    );
}
