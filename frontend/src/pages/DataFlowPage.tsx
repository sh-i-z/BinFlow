import { useState } from "react";
import { ArrowRight, ArrowsClockwise, ArrowUp } from "@phosphor-icons/react";
import "../atlas.css";
import Icon from "../components/layout/Icon";
import OperationalReactFlow from "../components/OperationalReactFlow";
import { Badge } from "../components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import {
    useBinsQuery,
    useMlStatusQuery,
    useOpsStateQuery,
    useTrucksQuery,
} from "../hooks/useBinFlowQueries";
import { useTheme } from "../hooks/useTheme";

const STAGES = [
    {
        id: 1,
        title: "Live Bin Data",
        tag: "PostgreSQL",
        icon: "database",
        summary: "Stores bin coordinates, fill level (%), capacity (kg), location type, and per-tick fill rate.",
        inputs: ["Latitude / Longitude", "Fill level (%)", "Capacity (kg)", "Location type & fill rate"],
        process: "Simulation engine updates bin fill levels periodically and logs snapshots into PostgreSQL bin_readings.",
        endpoint: "GET /bins · bin_readings",
        output: "Current city-wide bin snapshot",
        href: "#/overview",
    },
    {
        id: 2,
        title: "ML Forecast",
        tag: "FastAPI + ML",
        icon: "brain",
        summary: "Predicts 24h fill increase and overflow probability per bin via FastAPI; falls back to fill thresholds if offline.",
        inputs: ["Lag fill increases", "Rolling 3d/7d means", "Weekday / weekend flag", "Location type"],
        process: "Persistent FastAPI service runs batch inference with trained scikit-learn / LightGBM models (graceful fallback if offline).",
        endpoint: "POST /predict · POST /real/predict",
        output: "Predicted 24h fill & overflow risk",
        href: "#/results",
    },
    {
        id: 3,
        title: "Dispatch Plan",
        tag: "OR-Tools + OSRM",
        icon: "routes",
        summary: "Selects urgent bins and computes capacity-safe, shift-limited multi-truck routes.",
        inputs: ["Bins ≥ threshold or high risk", "Available trucks & depots", "Cached OSRM road matrix", "Shift & capacity limits"],
        process: "Filters bins requiring service, applies fixed truck activation cost & priority penalties, and guarantees single assignment per bin.",
        endpoint: "POST /ops/dispatch-plan · POST /optimize-route",
        output: "Ordered truck routes & standby list",
        href: "#/routes",
    },
    {
        id: 4,
        title: "Driver Console",
        tag: "Live Ops",
        icon: "driver",
        summary: "Drivers view assigned stops, mark bins collected/skipped, and report delays or breakdowns.",
        inputs: ["Active route assignments", "Next stop coordinates", "Driver stop actions", "Delay / breakdown incidents"],
        process: "Marks collected bins at 0%, logs missed reasons, flags maintenance trucks, and preserves completed stops on reassignment.",
        endpoint: "POST /ops/driver/stop-action · /incident",
        output: "Updated collection_records & events",
        href: "#/driver",
    },
    {
        id: 5,
        title: "Analytics",
        tag: "Recharts + CSV",
        icon: "analytics",
        summary: "Visualizes coverage, fleet load, fuel/CO₂ savings, model MAE, and downloadable CSV reports.",
        inputs: ["dispatch_plans & assignments", "collection_records", "ml_predictions monitoring", "Zenodo benchmark JSONs"],
        process: "Aggregates live PostgreSQL operational metrics separately from real Zenodo ML & Haversine routing benchmarks.",
        endpoint: "GET /ops/state · /ops/reports/*.csv",
        output: "Interactive charts & CSV exports",
        href: "#/analytics",
    },
];

