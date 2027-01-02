import { useEffect, useState } from "react";
import { Recycle } from "@phosphor-icons/react";
import "../atlas.css";
import Icon from "../components/layout/Icon";
import TenorEmbed from "../components/TenorEmbed";
import { Badge } from "../components/ui/badge";
import { Card, CardContent } from "../components/ui/card";
import { useTheme } from "../hooks/useTheme";
import { getSimulation30Forecast } from "../services/optimizationService";
import type { SixWayForecastReport } from "../types/optimization";

const STEPS = [
    {
        num: "01",
        tone: "green",
        title: "Track bin fill levels",
        body: "Each bin stores its location, type (market, office, residential, park), capacity, and fill level in PostgreSQL.",
    },
    {
        num: "02",
        tone: "orange",
        title: "Predict overflow risk",
        body: "A FastAPI ML service forecasts each bin's 24-hour fill and estimates the chance it will overflow before the next visit.",
    },
    {
        num: "03",
        tone: "green",
        title: "Use fewer trucks & routes",
        body: "One truck takes multiple rounds up to its shift limit, returning to its depot when full. Another truck leaves only when needed.",
    },
    {
        num: "04",
        tone: "orange",
        title: "Monitor live on the map",
        body: "Follow bins, H3 zones, and OSRM road paths on the overview map, and check rolling error as simulated readings arrive.",
    },
];

