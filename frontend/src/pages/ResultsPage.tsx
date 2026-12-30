import { useMemo } from "react";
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
import { RoutingComparisonChart } from "../components/charts/Charts";
import Icon from "../components/layout/Icon";
import { Badge } from "../components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import {
    useBinFlow2ReportQuery,
    useMlStatusQuery,
    useSixWayQuery,
} from "../hooks/useBinFlowQueries";
import { useTheme } from "../hooks/useTheme";
import { CHART_COLORS, getChartPalette } from "../utils/chartTheme";
import type { StrategyName } from "../types/optimization";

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

export default function ResultsPage({ embedded = false }: { embedded?: boolean }) {
    const { dusk } = useTheme();
    const p = getChartPalette(dusk);

    const { data: sixWay, isLoading } = useSixWayQuery();
    const { data: mlStatus } = useMlStatusQuery();
    const { data: bf2Raw } = useBinFlow2ReportQuery();

    const bf2 = bf2Raw as {
        phase1?: { cleaning_stats?: { containers_retained?: number } };
        phase2?: {
            meta?: { best_fill_model?: string; best_overflow_model?: string };
            regression_24h?: Record<string, { test?: { mae?: number; rmse?: number; r2?: number } }>;
            overflow_classification_24h?: Record<
                string,
                {
                    test_precision?: number;
                    test_recall?: number;
                    test_f1?: number;
                    test_pr_auc?: number;
                }
            >;
        };
        phase3?: {
            same_40_bin_comparison?: {
                greedy?: { total_distance_km: number; estimated_travel_time_min: number; fuel_litres: number; co2_kg: number };
                ortools_cvrp?: { total_distance_km: number; estimated_travel_time_min: number; fuel_litres: number; co2_kg: number };
                co2_kg_saved?: number;
            };
        };
    } | null;

    const testMae = mlStatus?.metrics?.test_mae_10_unseen_seeds;
    const bestName = mlStatus?.metrics?.best_model ?? "random_forest";
    const bestMae = testMae?.[bestName]?.mean;
    const avgMae = testMae?.average_rate?.mean;
    const thOv = sixWay?.methods.threshold_only.overflows;
    const mlProbOv = sixWay?.methods.ml_prob_forecast.overflows;
    const mlOnline = sixWay?.ml_source === "fastapi";
    const passed =
        mlOnline &&
        bestMae !== undefined &&
        avgMae !== undefined &&
        bestMae < avgMae &&
        thOv !== undefined &&
        mlProbOv !== undefined &&
        mlProbOv < thOv;

    const strategyBarData = useMemo(() => {
        if (!sixWay) return [];
        return STRATEGY_ORDER.map((k, idx) => ({
            key: k,
            name: STRATEGY_LABELS[k],
            cost: Math.round(sixWay.methods[k].total_cost),
            overflows: Number(sixWay.methods[k].overflows.toFixed(2)),
            color: CHART_COLORS.strategy.series[idx % CHART_COLORS.strategy.series.length],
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
            }));
    }, [bf2]);

    const realBestFillKey = bf2?.phase2?.meta?.best_fill_model ?? "hist_gradient_boosting";
    const realBestOvKey = bf2?.phase2?.meta?.best_overflow_model ?? "hist_gradient_boosting";
    const realRegBest = bf2?.phase2?.regression_24h?.[realBestFillKey]?.test;
    const realRegBase = bf2?.phase2?.regression_24h?.persistence_baseline?.test;
    const realOvBest = bf2?.phase2?.overflow_classification_24h?.[realBestOvKey];

    const eq = bf2?.phase3?.same_40_bin_comparison;
    const routingRows =
        eq?.greedy && eq.ortools_cvrp
            ? [
                { metric: "Distance", Greedy: eq.greedy.total_distance_km, ORTools: eq.ortools_cvrp.total_distance_km, unit: "km" },
                { metric: "Fuel", Greedy: eq.greedy.fuel_litres, ORTools: eq.ortools_cvrp.fuel_litres, unit: "L" },
                { metric: "CO₂", Greedy: eq.greedy.co2_kg, ORTools: eq.ortools_cvrp.co2_kg, unit: "kg" },
            ]
            : [];

    const verdictBadge = isLoading ? "CHECKING…" : passed ? "SIM PASS" : !mlOnline ? "ML OFFLINE" : "NEEDS CHECK";

    const content = (
        <section className="page-main">
            <header className="page-head">
                <div>
                    <div className="eyebrow">Evaluation &amp; Methodology</div>
                    <h1>
                        Results<em>simulation results &amp; real Zenodo data results</em>
                    </h1>
                </div>
                <Badge variant={passed ? "sage" : "ochre"}>{verdictBadge}</Badge>
            </header>

            {/* Clear Problem & Aim + What We Tested Narrative */}
            <div className="dash-grid-2">
                <Card>
                    <CardHeader>
                        <Icon name="warning" size={18} weight="duotone" />
                        <CardTitle>Problem &amp; Aim</CardTitle>
                    </CardHeader>
                    <CardContent className="res-prose">
                        <p>
                            Traditional municipal waste collection sends trucks on <strong>fixed daily routes</strong>,
                            visiting half-empty bins while high-traffic market or office bins still risk overflowing.
                        </p>
                        <p>
                            <strong>BinFlow&apos;s goal:</strong> lower daily operating cost (fuel + dispatched trucks)
                            by collecting only bins that are full or likely to overflow before the next visit, without
                            compromising critical-bin service.
                        </p>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <Icon name="list" size={18} weight="duotone" />
                        <CardTitle>What We Tested</CardTitle>
                    </CardHeader>
                    <CardContent className="res-prose">
                        <ul className="findings-list">
                            <li><b>Simulation results (30 days × 10 unseen seeds):</b> Fixed daily, Every 3 days, Threshold-only (≥60%), Avg-rate forecast, ML forecast, and ML + overflow probability.</li>
                            <li><b>Real Zenodo data results (routing):</b> Greedy Nearest-Feasible vs Google OR-Tools CVRP on identical fleets and real container coordinates (Haversine).</li>
                            <li><b>Real Zenodo data results (ML):</b> 484 containers (788,590 readings) evaluated chronologically on 24h fill MAE/RMSE/R² and overflow Precision/Recall/PR-AUC.</li>
                        </ul>
                    </CardContent>
                </Card>
            </div>

            {/* Simple-English Verdict Banner */}
            <div className={`ui-alert ${passed ? "tone-sage" : "tone-rust"}`} style={{ marginTop: 14 }}>
                {isLoading ? (
                    <span>Checking live simulation and model metrics…</span>
                ) : !mlOnline && sixWay ? (
                    <>
                        <strong>ML service is offline (fallback used):</strong> Because FastAPI was unreachable,{" "}
                        <em>ML forecast</em> fell back to the simple average-rate heuristic (both show{" "}
                        {sixWay.methods.avg_rate_forecast.overflows.toFixed(2)} overflows/day and ₹
                        {sixWay.methods.avg_rate_forecast.total_cost}/day). Start <code>ml/serve.py</code> to see real{" "}
                        <code>{bestName}</code> results.
                    </>
                ) : passed ? (
                    <>
                        <strong>Verdict — Passed on simulated data:</strong> The simulated{" "}
                        <code>{bestName}</code> model beats the simple average-rate baseline on error
                        {bestMae !== undefined && avgMae !== undefined ? ` (${bestMae.toFixed(2)} vs ${avgMae.toFixed(2)} MAE)` : ""},
                        and adding overflow probability cuts daily overflows versus threshold-only
                        {mlProbOv !== undefined && thOv !== undefined ? ` (${mlProbOv.toFixed(2)} vs ${thOv.toFixed(2)} per day)` : ""}.
                        This pass applies to simulated runs only — real street bins are not connected yet.
                    </>
                ) : (
                    <>
                        <strong>Verdict — Not passed on current run:</strong> On the active simulation metrics, the ML model did not simultaneously beat the average-rate baseline
                        {bestMae !== undefined && avgMae !== undefined ? ` (${bestMae.toFixed(2)} vs ${avgMae.toFixed(2)} MAE)` : ""} and lower daily overflows versus threshold-only
                        {mlProbOv !== undefined && thOv !== undefined ? ` (${mlProbOv.toFixed(2)} vs ${thOv.toFixed(2)} per day)` : ""}.
                    </>
                )}
            </div>

            {/* KPI Findings Strip */}
            <div className="kpi-grid-4">
                <Card>
                    <CardContent className="kpi-body">
                        <span className="kpi-ico tone-sage"><Icon name="database" size={20} weight="duotone" /></span>
                        <div>
                            <div className="kpi-val">{bf2?.phase1?.cleaning_stats?.containers_retained ?? 484}</div>
                            <div className="kpi-lbl">Real Zenodo containers</div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="kpi-body">
                        <span className="kpi-ico tone-charcoal"><Icon name="analytics" size={20} weight="duotone" /></span>
                        <div>
                            <div className="kpi-val">788.6k</div>
                            <div className="kpi-lbl">Cleaned sensor readings</div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="kpi-body">
                        <span className="kpi-ico tone-ochre"><Icon name="routes" size={20} weight="duotone" /></span>
                        <div>
                            <div className="kpi-val">-11.48%</div>
                            <div className="kpi-lbl">OR-Tools distance (40 bins)</div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="kpi-body">
                        <span className="kpi-ico tone-rust"><Icon name="scales" size={20} weight="duotone" /></span>
                        <div>
                            <div className="kpi-val">21.4 t</div>
                            <div className="kpi-lbl">100-bin demand vs 15 t cap</div>
                            <small className="kpi-sub">Single-trip ceiling: 70 served, 30 left unserved.</small>
                        </div>
                    </CardContent>
                </Card>
            </div>

            <div className="dash-grid-2" style={{ marginTop: 14 }}>
                <Card>
                    <CardHeader>
                        <Icon name="analytics" size={18} weight="duotone" />
                        <CardTitle>30-Day Strategy Comparison</CardTitle>
                        <Badge variant="outline" className="ml-auto">Simulation results</Badge>
                    </CardHeader>
                    <CardContent>
                        <p className="res-model-note">
                            Model used:{" "}
                            <b>{sixWay ? sixWay.ml_model : "loading…"}</b>
                            {sixWay && sixWay.ml_source === "fastapi"
                                ? ` via FastAPI (overflow cutoff: ${sixWay.prob_threshold_used})`
                                : sixWay
                                    ? " — fallback heuristic (FastAPI offline)"
                                    : ""}
                        </p>

                        {strategyBarData.length > 0 && (
                            <div className="res-bar-stack">
                                <div>
                                    <div className="res-bar-title">Average daily cost (₹ / day)</div>
                                    <ResponsiveContainer width="100%" height={205}>
                                        <BarChart data={strategyBarData} layout="vertical" margin={{ top: 4, right: 20, left: 10, bottom: 2 }}>
                                            <CartesianGrid stroke={p.grid} strokeDasharray="3 3" horizontal={false} />
                                            <XAxis type="number" tick={{ fill: p.axis, fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => `₹${v}`} />
                                            <YAxis type="category" dataKey="name" width={118} tick={{ fill: p.ink, fontSize: 11 }} axisLine={false} tickLine={false} />
                                            <Tooltip formatter={(val) => [`₹${val}`, "Daily cost"]} contentStyle={{ background: p.tooltipBg, border: `1px solid ${p.tooltipBorder}`, borderRadius: 6, fontSize: 12 }} />
                                            <Bar dataKey="cost" radius={[0, 4, 4, 0]} maxBarSize={18}>
                                                {strategyBarData.map((d) => (
                                                    <Cell key={d.key} fill={d.color} />
                                                ))}
                                            </Bar>
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>

                                <div>
                                    <div className="res-bar-title">Average overflow events (bins / day)</div>
                                    <ResponsiveContainer width="100%" height={205}>
                                        <BarChart data={strategyBarData} layout="vertical" margin={{ top: 4, right: 20, left: 10, bottom: 2 }}>
                                            <CartesianGrid stroke={p.grid} strokeDasharray="3 3" horizontal={false} />
                                            <XAxis type="number" tick={{ fill: p.axis, fontSize: 10 }} axisLine={false} tickLine={false} />
                                            <YAxis type="category" dataKey="name" width={118} tick={{ fill: p.ink, fontSize: 11 }} axisLine={false} tickLine={false} />
                                            <Tooltip formatter={(val) => [`${val} / day`, "Overflows"]} contentStyle={{ background: p.tooltipBg, border: `1px solid ${p.tooltipBorder}`, borderRadius: 6, fontSize: 12 }} />
                                            <Bar dataKey="overflows" radius={[0, 4, 4, 0]} maxBarSize={18}>
                                                {strategyBarData.map((d) => (
                                                    <Cell key={d.key} fill={d.color} />
                                                ))}
                                            </Bar>
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                            </div>
                        )}

                        {sixWay && (
                            <Table style={{ marginTop: 10 }}>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>Strategy</TableHead>
                                        <TableHead>Trucks</TableHead>
                                        <TableHead>Cost</TableHead>
                                        <TableHead className="text-right">Overflows</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {STRATEGY_ORDER.map((k) => (
                                        <TableRow key={k} className={k === "ml_prob_forecast" ? "hl-col" : undefined}>
                                            <TableCell><b>{STRATEGY_LABELS[k]}</b></TableCell>
                                            <TableCell className="mono">{sixWay.methods[k].trucks_used.toFixed(2)}</TableCell>
                                            <TableCell className="mono">₹{sixWay.methods[k].total_cost}</TableCell>
                                            <TableCell className="text-right">
                                                <Badge variant={sixWay.methods[k].overflows === 0 ? "sage" : "ochre"}>
                                                    {sixWay.methods[k].overflows.toFixed(2)}
                                                </Badge>
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        )}
                    </CardContent>
                </Card>

                <div className="stack-col">
                    <Card>
                        <CardHeader>
                            <Icon name="brain" size={18} weight="duotone" />
                            <CardTitle>24h Fill &amp; Overflow Models (MAE / RMSE)</CardTitle>
                            <Badge variant="sage" className="ml-auto">Real Zenodo data results</Badge>
                        </CardHeader>
                        <CardContent>
                            <p className="res-model-note">
                                Best fill model: <b>{realBestFillKey.replace(/_/g, " ")}</b> · Best overflow classifier: <b>{realBestOvKey.replace(/_/g, " ")}</b>
                            </p>
                            {realRegBest?.mae !== undefined && realRegBase?.mae !== undefined && (
                                <p className="res-honest-line">
                                    On real data the model loses to the simple baseline on MAE (
                                    <b>{realRegBest.mae.toFixed(2)}</b> vs <b>{realRegBase.mae.toFixed(2)}</b>), wins on RMSE (
                                    <b>{(realRegBest.rmse ?? 0).toFixed(2)}</b> vs <b>{(realRegBase.rmse ?? 0).toFixed(2)}</b>).
                                    {realOvBest && (
                                        <>
                                            {" "}Overflow: Precision <b>{((realOvBest.test_precision ?? 0) * 100).toFixed(1)}%</b>,
                                            Recall <b>{((realOvBest.test_recall ?? 0) * 100).toFixed(1)}%</b>,
                                            PR-AUC <b>{(realOvBest.test_pr_auc ?? 0).toFixed(3)}</b>.
                                        </>
                                    )}
                                </p>
                            )}
                            {realModelRows.length > 0 ? (
                                <ResponsiveContainer width="100%" height={225}>
                                    <BarChart data={realModelRows} margin={{ top: 10, right: 10, left: -14, bottom: 2 }}>
                                        <CartesianGrid stroke={p.grid} strokeDasharray="3 3" vertical={false} />
                                        <XAxis dataKey="name" tick={{ fill: p.axis, fontSize: 10 }} axisLine={false} tickLine={false} />
                                        <YAxis tick={{ fill: p.axis, fontSize: 10 }} axisLine={false} tickLine={false} />
                                        <Tooltip contentStyle={{ background: p.tooltipBg, border: `1px solid ${p.tooltipBorder}`, borderRadius: 8, fontSize: 12 }} />
                                        <Legend wrapperStyle={{ fontSize: 11 }} />
                                        <Bar dataKey="MAE" fill={CHART_COLORS.mlRegression.mae} radius={[4, 4, 0, 0]} maxBarSize={28} />
                                        <Bar dataKey="RMSE" fill={CHART_COLORS.mlRegression.rmse} radius={[4, 4, 0, 0]} maxBarSize={28} />
                                    </BarChart>
                                </ResponsiveContainer>
                            ) : (
                                <p className="chart-empty">Real-data metrics unavailable.</p>
                            )}
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader>
                            <Icon name="routes" size={18} weight="duotone" />
                            <CardTitle>OR-Tools CVRP vs Greedy (Equal 40-bin)</CardTitle>
                            <Badge variant="sage" className="ml-auto">Real Zenodo data results</Badge>
                        </CardHeader>
                        <CardContent>
                            <p className="res-model-note">
                                Solver: <b>Google OR-Tools CVRP</b> vs <b>Greedy Nearest-Feasible</b> (Haversine coords)
                            </p>
                            {routingRows.length > 0 ? <RoutingComparisonChart rows={routingRows} dusk={dusk} /> : <p className="chart-empty">Unavailable.</p>}
                        </CardContent>
                    </Card>
                </div>
            </div>

            <Card style={{ marginTop: 14 }}>
                <CardContent style={{ paddingTop: 14 }}>
                    <details className="res-tech-details">
                        <summary>
                            <Icon name="info" size={16} weight="duotone" />
                            <span>Technical details — solver proofs &amp; evaluation limits</span>
                        </summary>
                        <ul className="findings-list" style={{ marginTop: 12 }}>
                            <li><b>100-bin capacity proof:</b> All 100 urgent Zenodo containers are at 100% fill (93 × 200 kg + 7 × 400 kg = <strong>21,400 kg</strong>). With 10 trucks × 1,500 kg capacity (max 7 bins/truck = 1,400 kg), <strong>70 served / 30 unserved</strong> is the exact single-trip capacity ceiling.</li>
                            <li><b>Activation cost trade-off:</b> At ₹2,500/truck and ₹33.25/km fuel burn, break-even is ~75 km. The solver uses <strong>25,000 m</strong> (25 km eq.) to curb lightly loaded trucks while staying 100× below critical-bin drop penalties.</li>
                            <li><b>Benchmark separation:</b> Portugal Zenodo uses <strong>Haversine</strong> distance; Delhi operational dispatch uses cached PostgreSQL <strong>OSRM road</strong> distances.</li>
                            <li><b>Every 3 days vs Daily:</b> Collecting every 3 days is cheaper, while Fixed daily is the only strategy with 0.00 overflows/day on simulated seeds.</li>
                            <li><b>Simulated telemetry:</b> Truck GPS, driver events, and live bin ticks are simulated; no physical IoT hardware is attached.</li>
                        </ul>
                    </details>
                </CardContent>
            </Card>
        </section>
    );

    if (embedded) return content;
    return <main className="hero page" data-light={dusk ? "dusk" : "day"}>{content}</main>;
}
