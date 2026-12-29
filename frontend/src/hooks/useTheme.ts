import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "binflow-theme";
const EVENT_NAME = "binflow-theme-change";

const readTheme = (): boolean => {
    try {
        return localStorage.getItem(STORAGE_KEY) === "dusk";
    } catch {
        return false;
    }
};

/**
 * Shared day/dusk theme persisted across all routes (#/, #/overview, #/fleet, #/routes, #/results).
 * Only LandingPage and Dashboard expose the toggle; all other pages inherit it automatically.
 */
export function useTheme() {
    const [dusk, setDuskState] = useState<boolean>(readTheme);

    useEffect(() => {
        document.body.style.background = dusk ? "#17120d" : "#ebe1cd";
    }, [dusk]);

    useEffect(() => {
        const onSync = () => setDuskState(readTheme());
        window.addEventListener(EVENT_NAME, onSync);
        window.addEventListener("storage", onSync);
        return () => {
            window.removeEventListener(EVENT_NAME, onSync);
            window.removeEventListener("storage", onSync);
        };
    }, []);

    const setDusk = useCallback((value: boolean | ((prev: boolean) => boolean)) => {
        setDuskState((prev) => {
            const next = typeof value === "function" ? value(prev) : value;
            try {
                localStorage.setItem(STORAGE_KEY, next ? "dusk" : "day");
            } catch {
                // ignore storage errors
            }
            window.dispatchEvent(new Event(EVENT_NAME));
            return next;
        });
    }, []);

    const toggleDusk = useCallback(() => {
        setDusk((prev) => !prev);
    }, [setDusk]);

    return { dusk, setDusk, toggleDusk };
}
