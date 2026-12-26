import { useEffect, useState } from "react";
import "../atlas.css";
import Icon from "../components/layout/Icon";
import { getSimulation30 } from "../services/optimizationService";
import type { Simulation30Report } from "../types/optimization";

const formatDelta = (d: number) => ({
    text: d === 0 ? "0.0%" : `${d > 0 ? "+" : ""}${d.toFixed(1)}%`,
    cls: d < 0 ? "g" : d > 0 ? "x" : "n",
});

const STEPS = [
    {
        num: "01",
        title: "Track fill levels",
        body: "Each bin stores its location, capacity, fill level (0–100%), and its own fill rate in PostgreSQL. A background simulator ticks fill levels forward, with pause, speed, and reset controls.",
    },
    {
        num: "02",
        title: "Rank priority",
        body: "Bins are grouped into Low, Medium, High, and Critical priorities using thresholds stored in the database config table. A Min-Heap ranks the most urgent bins first.",
    },
    {
        num: "03",
        title: "Use as few trucks as needed",
        body: "One truck takes multiple rounds up to its shift limit, returning to its depot whenever full. Another truck is dispatched only when remaining bins do not fit. No bin is assigned twice.",
    },
    {
        num: "04",
        title: "Watch it live on the map",
        body: "The overview map draws bins, H3 hexagonal zones, and road paths from OSRM. You can switch between trucks without losing progress or toggle Auto dispatch.",
    },
];

const STACK = [
    { group: "Frontend", items: "React 19, TypeScript, Vite, Leaflet & React-Leaflet, h3-js" },
    { group: "Backend", items: "Node.js, Express 5, TypeScript, Zod validation, h3-js" },
    { group: "Database", items: "PostgreSQL (bins, trucks, app_config tables)" },
    { group: "Routing & maps", items: "Haversine distance planner, OSRM road geometry, OpenStreetMap tiles" },
];