export default function LandingPage() {
    const { dusk, toggleDusk } = useTheme();
    const [activeFlow, setActiveFlow] = useState(0);
    const [sixWay, setSixWay] = useState<SixWayForecastReport | null>(null);
    const [offline, setOffline] = useState(false);

    const FLOW_NODES = [
        { title: "1. Live Bins", tag: "PostgreSQL", detail: "111 Delhi bins (simulated) store location, fill level, capacity, and fill rate in PostgreSQL." },
        { title: "2. ML Forecast", tag: "FastAPI", detail: "Predicts next-24h fill level and overflow probability using historical patterns and weekday effects." },
        { title: "3. Dispatch Plan", tag: "OR-Tools / OSRM", detail: "Filters bins ≥ threshold or high overflow risk, then builds capacity-safe truck routes." },
        { title: "4. Driver Console", tag: "Live Ops", detail: "Drivers view their next stop, collect/skip bins, or report delays/breakdowns for reassignment." },
        { title: "5. Analytics", tag: "Recharts + CSV", detail: "Tracks coverage, fleet load, fuel/CO₂ savings, model error, and downloadable CSV reports." },
    ];

    useEffect(() => {
        let cancelled = false;
        void getSimulation30Forecast()
            .then((data) => {
                if (!cancelled) setSixWay(data);
            })
            .catch(() => {
                if (!cancelled) setOffline(true);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const dailyCost = sixWay?.methods.fixed_daily.total_cost;
    const mlProbCost = sixWay?.methods.ml_prob_forecast.total_cost;
    const costCutPct =
        dailyCost && mlProbCost ? (((mlProbCost - dailyCost) / dailyCost) * 100).toFixed(1) : null;

    const thOv = sixWay?.methods.threshold_only.overflows;
    const mlProbOv = sixWay?.methods.ml_prob_forecast.overflows;
    const ovCutPct =
        thOv && mlProbOv !== undefined && thOv > 0
            ? (((mlProbOv - thOv) / thOv) * 100).toFixed(0)
            : null;

    const dailyTrucks = sixWay?.methods.fixed_daily.trucks_used;
    const mlProbTrucks = sixWay?.methods.ml_prob_forecast.trucks_used;

    const simBinCount = sixWay?.params.bin_count ?? 111;
    const simDays = sixWay?.params.days ?? 30;
    const simSeeds = sixWay?.params.seeds?.length ?? 10;
    const simModelName = sixWay?.ml_model
        ? sixWay.ml_source === "fallback"
            ? `${sixWay.ml_model} (fallback)`
            : sixWay.ml_model
        : "random_forest";

    return (
        <div className="landing" data-light={dusk ? "dusk" : "day"}>
            <header className="ln-header">
                <a className="ln-brand" href="#/">
                    <Recycle className="ln-brand-icon" size={28} weight="duotone" aria-hidden="true" />
                    <span>
                        BinFlow
                        <small>Smart Waste · Field Atlas</small>
                    </span>
                </a>
                <nav className="ln-top-nav" aria-label="Shortcuts">
                    <a href="#/overview">Map</a>
                    <a href="#/fleet">Fleet</a>
                    <a href="#/routes">Routes</a>
                    <a href="#/results">Results</a>
                    <button
                        className={`ln-theme-btn${dusk ? " on" : ""}`}
                        aria-pressed={dusk}
                        aria-label={dusk ? "Switch to daylight" : "Switch to dusk lighting"}
                        onClick={toggleDusk}
                    >
                        <Icon name="sun" size={15} />
                    </button>
                </nav>
            </header>

            <main className="ln-main">
                {/* Hero split: copy left, lively bin postcard right */}
                <section className="ln-hero-split">
                    <div className="ln-hero-copy">
                        <h1>
                            Collect the full bins.
                            <em>Skip the ones that can wait.</em>
                        </h1>
                        <p className="ln-lede">
                            Fixed daily rounds waste fuel and trucks on half-empty bins while busy
                            bins still risk overflowing. BinFlow lowers daily cost with live fill
                            tracking, overflow forecasting, and multi-truck capacity routing.
                        </p>
                        <div className="ln-actions">
                            <a className="ln-cta" href="#/overview">
                                <span>Open BinFlow</span>
                                <Icon name="chev" size={18} />
                            </a>
                            <a className="ui-btn ui-btn-outline ui-btn-lg" href="#/results">
                                See full results →
                            </a>
                        </div>
                        <div className="ln-meta-line">
                            <span>Fewer empty stops</span>
                            <span aria-hidden="true">·</span>
                            <span>Overflow alerts</span>
                            <span aria-hidden="true">·</span>
                            <span>OSRM routing</span>
                        </div>
                    </div>

                    <figure className="ln-postcard tilt-right">
                        <span className="tape" aria-hidden="true" />
                        <TenorEmbed
                            postId="14768153"
                            aspectRatio="1.18959"
                            label="Im Garbage Trash GIF"
                            href="https://tenor.com/view/im-garbage-trash-cute-trashcan-gif-14768153"
                        />
                        <figcaption>
                            <span className="cap-tag green">Field note 01</span>
                            Only pick up bins that actually need it.
                        </figcaption>
                    </figure>
                </section>

                {/* Project Story Flowchart + 3 Key Findings */}
                <section className="ln-section">
                    <div className="ln-story-container">
                        <div className="ln-story-head">
                            <div className="eyebrow">The story in one glance</div>
                            <h2>Two separate tracks, honest results</h2>
                        </div>

                        <div className="ln-story-flow" aria-label="BinFlow project flowchart">
                            <div className="ln-sf-node">
                                <span className="ln-sf-tag">Problem</span>
                                <p>Collecting every bin daily is expensive. Waiting too long causes overflows.</p>
                            </div>

                            <div className="ln-sf-conn-straight" aria-hidden="true">
                                <span className="ln-sf-stem" />
                                <span className="ln-sf-tip" />
                            </div>

                            <div className="ln-sf-node">
                                <span className="ln-sf-tag">Question</span>
                                <p>What happens if trucks only collect the bins that actually need it?</p>
                            </div>

                            {/* Split lines: Question -> Left & Right tracks */}
                            <div className="ln-sf-conn-split" aria-hidden="true">
                                <span className="ln-sf-center-stem" />
                                <div className="ln-sf-branch ln-sf-branch--left">
                                    <span className="ln-sf-branch-tip" />
                                </div>
                                <div className="ln-sf-branch ln-sf-branch--right">
                                    <span className="ln-sf-branch-tip" />
                                </div>
                            </div>

                            <div className="ln-sf-split">
                                <div className="ln-sf-track ln-sf-track--real">
                                    <span className="ln-sf-tag">Real data · Portugal (Zenodo)</span>
                                    <b>How accurate are predictions?</b>
                                    <small>484 real containers · hist_gradient_boosting</small>
                                </div>

                                <div className="ln-sf-mobile-arrow" aria-hidden="true">
                                    <span className="ln-sf-stem" />
                                    <span className="ln-sf-tip" />
                                </div>

                                <div className="ln-sf-track ln-sf-track--sim">
                                    <span className="ln-sf-tag">Delhi simulation</span>
                                    <b>What does each strategy cost?</b>
                                    <small>
                                        {simBinCount} bins · {simDays} days × {simSeeds} seeds · {simModelName}
                                    </small>
                                </div>
                            </div>

                            {/* Merge lines: Left & Right tracks -> Findings */}
                            <div className="ln-sf-conn-merge" aria-hidden="true">
                                <div className="ln-sf-branch ln-sf-branch--left" />
                                <div className="ln-sf-branch ln-sf-branch--right" />
                                <span className="ln-sf-center-stem">
                                    <span className="ln-sf-tip" />
                                </span>
                            </div>

                            <div className="ln-sf-node">
                                <span className="ln-sf-tag">Findings</span>
                                <p>Different data and models, so results are shown separately.</p>
                            </div>
                        </div>

                        <div className="ln-key-findings">
                            <div className="ln-kf-item">
                                <span className="ln-kf-src">Delhi simulation</span>
                                <strong className="ln-kf-num">₹5,812<small>/day</small></strong>
                                <p>ML + probability cuts overflows to 0.29/day vs 6.92 every 3 days (₹5,362) and ₹10,879 daily (0.00).</p>
                            </div>
                            <div className="ln-kf-item">
                                <span className="ln-kf-src">Real Zenodo data</span>
                                <strong className="ln-kf-num">16.95<small> MAE</small></strong>
                                <p>Loses to persistence (15.45 MAE) on 484 real containers, though it wins on RMSE (22.94 vs 26.23).</p>
                            </div>
                            <div className="ln-kf-item">
                                <span className="ln-kf-src">Real Zenodo data · Benchmark</span>
                                <strong className="ln-kf-num">−11.48<small>%</small></strong>
                                <p>OR-Tools cut distance vs Greedy in the 40-bin benchmark (not the live router), with 0.621 overflow PR-AUC.</p>
                            </div>
                        </div>

                        <div className="ln-story-cta">
                            <a className="ui-btn ui-btn-outline ui-btn-sm" href="#/results">
                                Read the full story, findings &amp; limitations →
                            </a>
                        </div>
                    </div>
                </section>

                {/* 3 big live numbers */}
                <section className="ln-section">
                    <div className="eyebrow">Headline numbers (simulated, 30 days × 10 unseen seeds)</div>
                    {offline ? (
                        <p className="ln-note">
                            Backend offline — start the backend and FastAPI services to load live numbers.
                        </p>
                    ) : (
                        <div className="ln-metrics-3">
                            <Card className="ln-ui-metric">
                                <CardContent className="ln-ui-metric-body">
                                    <span className="ln-metric-lbl">Daily Cost Delta</span>
                                    <b>{costCutPct ? `${costCutPct}%` : "…"}</b>
                                    <span>
                                        {dailyCost && mlProbCost
                                            ? `₹${mlProbCost} vs ₹${dailyCost} / day`
                                            : "loading…"}
                                    </span>
                                </CardContent>
                            </Card>
                            <Card className="ln-ui-metric">
                                <CardContent className="ln-ui-metric-body">
                                    <span className="ln-metric-lbl">Overflow Delta</span>
                                    <b>{ovCutPct ? `${ovCutPct}%` : "…"}</b>
                                    <span>
                                        {thOv !== undefined && mlProbOv !== undefined
                                            ? `${mlProbOv.toFixed(2)} vs ${thOv.toFixed(2)} / day`
                                            : "loading…"}
                                    </span>
                                </CardContent>
                            </Card>
                            <Card className="ln-ui-metric">
                                <CardContent className="ln-ui-metric-body">
                                    <span className="ln-metric-lbl">Trucks / Day</span>
                                    <b>
                                        {mlProbTrucks !== undefined && dailyTrucks !== undefined
                                            ? `${mlProbTrucks.toFixed(2)} vs ${dailyTrucks.toFixed(2)}`
                                            : "…"}
                                    </b>
                                    <span>ML + probability vs fixed daily</span>
                                </CardContent>
                            </Card>
                        </div>
                    )}
                    <p className="ln-note">
                        All numbers come live from the backend simulation on <strong>simulated data</strong>. Fixed daily is still the only method with 0.00 overflows/day.
                    </p>
                </section>

                {/* Truck dispatch banner + GIF */}
                <section className="ln-section ln-dispatch-band">
                    <figure className="ln-postcard tilt-left">
                        <span className="tape orange" aria-hidden="true" />
                        <TenorEmbed
                            postId="26013507"
                            aspectRatio="1.77778"
                            label="Garbage Truck Sticker"
                            href="https://tenor.com/view/good-morning-hi-ciao-m%C3%BCllabfuhr-m%C3%BCll-gif-26013507"
                        />
                        <figcaption>
                            <span className="cap-tag orange">Field note 02</span>
                            Fill Truck 1&apos;s shift before dispatching Truck 2.
                        </figcaption>
                    </figure>

                    <div className="ln-dispatch-copy">
                        <div className="eyebrow">Why BinFlow exists</div>
                        <h2>Send trucks where waste actually is</h2>
                        <p>
                            Municipal routes often follow rigid schedules — emptying half-empty bins
                            while high-traffic markets fill to 100%. BinFlow ranks urgency, predicts
                            which bins will overflow next, and packs stops onto the fewest trucks
                            possible within real capacity and shift limits.
                        </p>
                        <div className="ln-mini-legend">
                            <span><i style={{ background: "#497042" }} /> Low &amp; Medium</span>
                            <span><i style={{ background: "#d48b1c" }} /> Filling up</span>
                            <span><i style={{ background: "#c86022" }} /> High / Critical</span>
                        </div>
                    </div>
                </section>

                {/* 4 steps — clean editorial ledger (no generic boxy cards) */}
                <section className="ln-section">
                    <div className="eyebrow">How it works</div>
                    <h2>Four steps, from bin to depot</h2>
                    <ol className="ln-ledger">
                        {STEPS.map((s) => (
                            <li key={s.num}>
                                <span className={`ln-ledger-num ${s.tone}`}>{s.num}</span>
                                <h3>{s.title}</h3>
                                <p>{s.body}</p>
                            </li>
                        ))}
                    </ol>
                </section>

                {/* Interactive Data Flow & How to use */}
                <section className="ln-section">
                    <div className="eyebrow">Interactive data flow · Click any step</div>
                    <h2>How data flows through BinFlow</h2>
                    <div className="ln-flow-row" role="tablist" aria-label="BinFlow data pipeline">
                        {FLOW_NODES.map((n, idx) => (
                            <div className="ln-flow-item" key={n.title}>
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={activeFlow === idx}
                                    className={`ln-flow-node${activeFlow === idx ? " active" : ""}`}
                                    onClick={() => setActiveFlow(idx)}
                                >
                                    <Badge variant={idx % 2 === 0 ? "sage" : "ochre"}>{n.tag}</Badge>
                                    <b>{n.title}</b>
                                </button>
                                {idx < FLOW_NODES.length - 1 && (
                                    <span className="ln-flow-arrow" aria-hidden="true">
                                        <Icon name="arrowRight" size={18} weight="bold" />
                                    </span>
                                )}
                            </div>
                        ))}
                    </div>
                    <Card className="ln-flow-detail">
                        <CardContent className="ln-flow-detail-body">
                            <Badge variant="charcoal">{FLOW_NODES[activeFlow].tag}</Badge>
                            <p>{FLOW_NODES[activeFlow].detail}</p>
                            <a className="ui-btn ui-btn-primary ui-btn-sm" href={activeFlow === 3 ? "#/driver" : activeFlow === 4 ? "#/analytics" : "#/overview"}>
                                Try this step →
                            </a>
                        </CardContent>
                    </Card>
                </section>

                <p className="ln-footnote">
                    <strong>Simulated data note:</strong> bin locations, capacities, fill levels, and waste
                    patterns in this prototype are simulated — not yet tested on real IoT bins.{" "}
                    <a href="#/results">Read the full evaluation &amp; limitations →</a>
                </p>
            </main>

            <footer className="ln-footer">
                <span>BinFlow prototype · Eco-atlas edition</span>
                <div className="ln-footer-links">
                    <a href="#/overview">Open map</a>
                    <a href="#/results">See full results →</a>
                </div>
            </footer>
        </div>
    );
}
