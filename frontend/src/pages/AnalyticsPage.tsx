import { useMemo } from "react";
import {
    Bar,
    BarChart,
    CartesianGrid,
    Legend,
    PolarAngleAxis,
    PolarGrid,
    PolarRadiusAxis,
    Radar,
    RadarChart,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from "recharts";
import "../atlas.css";
import {
    BinStatusDonut,
    FillDistributionChart,
    FleetUtilizationGauge,
    OverflowHorizonChart,
    RoutingComparisonChart,
    StrategyTrendLineChart,
    TruckCapacityChart,
} from "../components/charts/Charts";
import Icon from "../components/layout/Icon";
import { Badge } from "../components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import {
    useBinFlow2ReportQuery,
    useBinsQuery,
    useOpsStateQuery,
    useSixWayQuery,
    useTrucksQuery,
} from "../hooks/useBinFlowQueries";
import { useTheme } from "../hooks/useTheme";
import { getReportCsvUrl } from "../services/operationsService";
import type { SixWayForecastReport } from "../types/optimization";
import { getChartPalette } from "../utils/chartTheme";

export default function AnalyticsPage({ embedded = false }: { embedded?: boolean }) {
    const { dusk } = useTheme();
    const pal = getChartPalette(dusk);
    const { data: ops, isFetching } = useOpsStateQuery();
    const { data: bins = [] } = useBinsQuery();
    const { data: trucks = [] } = useTrucksQuery();
    const { data: sixWay } = useSixWayQuery();
    const { data: bf2Raw } = useBinFlow2ReportQuery();

    const bf2 = bf2Raw as {
        phase2?: {
            regression_24h?: Record<string, { test?: { mae?: number; rmse?: number; r2?: number } }>;
            overflow_classification_24h?: Record<string, { test_pr_auc?: number; test_f1?: number; test_precision?: number; test_recall?: number }>;
            meta?: { best_fill_model?: string; best_overflow_model?: string };
        };
        phase3?: {
            same_40_bin_comparison?: {
                greedy?: { total_distance_km: number; estimated_travel_time_min: number; fuel_litres: number; co2_kg: number };
                ortools_cvrp?: { total_distance_km: number; estimated_travel_time_min: number; fuel_litres: number; co2_kg: number };
                co2_kg_saved?: number;
            };
        };
    } | null;

    const p = ops?.plan;
    const c = ops?.collections;
    const eq = bf2?.phase3?.same_40_bin_comparison;

    const totalLoad = trucks.reduce((s, t) => s + t.load_kg, 0);
    const totalCap = trucks.reduce((s, t) => s + t.capacity_kg, 0);
    const liveUtilPct = totalCap > 0 ? (totalLoad / totalCap) * 100 : p ? Number(p.utilization_pct) : 0;

    // Bin fill categories (Low / Medium / High / Critical)
    const { fillCounts, fillBuckets } = useMemo(() => {
        const counts = [0, 0, 0, 0];
        for (const b of bins) {
            const f = Number(b.fill_level);
            if (f < 40) counts[0]++;
            else if (f < 60) counts[1]++;
            else if (f < 80) counts[2]++;
            else counts[3]++;
        }
        const total = bins.length || 1;
        return {
            fillCounts: counts,
            fillBuckets: ["Low (<40%)", "Med (40–59%)", "High (60–79%)", "Crit (≥80%)"].map((range, i) => ({
                range,
                count: counts[i],
                pct: Math.round((counts[i] / total) * 100),
            })),
        };
    }, [bins]);

    // Projected overflow risk at 6h / 12h / 24h from real live bin fill_level + fill_rate_per_tick
    const horizonData = useMemo(() => {
        return [6, 12, 24].map((hrs) => {
            let low = 0;
            let medium = 0;
            let high = 0;
            // Scale daily rate proxy cleanly from fill_rate_per_tick (fallback 1.5%/tick)
            for (const b of bins) {
                const ratePerHr = Number(b.fill_rate_per_tick ?? 1.5) * 0.45;
                const proj = Math.min(100, Number(b.fill_level) + ratePerHr * hrs);
                if (proj >= 80) high++;
                else if (proj >= 60) medium++;
                else low++;
            }
            return { horizon: `+${hrs}h`, low, medium, high };
        });
    }, [bins]);

    const strategyData = useMemo(() => {
        if (!sixWay) return [];
        const entries: { key: keyof SixWayForecastReport["methods"]; label: string }[] = [
            { key: "fixed_daily", label: "Daily" },
            { key: "every_3_days", label: "3-Day" },
            { key: "threshold_only", label: "Thresh" },
            { key: "avg_rate_forecast", label: "AvgRate" },
            { key: "ml_forecast", label: "ML" },
            { key: "ml_prob_forecast", label: "ML+Prob" },
        ];
        return entries.map((e) => ({
            name: e.label,
            cost: Math.round(sixWay.methods[e.key].total_cost),
            overflows: Number(sixWay.methods[e.key].overflows.toFixed(2)),
        }));
    }, [sixWay]);

    const realModelRows = useMemo(() => {
        const reg = bf2?.phase2?.regression_24h;
        if (!reg) return [];
        return Object.entries(reg)
            .filter(([, v]) => v?.test?.mae !== undefined)
            .map(([name, v]) => ({
                name: name.replace(/_/g, " "),
                MAE: Number(v.test!.mae!.toFixed(2)),
                RMSE: Number((v.test!.rmse ?? 0).toFixed(2)),
                R2: Number((v.test!.r2 ?? 0).toFixed(3)),
            }));
    }, [bf2]);

    const overflowClsRows = useMemo(() => {
        const cls = bf2?.phase2?.overflow_classification_24h;
        if (!cls) return [];
        return Object.entries(cls).map(([name, v]) => ({
            name: name.replace(/_/g, " "),
            Precision: Number(((v.test_precision ?? 0) * 100).toFixed(1)),
            Recall: Number(((v.test_recall ?? 0) * 100).toFixed(1)),
            F1: Number(((v.test_f1 ?? 0) * 100).toFixed(1)),
        }));
    }, [bf2]);

    const overflowRadarData = useMemo(() => {
        if (overflowClsRows.length === 0) return [];
        const metrics = ["Precision", "Recall", "F1"] as const;
        return metrics.map((m) => {
            const row: Record<string, string | number> = { metric: m };
            for (const cls of overflowClsRows) row[cls.name] = cls[m];
            return row;
        });
    }, [overflowClsRows]);

    const routingRows =
        eq?.greedy && eq.ortools_cvrp
            ? [
                { metric: "Distance", Greedy: eq.greedy.total_distance_km, ORTools: eq.ortools_cvrp.total_distance_km, unit: "km" },
                { metric: "Fuel", Greedy: eq.greedy.fuel_litres, ORTools: eq.ortools_cvrp.fuel_litres, unit: "L" },
                { metric: "CO₂", Greedy: eq.greedy.co2_kg, ORTools: eq.ortools_cvrp.co2_kg, unit: "kg" },
            ]
            : [];

    const fuelSaved =
        eq?.greedy && eq.ortools_cvrp ? (eq.greedy.fuel_litres - eq.ortools_cvrp.fuel_litres).toFixed(2) : "—";
    const pctDiff = (g: number, o: number) => (g > 0 ? `${(((o - g) / g) * 100).toFixed(2)}%` : "0%");
    const coveragePct = c && c.total > 0 ? Math.round((c.collected / c.total) * 100) : 0;

    const content = (
        <section className="page-main">
            <header className="page-head">
                <div>
                    <div className="eyebrow">Analytics {isFetching ? "· Syncing…" : ""}</div>
                    <h1>
                        Analytics<em>live ops &amp; Zenodo ML benchmarks</em>
                    </h1>
                </div>
                <div className="page-tools">
                    <a className="ui-btn ui-btn-primary ui-btn-sm" href={getReportCsvUrl("fleet")} download>Fleet CSV</a>
                    <a className="ui-btn ui-btn-outline ui-btn-sm" href={getReportCsvUrl("collections")} download>Collections CSV</a>
                    <a className="ui-btn ui-btn-outline ui-btn-sm" href={getReportCsvUrl("missed")} download>Missed CSV</a>
                </div>
            </header>

            {/* KPI Summary Row */}
            <div className="kpi-grid-4">
                <Card>
                    <CardContent className="kpi-body">
                        <span className="kpi-ico tone-sage"><Icon name="checkCircle" size={20} weight="duotone" /></span>
                        <div>
                            <div className="kpi-val">{c ? `${coveragePct}%` : "—"}</div>
                            <div className="kpi-lbl">{c ? `${c.collected}/${c.total} collected` : "Coverage (Sim)"}</div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="kpi-body">
                        <span className="kpi-ico tone-ochre"><Icon name="gas" size={20} weight="duotone" /></span>
                        <div>
                            <div className="kpi-val">{fuelSaved !== "—" ? `${fuelSaved} L` : "—"}</div>
                            <div className="kpi-lbl">Fuel saved (40-bin CVRP)</div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="kpi-body">
                        <span className="kpi-ico tone-rust"><Icon name="leaf" size={20} weight="duotone" /></span>
                        <div>
                            <div className="kpi-val">{eq?.co2_kg_saved ? `${eq.co2_kg_saved.toFixed(2)} kg` : "—"}</div>
                            <div className="kpi-lbl">CO₂ saved (40-bin CVRP)</div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="kpi-body">
                        <span className="kpi-ico tone-charcoal"><Icon name="gauge" size={20} weight="duotone" /></span>
                        <div>
                            <div className="kpi-val">{Math.round(liveUtilPct)}%</div>
                            <div className="kpi-lbl">Fleet utilization ({Math.round(totalLoad)} kg)</div>
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* Section 1 & 2: Bin Fill Distribution + Overflow Risk Horizon */}
            <div className="dash-grid-3-wide">
                <Card>
                    <CardHeader>
                        <Icon name="bins" size={18} weight="duotone" />
                        <CardTitle>Bin Fill Distribution</CardTitle>
                        <Badge variant="outline" className="ml-auto">Simulated</Badge>
                    </CardHeader>
                    <CardContent>
                        <BinStatusDonut
                            dusk={dusk}
                            totalLabel={bins.length}
                            centerSub="Live bins"
                            slices={[
                                { name: "Low (<40%)", value: fillCounts[0], colorKey: "green" },
                                { name: "Medium", value: fillCounts[1], colorKey: "yellow" },
                                { name: "High", value: fillCounts[2], colorKey: "orange" },
                                { name: "Critical", value: fillCounts[3], colorKey: "red" },
                            ]}
                        />
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <Icon name="analytics" size={18} weight="duotone" />
                        <CardTitle>Fill Share (%)</CardTitle>
                    </CardHeader>
                    <CardContent>
                        {bins.length > 0 ? <FillDistributionChart buckets={fillBuckets} dusk={dusk} /> : <p className="chart-empty">No bins.</p>}
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <Icon name="warning" size={18} weight="duotone" />
                        <CardTitle>Overflow Risk (6h / 12h / 24h)</CardTitle>
                    </CardHeader>
                    <CardContent>
                        {bins.length > 0 ? <OverflowHorizonChart data={horizonData} dusk={dusk} /> : <p className="chart-empty">No bins.</p>}
                    </CardContent>
                </Card>
            </div>

            {/* Section 4 & 5: Fleet Utilisation + Route Optimisation Comparison */}
            <div className="dash-grid-2" style={{ marginTop: 14 }}>
                <Card>
                    <CardHeader>
                        <Icon name="routes" size={18} weight="duotone" />
                        <CardTitle>Route Optimisation: Greedy vs OR-Tools CVRP</CardTitle>
                        <Badge variant="ochre" className="ml-auto">40 real containers · Haversine</Badge>
                    </CardHeader>
                    <CardContent>
                        {eq?.greedy && eq.ortools_cvrp ? (
                            <>
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>Metric</TableHead>
                                            <TableHead>Greedy</TableHead>
                                            <TableHead className="hl-col">OR-Tools</TableHead>
                                            <TableHead className="text-right">Improvement</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        <TableRow>
                                            <TableCell>Distance</TableCell>
                                            <TableCell className="mono">{eq.greedy.total_distance_km.toFixed(2)} km</TableCell>
                                            <TableCell className="mono strong hl-col">{eq.ortools_cvrp.total_distance_km.toFixed(2)} km</TableCell>
                                            <TableCell className="text-right"><Badge variant="sage">↓ {pctDiff(eq.greedy.total_distance_km, eq.ortools_cvrp.total_distance_km)}</Badge></TableCell>
                                        </TableRow>
                                        <TableRow>
                                            <TableCell>Fleet time</TableCell>
                                            <TableCell className="mono">{eq.greedy.estimated_travel_time_min.toFixed(1)} min</TableCell>
                                            <TableCell className="mono strong hl-col">{eq.ortools_cvrp.estimated_travel_time_min.toFixed(1)} min</TableCell>
                                            <TableCell className="text-right"><Badge variant="sage">↓ {pctDiff(eq.greedy.estimated_travel_time_min, eq.ortools_cvrp.estimated_travel_time_min)}</Badge></TableCell>
                                        </TableRow>
                                        <TableRow>
                                            <TableCell>Diesel fuel</TableCell>
                                            <TableCell className="mono">{eq.greedy.fuel_litres.toFixed(2)} L</TableCell>
                                            <TableCell className="mono strong hl-col">{eq.ortools_cvrp.fuel_litres.toFixed(2)} L</TableCell>
                                            <TableCell className="text-right"><Badge variant="sage">↓ {pctDiff(eq.greedy.fuel_litres, eq.ortools_cvrp.fuel_litres)}</Badge></TableCell>
                                        </TableRow>
                                        <TableRow>
                                            <TableCell>CO₂ emissions</TableCell>
                                            <TableCell className="mono">{eq.greedy.co2_kg.toFixed(2)} kg</TableCell>
                                            <TableCell className="mono strong hl-col">{eq.ortools_cvrp.co2_kg.toFixed(2)} kg</TableCell>
                                            <TableCell className="text-right"><Badge variant="sage">↓ -{eq.co2_kg_saved?.toFixed(2)} kg</Badge></TableCell>
                                        </TableRow>
                                    </TableBody>
                                </Table>
                                <div style={{ marginTop: 14 }}>
                                    <RoutingComparisonChart rows={routingRows} dusk={dusk} />
                                </div>
                            </>
                        ) : (
                            <p className="chart-empty">Benchmark unavailable.</p>
                        )}
                    </CardContent>
                </Card>

                <div className="stack-col">
                    <Card>
                        <CardHeader>
                            <Icon name="gauge" size={18} weight="duotone" />
                            <CardTitle>Fleet Utilization Gauge</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <FleetUtilizationGauge dusk={dusk} utilizationPct={liveUtilPct} loadKg={totalLoad} capacityKg={totalCap || 1000} />
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader>
                            <Icon name="scales" size={18} weight="duotone" />
                            <CardTitle>Truck Load vs Capacity</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <TruckCapacityChart
                                dusk={dusk}
                                trucks={trucks.map((t) => ({ name: t.truck_code, load: Math.round(t.load_kg), capacity: Math.round(t.capacity_kg) }))}
                            />
                        </CardContent>
                    </Card>
                </div>
            </div>

            {/* Section 6: Real Zenodo ML Evaluation (Regression + Classification + Radar) */}
            <div className="dash-grid-3" style={{ marginTop: 14 }}>
                <Card>
                    <CardHeader>
                        <Icon name="brain" size={18} weight="duotone" />
                        <CardTitle>ML Regression (24h · MAE/RMSE)</CardTitle>
                        <Badge variant="sage" className="ml-auto">Real Zenodo</Badge>
                    </CardHeader>
                    <CardContent>
                        {realModelRows.length > 0 ? (
                            <ResponsiveContainer width="100%" height={225}>
                                <BarChart data={realModelRows} margin={{ top: 10, right: 10, left: -12, bottom: 2 }}>
                                    <CartesianGrid stroke={pal.grid} strokeDasharray="3 3" vertical={false} />
                                    <XAxis dataKey="name" tick={{ fill: pal.axis, fontSize: 10 }} axisLine={false} tickLine={false} />
                                    <YAxis tick={{ fill: pal.axis, fontSize: 10 }} axisLine={false} tickLine={false} />
                                    <Tooltip contentStyle={{ background: pal.tooltipBg, border: `1px solid ${pal.tooltipBorder}`, borderRadius: 8, fontSize: 12 }} />
                                    <Legend wrapperStyle={{ fontSize: 11 }} />
                                    <Bar dataKey="MAE" fill={pal.green} radius={[4, 4, 0, 0]} maxBarSize={28} />
                                    <Bar dataKey="RMSE" fill={pal.orange} radius={[4, 4, 0, 0]} maxBarSize={28} />
                                </BarChart>
                            </ResponsiveContainer>
                        ) : (
                            <p className="chart-empty">Real ML metrics unavailable.</p>
                        )}
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <Icon name="shield" size={18} weight="duotone" />
                        <CardTitle>Overflow Classification (%)</CardTitle>
                        <Badge variant="sage" className="ml-auto">Real Zenodo</Badge>
                    </CardHeader>
                    <CardContent>
                        {overflowClsRows.length > 0 ? (
                            <ResponsiveContainer width="100%" height={225}>
                                <BarChart data={overflowClsRows} margin={{ top: 10, right: 10, left: -12, bottom: 2 }}>
                                    <CartesianGrid stroke={pal.grid} strokeDasharray="3 3" vertical={false} />
                                    <XAxis dataKey="name" tick={{ fill: pal.axis, fontSize: 10 }} axisLine={false} tickLine={false} />
                                    <YAxis tick={{ fill: pal.axis, fontSize: 10 }} axisLine={false} tickLine={false} unit="%" />
                                    <Tooltip contentStyle={{ background: pal.tooltipBg, border: `1px solid ${pal.tooltipBorder}`, borderRadius: 8, fontSize: 12 }} />
                                    <Legend wrapperStyle={{ fontSize: 11 }} />
                                    <Bar dataKey="Precision" fill={pal.green} radius={[4, 4, 0, 0]} maxBarSize={24} />
                                    <Bar dataKey="Recall" fill={pal.yellow} radius={[4, 4, 0, 0]} maxBarSize={24} />
                                    <Bar dataKey="F1" fill={pal.orange} radius={[4, 4, 0, 0]} maxBarSize={24} />
                                </BarChart>
                            </ResponsiveContainer>
                        ) : (
                            <p className="chart-empty">Classification metrics unavailable.</p>
                        )}
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <Icon name="target" size={18} weight="duotone" />
                        <CardTitle>Classifier Balance (Radar)</CardTitle>
                        <Badge variant="sage" className="ml-auto">Real Zenodo</Badge>
                    </CardHeader>
                    <CardContent>
                        {overflowRadarData.length > 0 ? (
                            <ResponsiveContainer width="100%" height={225}>
                                <RadarChart data={overflowRadarData} outerRadius="72%">
                                    <PolarGrid stroke={pal.grid} />
                                    <PolarAngleAxis dataKey="metric" tick={{ fill: pal.axis, fontSize: 11 }} />
                                    <PolarRadiusAxis domain={[0, 80]} tick={{ fill: pal.axis, fontSize: 9 }} axisLine={false} />
                                    <Tooltip contentStyle={{ background: pal.tooltipBg, border: `1px solid ${pal.tooltipBorder}`, borderRadius: 8, fontSize: 12 }} />
                                    <Legend wrapperStyle={{ fontSize: 10 }} />
                                    {overflowClsRows.map((cls, i) => {
                                        const colors = [pal.green, pal.orange, pal.yellow];
                                        const c = colors[i % colors.length];
                                        return (
                                            <Radar
                                                key={cls.name}
                                                name={cls.name}
                                                dataKey={cls.name}
                                                stroke={c}
                                                fill={c}
                                                fillOpacity={0.18}
                                            />
                                        );
                                    })}
                                </RadarChart>
                            </ResponsiveContainer>
                        ) : (
                            <p className="chart-empty">Classifier metrics unavailable.</p>
                        )}
                    </CardContent>
                </Card>
            </div>

            {/* Section 7 & 8: 30-Day Strategy Comparison + Recent Operational Events */}
            <div className="dash-grid-2" style={{ marginTop: 14 }}>
                <Card>
                    <CardHeader>
                        <Icon name="analytics" size={18} weight="duotone" />
                        <CardTitle>30-Day Strategy Comparison (Cost vs Overflows)</CardTitle>
                        <Badge variant="outline" className="ml-auto">Simulated × 10 seeds</Badge>
                    </CardHeader>
                    <CardContent>
                        {strategyData.length > 0 ? <StrategyTrendLineChart data={strategyData} dusk={dusk} /> : <p className="chart-empty">Loading…</p>}
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <Icon name="clock" size={18} weight="duotone" />
                        <CardTitle>Recent Operational Events</CardTitle>
                        <a className="ml-auto head-link" href="#/driver">Driver Console →</a>
                    </CardHeader>
                    <CardContent>
                        {ops && ops.events.length > 0 ? (
                            <ul className="ev-feed">
                                {ops.events.slice(0, 6).map((ev) => (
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
                            <p className="chart-empty">No operational events yet.</p>
                        )}
                    </CardContent>
                </Card>
            </div>
        </section>
    );

    if (embedded) return content;
    return <main className="hero page" data-light={dusk ? "dusk" : "day"}>{content}</main>;
}
