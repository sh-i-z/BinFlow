import { useCallback, useEffect, useRef, useState } from "react";
import { getFleetPlan } from "../services/fleetService";
import { getRoadPath, type LatLng } from "../services/roadPath";
import type { TruckRoute } from "../types/route";

export type SimStatus =
    | "idle"
    | "loading"
    | "ready"
    | "running"
    | "paused"
    | "done"
    | "empty"
    | "error";

export interface TruckSimView {
    status: SimStatus;
    route: TruckRoute | null;
    path: LatLng[];
    truckPos: LatLng | null;
    visited: number;
    doneIdx: number;
    travelled: number;
    totalM: number;
    collectedKg: number;
    real: boolean;
    speed: number;
}

interface InternalTruckState extends TruckSimView {
    cum: number[];
    stopCum: number[];
    progress: number;
    nextStop: number;
    dwellUntil: number;
}

const EARTH_R = 6371000;
const toRad = (d: number) => (d * Math.PI) / 180;

const distM = (a: LatLng, b: LatLng): number => {
    const dLa = toRad(b[0] - a[0]);
    const dLn = toRad(b[1] - a[1]);
    const h =
        Math.sin(dLa / 2) ** 2 +
        Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLn / 2) ** 2;
    return 2 * EARTH_R * Math.asin(Math.sqrt(h));
};

const emptyState = (defaultSpeed: number): InternalTruckState => ({
    status: "idle",
    route: null,
    path: [],
    truckPos: null,
    visited: 0,
    doneIdx: 0,
    travelled: 0,
    totalM: 0,
    collectedKg: 0,
    real: true,
    speed: defaultSpeed,
    cum: [],
    stopCum: [],
    progress: 0,
    nextStop: 0,
    dwellUntil: 0,
});

const locate = (st: InternalTruckState, m: number): { pos: LatLng; idx: number } => {
    const { cum, path } = st;
    if (path.length === 0) return { pos: [0, 0], idx: 0 };
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (cum[mid] <= m) lo = mid;
        else hi = mid - 1;
    }
    if (lo >= path.length - 1) return { pos: path[path.length - 1], idx: path.length - 1 };
    const seg = cum[lo + 1] - cum[lo];
    const t = seg > 0 ? (m - cum[lo]) / seg : 0;
    return {
        pos: [
            path[lo][0] + (path[lo + 1][0] - path[lo][0]) * t,
            path[lo][1] + (path[lo + 1][1] - path[lo][1]) * t,
        ],
        idx: lo,
    };
};

const toView = (st: InternalTruckState): TruckSimView => ({
    status: st.status,
    route: st.route,
    path: st.path,
    truckPos: st.truckPos,
    visited: st.visited,
    doneIdx: st.doneIdx,
    travelled: st.travelled,
    totalM: st.totalM,
    collectedKg: st.collectedKg,
    real: st.real,
    speed: st.speed,
});

interface Options {
    onCollect: (binId: number) => void;
    truckSpeedMps: number;
    dwellMs: number;
    defaultSpeed: number;
}