export default function DataFlowPage({ embedded = false }: { embedded?: boolean }) {
    const { dusk } = useTheme();
    const [activeIdx, setActiveIdx] = useState(0);

    const { data: bins = [] } = useBinsQuery();
    const { data: trucks = [] } = useTrucksQuery();
    const { data: ops } = useOpsStateQuery();
    const { data: ml } = useMlStatusQuery();

    const liveStats = [
        `${bins.length} live bins`,
        ml?.health?.available ? `ML online (${ml.health.active_model_name})` : "ML fallback ready",
        `${trucks.filter((t) => t.status === "active").length}/${trucks.length} trucks active`,
        `${ops?.collections.collected ?? 0} collected · ${ops?.collections.planned ?? 0} planned`,
        `${ops?.events.length ?? 0} logged events`,
    ];

    const content = (
        <section className="page-main">
            <header className="page-head">
                <div>
                    <div className="eyebrow">BinFlow 2.0 · System Architecture</div>
                    <h1>
                        Data Flow<em>end-to-end processing pipeline</em>
                    </h1>
                </div>
                <Badge variant="outline">PostgreSQL → FastAPI → OR-Tools</Badge>
            </header>

            {/* 5-Stage Interactive Pipeline */}
            <div className="df-pipeline">
                {STAGES.map((st, idx) => {
                    const isSelected = idx === activeIdx;
                    return (
                        <div className="df-stage-wrap" key={st.id}>
                            <button
                                type="button"
                                className={`df-stage-card${isSelected ? " active" : ""}`}
                                onClick={() => setActiveIdx(idx)}
                            >
                                <div className="df-stage-top">
                                    <span className="df-num">{String(st.id).padStart(2, "0")}</span>
                                    <span className="df-tag">
                                        {st.tag}
                                    </span>
                                </div>
                                <div className="df-icon-box">
                                    <Icon name={st.icon} size={22} weight="regular" />
                                </div>
                                <h3>{st.title}</h3>
                                <p>{st.summary}</p>
                                <div className="df-live-pill">{liveStats[idx]}</div>
                            </button>
                            {idx < STAGES.length - 1 && (
                                <span className="df-arrow" aria-hidden="true">
                                    <ArrowRight size={20} weight="bold" />
                                </span>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* Exact Aligned Input Data (col 1) + U-Turn Feedback Loop (col 4 -> col 1) */}
            <div className="df-under-pipeline">
                <div className="df-input-col">
                    <span className="df-up-arrow" aria-hidden="true">
                        <ArrowUp size={18} weight="bold" />
                    </span>
                    <div className="df-input-card">
                        <div className="df-input-title">Input Data <span>(per bin)</span></div>
                        <ul>
                            <li>Location (lat, lng)</li>
                            <li>Fill level (%)</li>
                            <li>Capacity (kg)</li>
                            <li>Fill rate (kg/day)</li>
                        </ul>
                    </div>
                </div>

                <div className="df-loop-diagram" aria-label="Feedback loop from Driver Console back to Live Bin Data">
                    <svg className="df-loop-svg" viewBox="0 0 800 56" preserveAspectRatio="none" aria-hidden="true">
                        <path
                            d="M 670 0 L 670 22 Q 670 34 656 34 L 30 34 Q 16 34 16 20 L 16 6"
                            fill="none"
                            stroke="#315B43"
                            strokeWidth="2.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        />
                        <path
                            d="M 9 14 L 16 4 L 23 14"
                            fill="none"
                            stroke="#315B43"
                            strokeWidth="2.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        />
                    </svg>
                    <div className="df-loop-pill-wrap">
                        <span className="df-loop-badge">
                            <ArrowsClockwise size={14} weight="bold" /> Feedback Loop (Live Updates)
                        </span>
                    </div>
                    <p className="df-loop-caption">
                        Collection status, actual fill, and operational events are written back to PostgreSQL,
                        keeping the system and analytics up to date.
                    </p>
                </div>
            </div>

            {/* Bottom 3-Card Summary Row (matching reference layout, accurate to actual datasets!) */}
            <div className="dash-grid-3" style={{ marginTop: 14 }}>
                <Card>
                    <CardHeader>
                        <Icon name="database" size={18} weight="duotone" />
                        <CardTitle>Data Sources</CardTitle>
                    </CardHeader>
                    <CardContent className="df-bottom-list">
                        <div>
                            <Badge variant="sage">Operational</Badge>
                            <p><strong>{bins.length || 111} Delhi bins</strong> (simulated live operations, fill ticks &amp; OSRM cached road matrix).</p>
                        </div>
                        <div>
                            <Badge variant="ochre">ML Training</Badge>
                            <p><strong>Zenodo smart waste-bin dataset</strong> (484 containers, 788,590 cleaned readings, Corrected CSVs).</p>
                        </div>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <Icon name="target" size={18} weight="duotone" />
                        <CardTitle>Stage Outputs</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="df-outputs-grid">
                            <span>24h Fill &amp; Risk</span>
                            <span>Optimized Routes</span>
                            <span>Stop Updates</span>
                            <span>Cost &amp; CO₂ Insights</span>
                        </div>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <Icon name="leaf" size={18} weight="duotone" />
                        <CardTitle>Operational Objective</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <p className="df-outcome">
                            Reduce daily trucks and fuel cost without increasing overflow risk, keeping simulated Delhi operations separate from real Zenodo benchmarks.
                        </p>
                    </CardContent>
                </Card>
            </div>

            <OperationalReactFlow />
        </section>
    );

    if (embedded) return content;
    return <main className="hero page" data-light={dusk ? "dusk" : "day"}>{content}</main>;
}
