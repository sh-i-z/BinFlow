import { useEffect, useState } from "react";
import "./atlas.css";
import PageNav from "./components/layout/PageNav";
import { prefetchCoreData } from "./hooks/useBinFlowQueries";
import { useTheme } from "./hooks/useTheme";
import AnalyticsPage from "./pages/AnalyticsPage";
import BinsPage from "./pages/BinsPage";
import Dashboard from "./pages/Dashboard";
import DataFlowPage from "./pages/DataFlowPage";
import DriverPage from "./pages/DriverPage";
import FleetPage from "./pages/FleetPage";
import LandingPage from "./pages/LandingPage";
import ResultsPage from "./pages/ResultsPage";
import RoutesPage from "./pages/RoutesPage";
import SettingsPage from "./pages/SettingsPage";

const read = () => window.location.hash.replace(/^#\/?/, "").split("?")[0].trim();

const INNER_PAGES = new Set([
    "bins",
    "fleet",
    "routes",
    "driver",
    "analytics",
    "results",
    "data-flow",
    "settings",
]);

/**
 * Keeps the sidebar shell permanently mounted across inner pages
 * so switching tabs never tears down layout or flashes blank state.
 */
function PersistentShell({ page }: { page: string }) {
    const { dusk } = useTheme();

    return (
        <main className="hero page" data-light={dusk ? "dusk" : "day"}>
            <aside className="side" aria-label="BinFlow sections">
                <a className="brand brand-link" href="#/">
                    BinFlow
                    <small>Smart Waste · Vol. I</small>
                </a>
                <PageNav current={page} />
                <div className="feature">
                    <div className="eyebrow">Cache</div>
                    <h3>Live</h3>
                    <p>Instant tab switching via TanStack Query.</p>
                </div>
            </aside>

            {page === "bins" && <BinsPage embedded />}
            {page === "fleet" && <FleetPage embedded />}
            {page === "routes" && <RoutesPage embedded />}
            {page === "driver" && <DriverPage embedded />}
            {page === "analytics" && <AnalyticsPage embedded />}
            {page === "results" && <ResultsPage embedded />}
            {page === "data-flow" && <DataFlowPage embedded />}
            {page === "settings" && <SettingsPage embedded />}
        </main>
    );
}

export default function App() {
    const [page, setPage] = useState(read);

    useEffect(() => {
        prefetchCoreData();
        const onHash = () => setPage(read());
        window.addEventListener("hashchange", onHash);
        return () => window.removeEventListener("hashchange", onHash);
    }, []);

    if (page === "overview") return <Dashboard />;
    if (INNER_PAGES.has(page)) return <PersistentShell page={page} />;
    return <LandingPage />;
}