export function useMultiTruckSim({
    onCollect,
    truckSpeedMps,
    dwellMs,
    defaultSpeed,
}: Options) {
    const [views, setViews] = useState<Record<number, TruckSimView>>({});
    const statesRef = useRef<Map<number, InternalTruckState>>(new Map());
    const rafRef = useRef(0);
    const lastTsRef = useRef<number | null>(null);
    const onCollectRef = useRef(onCollect);
    const speedMpsRef = useRef(truckSpeedMps);
    const dwellMsRef = useRef(dwellMs);
    const defaultSpeedRef = useRef(defaultSpeed);

    useEffect(() => { onCollectRef.current = onCollect; }, [onCollect]);
    useEffect(() => { speedMpsRef.current = truckSpeedMps; }, [truckSpeedMps]);
    useEffect(() => { dwellMsRef.current = dwellMs; }, [dwellMs]);
    useEffect(() => { defaultSpeedRef.current = defaultSpeed; }, [defaultSpeed]);

    const syncView = useCallback((truckId: number) => {
        const st = statesRef.current.get(truckId);
        if (!st) return;
        const snapshot = toView(st);
        setViews((prev) => ({ ...prev, [truckId]: snapshot }));
    }, []);

    const ensureLoop = useCallback(() => {
        if (rafRef.current !== 0) return;
        lastTsRef.current = null;

        const tick = (ts: number) => {
            if (lastTsRef.current === null) lastTsRef.current = ts;
            const dt = Math.min((ts - lastTsRef.current) / 1000, 0.1);
            lastTsRef.current = ts;

            let anyRunning = false;
            const changed: Record<number, TruckSimView> = {};

            for (const [truckId, st] of statesRef.current.entries()) {
                if (st.status !== "running") continue;
                anyRunning = true;

                if (ts >= st.dwellUntil && st.totalM > 0) {
                    st.progress = Math.min(
                        st.totalM,
                        st.progress + dt * speedMpsRef.current * st.speed
                    );
                    const { pos, idx } = locate(st, st.progress);
                    st.truckPos = pos;
                    st.doneIdx = idx;
                    st.travelled = st.progress;

                    const stops = st.route?.route ?? [];
                    while (
                        st.nextStop < st.stopCum.length &&
                        st.progress >= st.stopCum[st.nextStop]
                    ) {
                        const stop = stops[st.nextStop];
                        onCollectRef.current(stop.id);
                        st.collectedKg = Number(
                            (st.collectedKg + (stop.estimated_waste_kg ?? 0)).toFixed(1)
                        );
                        st.nextStop += 1;
                        st.visited = st.nextStop;
                        st.dwellUntil = ts + dwellMsRef.current / st.speed;
                    }

                    if (st.progress >= st.totalM) {
                        st.status = "done";
                    }
                    changed[truckId] = toView(st);
                }
            }

            if (Object.keys(changed).length > 0) {
                setViews((prev) => ({ ...prev, ...changed }));
            }

            if (anyRunning) {
                rafRef.current = requestAnimationFrame(tick);
            } else {
                rafRef.current = 0;
                lastTsRef.current = null;
            }
        };

        rafRef.current = requestAnimationFrame(tick);
    }, []);

    useEffect(() => () => {
        if (rafRef.current !== 0) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = 0;
        }
    }, []);

    const getState = useCallback((truckId: number): InternalTruckState => {
        let st = statesRef.current.get(truckId);
        if (!st) {
            st = emptyState(defaultSpeedRef.current);
            statesRef.current.set(truckId, st);
        }
        return st;
    }, []);

    const generate = useCallback(async (truckId: number) => {
        const st = getState(truckId);
        const currentSpeed = st.speed || defaultSpeedRef.current;

        const loadingState: InternalTruckState = {
            ...emptyState(currentSpeed),
            status: "loading",
        };
        statesRef.current.set(truckId, loadingState);
        syncView(truckId);

        try {
            const plan = await getFleetPlan();
            const truckPlan = plan.trucks.find((t) => t.id === truckId);
            const firstRound = truckPlan?.rounds[0];

            if (!truckPlan || !firstRound || firstRound.stops.length === 0) {
                statesRef.current.set(truckId, {
                    ...emptyState(currentSpeed),
                    status: "empty",
                });
                syncView(truckId);
                return;
            }

            const route: TruckRoute = {
                depot: firstRound.depot,
                truckId: truckPlan.id,
                truckCode: truckPlan.truck_code,
                totalStops: firstRound.stops.length,
                totalDistance: firstRound.distance_km,
                loadKg: firstRound.load_kg,
                capacityKg: truckPlan.capacity_kg,
                route: firstRound.stops,
            };

            // Route leaves from depot, visits assigned stops, and returns to depot
            const waypoints: LatLng[] = [
                [route.depot.latitude, route.depot.longitude],
                ...route.route.map((s) => [s.latitude, s.longitude] as LatLng),
                [route.depot.latitude, route.depot.longitude],
            ];
            const { path: p, real: isReal } = await getRoadPath(waypoints);

            const cum: number[] = [0];
            for (let i = 1; i < p.length; i++) {
                cum.push(cum[i - 1] + distM(p[i - 1], p[i]));
            }

            const stopCum: number[] = [];
            let from = 0;
            for (const s of route.route) {
                let best = from;
                let bestD = Infinity;
                for (let j = from; j < p.length; j++) {
                    const dLa = p[j][0] - s.latitude;
                    const dLn = p[j][1] - s.longitude;
                    const d = dLa * dLa + dLn * dLn;
                    if (d < bestD) {
                        bestD = d;
                        best = j;
                    }
                }
                stopCum.push(cum[best]);
                from = best;
            }

            const readyState: InternalTruckState = {
                status: "ready",
                route,
                path: p,
                truckPos: p[0] ?? null,
                visited: 0,
                doneIdx: 0,
                travelled: 0,
                totalM: cum[cum.length - 1] ?? 0,
                collectedKg: 0,
                real: isReal,
                speed: currentSpeed,
                cum,
                stopCum,
                progress: 0,
                nextStop: 0,
                dwellUntil: 0,
            };
            statesRef.current.set(truckId, readyState);
            syncView(truckId);
        } catch (err) {
            console.error(`Route error for truck ${truckId}:`, err);
            statesRef.current.set(truckId, {
                ...emptyState(currentSpeed),
                status: "error",
            });
            syncView(truckId);
        }
    }, [getState, syncView]);

    const play = useCallback((truckId: number) => {
        const st = statesRef.current.get(truckId);
        if (!st || st.path.length === 0) return;
        st.status = "running";
        st.dwellUntil = 0;
        syncView(truckId);
        ensureLoop();
    }, [ensureLoop, syncView]);

    const pause = useCallback((truckId: number) => {
        const st = statesRef.current.get(truckId);
        if (!st) return;
        st.status = "paused";
        syncView(truckId);
    }, [syncView]);

    const clear = useCallback((truckId: number) => {
        const prevSpeed = statesRef.current.get(truckId)?.speed ?? defaultSpeedRef.current;
        statesRef.current.set(truckId, emptyState(prevSpeed));
        syncView(truckId);
    }, [syncView]);

    const setSpeed = useCallback((truckId: number, s: number) => {
        const st = getState(truckId);
        st.speed = s;
        syncView(truckId);
    }, [getState, syncView]);

    const getView = useCallback((truckId: number): TruckSimView => {
        return views[truckId] ?? {
            status: "idle",
            route: null,
            path: [],
            truckPos: null,
            visited: 0,
            doneIdx: 0,
            travelled: 0,
            totalM: 0,
            collectedKg: 0,
            real: true,
            speed: defaultSpeed,
        };
    }, [views, defaultSpeed]);

    return {
        views,
        getView,
        generate,
        play,
        pause,
        clear,
        setSpeed,
    };
}
