import { useEffect, useState } from "react";
import Dashboard from "./pages/Dashboard";
import FleetPage from "./pages/FleetPage";
import LandingPage from "./pages/LandingPage";
import RoutesPage from "./pages/RoutesPage";

const read = () => window.location.hash.replace(/^#\/?/, "").trim();

export default function App() {
    const [page, setPage] = useState(read);

    useEffect(() => {
        const onHash = () => setPage(read());
        window.addEventListener("hashchange", onHash);
        return () => window.removeEventListener("hashchange", onHash);
    }, []);

    if (page === "overview") return <Dashboard />;
    if (page === "fleet") return <FleetPage />;
    if (page === "routes") return <RoutesPage />;
    return <LandingPage />;
}