export default function LandingPage() {
    const [sim30, setSim30] = useState<Simulation30Report | null>(null);
    const [loadState, setLoadState] = useState<"loading" | "ready" | "offline">("loading");

    useEffect(() => {
        let cancelled = false;

        async function fetchSim() {
            try {
                const data = await getSimulation30();
                if (cancelled) return;
                setSim30(data);
                setLoadState("ready");
            } catch {
                if (cancelled) return;
                setLoadState("offline");
            }
        }

        void fetchSim();
        return () => {
            cancelled = true;
        };
    }, []);

    const sb = sim30?.baseline;
    const s3 = sim30?.every_3_days;
    const sf = sim30?.binflow;
    const costDelta = sim30 ? formatDelta(sim30.diff_pct.total_cost) : null;
    const fuelDelta = sim30 ? formatDelta(sim30.diff_pct.fuel_cost) : null;
    const distDelta = sim30 ? formatDelta(sim30.diff_pct.distance_km) : null;

    return (
        <div className="landing" data-light="day">
            <header className="ln-header">
                <a className="ln-brand" href="#/">
                    BinFlow
                    <span>Smart Waste · Field Atlas</span>
                </a>
                <nav className="ln-top-nav" aria-label="Shortcuts">
                    <a href="#/overview">Map</a>
                    <a href="#/fleet">Fleet</a>
                    <a href="#/routes">Routes</a>
                </nav>
            </header>

            <main className="ln-main">
                <section className="ln-hero">
                    <div className="eyebrow">Cost-first waste collection · Prototype</div>
                    <h1>
                        Lower daily operating cost.
                        <em>Fewer trucks, less fuel, no extra overflow.</em>
                    </h1>
                    <p className="ln-lede">
                        BinFlow&apos;s goal is to cut daily collection cost by visiting only the bins that
                        need pickup, filling one truck&apos;s shift before dispatching the next, and keeping
                        overflow events from rising above fixed daily collection.
                    </p>
                    <div className="ln-actions">
                        <a className="ln-cta" href="#/overview">
                            <span>Open BinFlow</span>
                            <Icon name="chev" size={18} />
                        </a>
                        <a className="ln-link" href="#/routes">
                            Adjust settings &amp; rerun 30-day sim
                        </a>
                    </div>
                </section>

                <section className="ln-section">
                    <div className="eyebrow">The problem</div>
                    <h2>Fixed rounds visit half-empty bins while others overflow</h2>
                    <div className="ln-two">
                        <p>
                            Fixed daily collection sends trucks to every non-empty bin regardless of fill
                            level. Half-empty bins add unnecessary kilometres, stop time, fuel cost, and
                            extra truck dispatches.
                        </p>
                        <p>
                            On the other hand, skipping bins only helps if critical bins are still collected
                            before they hit 100%. The only fair way to judge BinFlow is to compare total
                            cost and overflow together on identical 30-day data.
                        </p>
                    </div>
                </section>

                <section className="ln-section">
                    <div className="eyebrow">How it works</div>
                    <h2>From fill level to pickup route</h2>
                    <div className="ln-steps">
                        {STEPS.map((s) => (
                            <article className="ln-step" key={s.num}>
                                <span className="ln-num">{s.num}</span>
                                <h3>{s.title}</h3>
                                <p>{s.body}</p>
                            </article>
                        ))}
                    </div>
                </section>

                <section className="ln-section">
                    <div className="eyebrow">Comparison</div>
                    <h2>How BinFlow differs from fixed collection</h2>
                    <div className="ln-table-wrap">
                        <table className="ln-table">
                            <thead>
                                <tr>
                                    <th>Aspect</th>
                                    <th>Fixed daily</th>
                                    <th>BinFlow</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr>
                                    <td>Which bins are visited</td>
                                    <td>Every non-empty bin (fill &ge; 1%)</td>
                                    <td>Bins at or above the configured threshold (default 60%)</td>
                                </tr>
                                <tr>
                                    <td>Stop ordering</td>
                                    <td>Nearest bin first, ignoring fill level</td>
                                    <td>Priority score (overflow and critical bins first) blended with proximity</td>
                                </tr>
                                <tr>
                                    <td>Truck dispatch rule</td>
                                    <td>One truck up to its shift limit, then next truck if needed</td>
                                    <td>Exact same rule: one truck up to its shift limit, then next truck if needed</td>
                                </tr>
                                <tr>
                                    <td>Capacity &amp; depot</td>
                                    <td>Same depot, capacity, and return-to-depot rules</td>
                                    <td>Same depot, capacity, and return-to-depot rules</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    <div className="ln-live">
                        <div className="eyebrow">30-day in-memory simulation (10 seeds, avg / day)</div>
                        {loadState === "loading" && (
                            <p className="ln-note">Running 30-day simulation on the backend…</p>
                        )}
                        {loadState === "offline" && (
                            <p className="ln-note">
                                Backend offline right now — start the server to load the 30-day comparison.
                            </p>
                        )}
                        {loadState === "ready" && sim30 && sb && s3 && sf && costDelta && fuelDelta && distDelta && (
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
                                <p className="ln-verdict">
                                    <strong>{sim30.outcome.headline}</strong> {sim30.outcome.detail}
                                </p>
                                <div className="ln-metrics">
                                    <div>
                                        <small>Total cost / day</small>
                                        <b className={costDelta.cls === "n" ? "" : `stat-val-${costDelta.cls}`}>
                                            {costDelta.text}
                                        </b>
                                        <span>BF ₹{sf.total_cost} · Daily ₹{sb.total_cost} · 3-day ₹{s3.total_cost}</span>
                                    </div>
                                    <div>
                                        <small>Fuel cost / day</small>
                                        <b className={fuelDelta.cls === "n" ? "" : `stat-val-${fuelDelta.cls}`}>
                                            {fuelDelta.text}
                                        </b>
                                        <span>BF ₹{sf.fuel_cost} · Daily ₹{sb.fuel_cost} · 3-day ₹{s3.fuel_cost}</span>
                                    </div>
                                    <div>
                                        <small>Distance / day</small>
                                        <b className={distDelta.cls === "n" ? "" : `stat-val-${distDelta.cls}`}>
                                            {distDelta.text}
                                        </b>
                                        <span>{sf.distance_km.toFixed(1)} · {sb.distance_km.toFixed(1)} · {s3.distance_km.toFixed(1)} km</span>
                                    </div>
                                    <div>
                                        <small>Overflows / day</small>
                                        <b className={sf.overflows > sb.overflows ? "stat-val-x" : sf.overflows < sb.overflows ? "stat-val-g" : ""}>
                                            {sf.overflows.toFixed(2)} vs {sb.overflows.toFixed(2)}
                                        </b>
                                        <span>Every 3 days: {s3.overflows.toFixed(2)}/day</span>
                                    </div>
                                </div>
                                <p className="ln-note">
                                    Settings: threshold {sim30.params.threshold}%, fuel ₹{sim30.params.fuel_cost_per_litre}/L ({sim30.params.fuel_litres_per_km} L/km), truck cost ₹{sim30.params.truck_cost_per_day}/truck/day. Negative percentages mean BinFlow used less than daily baseline; positive means more.
                                </p>
                            </>
                        )}
                    </div>
                </section>

                <section className="ln-section">
                    <div className="eyebrow">Tech stack</div>
                    <h2>Built with standard web tools</h2>
                    <dl className="ln-stack">
                        {STACK.map((row) => (
                            <div key={row.group}>
                                <dt>{row.group}</dt>
                                <dd>{row.items}</dd>
                            </div>
                        ))}
                    </dl>
                </section>

                <aside className="ln-disclaimer">
                    <div className="eyebrow">Note on data</div>
                    <p>
                        Bin coordinates, capacities, and fill levels in this prototype are <strong>simulated</strong> in
                        PostgreSQL — there are no live IoT sensors attached. Route distances use straight-line
                        Haversine math for planning and public OSRM road geometry for map display. Fuel and
                        per-truck daily costs are configurable estimates.
                    </p>
                </aside>
            </main>

            <footer className="ln-footer">
                <span>BinFlow prototype</span>
                <a href="#/overview">Open BinFlow →</a>
            </footer>
        </div>
    );
}
