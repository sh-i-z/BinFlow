import type { Truck } from "../models/Truck";
import type { PriorityThresholds } from "../utils/binPriority";
import { calculateDistance } from "../utils/distance";
import type { RoutingConfig } from "./configService";
import { planFleet, type PlannerBin } from "./fleetPlanner";
import type { DistanceFn, DistanceMatrixMeta } from "./roadDistanceService";
import {
    assignLocationType,
    computeDailyFillIncrease,
    getIsWeekend,
    LOCATION_PROFILES,
    type LocationType
} from "../simulator/fillModel";
import { predictBatchFastApi, type MlFeatureRow } from "./mlServiceClient";
import { shouldCollect } from "./forecast";

export type StrategyName =
    | "fixed_daily"
    | "every_3_days"
    | "threshold_only"
    | "avg_rate_forecast"
    | "ml_forecast"
    | "ml_prob_forecast";

export interface ForecastDailyMetrics {
    trucks_used: number;
    distance_km: number;
    fleet_time_min: number;
    fuel_cost: number;
    truck_cost: number;
    total_cost: number;
    bins_collected: number;
    overflows: number;
}

export interface SixWayForecastReport {
    data_source: "simulated";
    ml_source: "fastapi" | "fallback";
    ml_model: string;
    ml_warning?: string;
    prob_threshold_used: number;
    runtime_ms: number;
    distance_meta?: DistanceMatrixMeta;
    params: {
        days: number;
        seeds: number[];
        threshold: number;
        fuel_cost_per_litre: number;
        truck_cost_per_day: number;
        bin_count: number;
        truck_count: number;
    };
    methods: Record<StrategyName, ForecastDailyMetrics>;
    generated_at: string;
}

const createRng = (seed: number): (() => number) => {
    let t = seed >>> 0;
    return () => {
        t += 0x6d2b79f5;
        let r = Math.imul(t ^ (t >>> 15), 1 | t);
        r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

interface Acc {
    trucks_used: number;
    distance_km: number;
    fleet_time_min: number;
    fuel_cost: number;
    truck_cost: number;
    total_cost: number;
    bins_collected: number;
    overflows: number;
}

const emptyAcc = (): Acc => ({
    trucks_used: 0,
    distance_km: 0,
    fleet_time_min: 0,
    fuel_cost: 0,
    truck_cost: 0,
    total_cost: 0,
    bins_collected: 0,
    overflows: 0
});

const avgAcc = (a: Acc, totalDays: number): ForecastDailyMetrics => {
    const d = Math.max(1, totalDays);
    return {
        trucks_used: round2(a.trucks_used / d),
        distance_km: round2(a.distance_km / d),
        fleet_time_min: round2(a.fleet_time_min / d),
        fuel_cost: Math.round(a.fuel_cost / d),
        truck_cost: Math.round(a.truck_cost / d),
        total_cost: Math.round(a.total_cost / d),
        bins_collected: round2(a.bins_collected / d),
        overflows: round2(a.overflows / d)
    };
};

/**
 * 6-way 30-day comparison across 10 unseen seeds (301..310 by default)
 * using the unified fillModel.ts (location_type + weekend + Gaussian noise)
 * and persistent FastAPI batch prediction.
 */
export const runSixWayForecastComparison = async (
    baseBins: (PlannerBin & { location_type?: LocationType })[],
    trucks: Truck[],
    routing: RoutingConfig,
    thresholds: PriorityThresholds,
    options: {
        days?: number;
        seeds?: number[];
        warmupDays?: number;
        distanceFn?: DistanceFn;
        distanceMeta?: DistanceMatrixMeta;
        probThresholdOverride?: number;
    } = {}
): Promise<SixWayForecastReport> => {
    const t0 = Date.now();
    const days = options.days ?? 30;
    const seeds = options.seeds ?? [301, 302, 303, 304, 305, 306, 307, 308, 309, 310];
    const warmupDays = options.warmupDays ?? 7;
    const distanceFn = options.distanceFn ?? calculateDistance;

    const strategies: StrategyName[] = [
        "fixed_daily",
        "every_3_days",
        "threshold_only",
        "avg_rate_forecast",
        "ml_forecast",
        "ml_prob_forecast"
    ];

    const results: Record<StrategyName, Acc> = {
        fixed_daily: emptyAcc(),
        every_3_days: emptyAcc(),
        threshold_only: emptyAcc(),
        avg_rate_forecast: emptyAcc(),
        ml_forecast: emptyAcc(),
        ml_prob_forecast: emptyAcc()
    };

    let mlSource: "fastapi" | "fallback" = "fastapi";
    let mlModel = "unknown";
    let mlWarning: string | undefined;
    let probThresholdUsed = options.probThresholdOverride ?? routing.overflowProbThreshold ?? 0.4;

    // Pre-generate shared daily additions for all seeds
    const seedSims = seeds.map((seed) => {
        const rng = createRng(seed);
        const binMeta = baseBins.map((b) => {
            const loc = (b.location_type ?? assignLocationType(b.id)) as LocationType;
            const prof = LOCATION_PROFILES[loc];
            const baseRate = prof.baseDailyMin + rng() * (prof.baseDailyMax - prof.baseDailyMin);
            const startFill = 10 + Math.floor(rng() * 50);
            return { ...b, location_type: loc, base_rate: baseRate, startFill };
        });

        const totalSimDays = warmupDays + days;
        const additions: number[][] = [];
        for (let d = 0; d < totalSimDays; d++) {
            const weekday = d % 7;
            const isWeekend = getIsWeekend(weekday);
            additions.push(
                binMeta.map((m) =>
                    computeDailyFillIncrease(m.base_rate, m.location_type, isWeekend, rng)
                )
            );
        }
        return { seed, binMeta, additions, totalSimDays };
    });

    // Run non-ML strategies synchronously first
    const nonMlStrategies: StrategyName[] = [
        "fixed_daily",
        "every_3_days",
        "threshold_only",
        "avg_rate_forecast"
    ];

    for (const sim of seedSims) {
        const { binMeta, additions, totalSimDays } = sim;
        for (const strategy of nonMlStrategies) {
            const fills = binMeta.map((m) => m.startFill);
            const history: number[][] = binMeta.map(() => []);

            for (let d = 0; d < warmupDays; d++) {
                for (let i = 0; i < binMeta.length; i++) {
                    const inc = additions[d]![i]!;
                    history[i]!.push(inc);
                    fills[i] = Math.min(100, Math.round(fills[i]! + inc));
                    if (fills[i]! >= routing.minCollectFill) fills[i] = 0;
                }
            }

            for (let d = warmupDays; d < totalSimDays; d++) {
                const eligibleIds = new Set<number>();
                if (!(strategy === "every_3_days" && (d - warmupDays) % 3 !== 0)) {
                    for (let i = 0; i < binMeta.length; i++) {
                        const fill = fills[i]!;
                        if (strategy === "fixed_daily" || strategy === "every_3_days") {
                            if (fill >= 1) eligibleIds.add(binMeta[i]!.id);
                        } else if (strategy === "threshold_only") {
                            if (fill >= routing.minCollectFill) eligibleIds.add(binMeta[i]!.id);
                        } else {
                            const last7 = history[i]!.slice(-7);
                            const avgInc = last7.reduce((s, v) => s + v, 0) / Math.max(1, last7.length);
                            if (fill >= routing.minCollectFill || shouldCollect(fill, avgInc / 24, 24)) {
                                eligibleIds.add(binMeta[i]!.id);
                            }
                        }
                    }
                }

                const candidateBins: PlannerBin[] = binMeta
                    .map((m, i) => ({
                        id: m.id,
                        name: m.name,
                        latitude: Number(m.latitude),
                        longitude: Number(m.longitude),
                        fill_level: fills[i]!,
                        max_waste_capacity_kg: Number(m.max_waste_capacity_kg || 100),
                        estimated_waste_kg: round2((fills[i]! * Number(m.max_waste_capacity_kg || 100)) / 100)
                    }))
                    .filter((b) => eligibleIds.has(b.id));

                const plan = planFleet(
                    candidateBins,
                    trucks,
                    { ...routing, minCollectFill: 1 },
                    thresholds,
                    strategy === "fixed_daily" || strategy === "every_3_days" ? "baseline" : "binflow",
                    distanceFn
                );

                const collectedIds = new Set<number>();
                for (const r of plan.rounds) {
                    for (const s of r.stops) collectedIds.add(s.id);
                }
                for (let i = 0; i < binMeta.length; i++) {
                    if (collectedIds.has(binMeta[i]!.id)) fills[i] = 0;
                    const inc = additions[d]![i]!;
                    history[i]!.push(inc);
                    const nextFill = fills[i]! + inc;
                    if (nextFill >= 100) {
                        results[strategy].overflows += 1;
                        fills[i] = 100;
                    } else {
                        fills[i] = Math.round(nextFill);
                    }
                }

                const exactFuel = plan.metrics.distance_km * routing.fuelLitresPerKm * routing.fuelCostPerLitre;
                const exactTruck = plan.metrics.trucks_used * routing.truckCostPerDay;
                results[strategy].trucks_used += plan.metrics.trucks_used;
                results[strategy].distance_km += plan.metrics.distance_km;
                results[strategy].fleet_time_min += plan.metrics.fleet_time_min;
                results[strategy].fuel_cost += exactFuel;
                results[strategy].truck_cost += exactTruck;
                results[strategy].total_cost += exactFuel + exactTruck;
                results[strategy].bins_collected += plan.metrics.bins_collected;
            }
        }
    }

    // Run both ML strategies in lockstep day-by-day using ONE batched FastAPI call per day
    // across all 10 seeds (~30 HTTP calls total instead of 300+ Python spawns!)
    const mlStates = {
        ml_forecast: seedSims.map((s) => ({
            fills: s.binMeta.map((m) => m.startFill),
            history: s.binMeta.map(() => [] as number[])
        })),
        ml_prob_forecast: seedSims.map((s) => ({
            fills: s.binMeta.map((m) => m.startFill),
            history: s.binMeta.map(() => [] as number[])
        }))
    };

    // Warmup both ML states
    for (let si = 0; si < seedSims.length; si++) {
        const { binMeta, additions } = seedSims[si]!;
        for (const stName of ["ml_forecast", "ml_prob_forecast"] as const) {
            const st = mlStates[stName][si]!;
            for (let d = 0; d < warmupDays; d++) {
                for (let i = 0; i < binMeta.length; i++) {
                    const inc = additions[d]![i]!;
                    st.history[i]!.push(inc);
                    st.fills[i] = Math.min(100, Math.round(st.fills[i]! + inc));
                    if (st.fills[i]! >= routing.minCollectFill) st.fills[i] = 0;
                }
            }
        }
    }

    let fastapiFailed = false;
    for (let d = warmupDays; d < warmupDays + days; d++) {
        const weekday = d % 7;
        const isWeekend = getIsWeekend(weekday);

        // Batch ALL (strategy × seed × bin) feature rows into a single FastAPI call per day!
        const batchRows: MlFeatureRow[] = [];
        const offsets: { stName: "ml_forecast" | "ml_prob_forecast"; si: number; start: number; len: number }[] = [];

        for (const stName of ["ml_forecast", "ml_prob_forecast"] as const) {
            for (let si = 0; si < seedSims.length; si++) {
                const { binMeta } = seedSims[si]!;
                const st = mlStates[stName][si]!;
                const start = batchRows.length;
                for (let i = 0; i < binMeta.length; i++) {
                    const h = st.history[i]!;
                    const lag1 = h[h.length - 1] ?? 0;
                    const lag2 = h[h.length - 2] ?? lag1;
                    const last3 = h.slice(-3);
                    const last7 = h.slice(-7);
                    batchRows.push({
                        weekday,
                        is_weekend: isWeekend,
                        location_type: binMeta[i]!.location_type,
                        fill_before: st.fills[i]!,
                        lag_1_increase: round2(lag1),
                        lag_2_increase: round2(lag2),
                        rolling_mean_3_increase: round2(last3.reduce((s, v) => s + v, 0) / Math.max(1, last3.length)),
                        rolling_mean_7_increase: round2(last7.reduce((s, v) => s + v, 0) / Math.max(1, last7.length))
                    });
                }
                offsets.push({ stName, si, start, len: binMeta.length });
            }
        }

        const predRes = await predictBatchFastApi(batchRows);
        if (!predRes.available && !fastapiFailed) {
            fastapiFailed = true;
            mlSource = "fallback";
            mlModel = predRes.model;
            mlWarning = predRes.warning;
        } else if (predRes.available) {
            mlModel = predRes.model;
            if (options.probThresholdOverride === undefined) {
                probThresholdUsed = predRes.selected_prob_threshold;
            }
        }

        for (const off of offsets) {
            const { binMeta, additions } = seedSims[off.si]!;
            const st = mlStates[off.stName][off.si]!;
            const eligibleIds = new Set<number>();

            for (let i = 0; i < off.len; i++) {
                const fill = st.fills[i]!;
                const predInc = predRes.predictions[off.start + i]!;
                const ovProb = predRes.overflow_probabilities[off.start + i]!;

                if (off.stName === "ml_forecast") {
                    if (fill >= routing.minCollectFill || shouldCollect(fill, predInc / 24, 24)) {
                        eligibleIds.add(binMeta[i]!.id);
                    }
                } else {
                    if (fill >= routing.minCollectFill || ovProb >= probThresholdUsed) {
                        eligibleIds.add(binMeta[i]!.id);
                    }
                }
            }

            const candidateBins: PlannerBin[] = binMeta
                .map((m, i) => ({
                    id: m.id,
                    name: m.name,
                    latitude: Number(m.latitude),
                    longitude: Number(m.longitude),
                    fill_level: st.fills[i]!,
                    max_waste_capacity_kg: Number(m.max_waste_capacity_kg || 100),
                    estimated_waste_kg: round2((st.fills[i]! * Number(m.max_waste_capacity_kg || 100)) / 100)
                }))
                .filter((b) => eligibleIds.has(b.id));

            const plan = planFleet(
                candidateBins,
                trucks,
                { ...routing, minCollectFill: 1 },
                thresholds,
                "binflow",
                distanceFn
            );

            const collectedIds = new Set<number>();
            for (const r of plan.rounds) {
                for (const s of r.stops) collectedIds.add(s.id);
            }
            for (let i = 0; i < off.len; i++) {
                if (collectedIds.has(binMeta[i]!.id)) st.fills[i] = 0;
                const inc = additions[d]![i]!;
                st.history[i]!.push(inc);
                const nextFill = st.fills[i]! + inc;
                if (nextFill >= 100) {
                    results[off.stName].overflows += 1;
                    st.fills[i] = 100;
                } else {
                    st.fills[i] = Math.round(nextFill);
                }
            }

            const exactFuel = plan.metrics.distance_km * routing.fuelLitresPerKm * routing.fuelCostPerLitre;
            const exactTruck = plan.metrics.trucks_used * routing.truckCostPerDay;
            results[off.stName].trucks_used += plan.metrics.trucks_used;
            results[off.stName].distance_km += plan.metrics.distance_km;
            results[off.stName].fleet_time_min += plan.metrics.fleet_time_min;
            results[off.stName].fuel_cost += exactFuel;
            results[off.stName].truck_cost += exactTruck;
            results[off.stName].total_cost += exactFuel + exactTruck;
            results[off.stName].bins_collected += plan.metrics.bins_collected;
        }
    }

    const totalDays = days * seeds.length;
    const methods = {} as Record<StrategyName, ForecastDailyMetrics>;
    for (const s of strategies) {
        methods[s] = avgAcc(results[s], totalDays);
    }

    return {
        data_source: "simulated",
        ml_source: mlSource,
        ml_model: mlModel,
        ml_warning: mlWarning,
        prob_threshold_used: probThresholdUsed,
        runtime_ms: Date.now() - t0,
        distance_meta: options.distanceMeta,
        params: {
            days,
            seeds,
            threshold: routing.minCollectFill,
            fuel_cost_per_litre: routing.fuelCostPerLitre,
            truck_cost_per_day: routing.truckCostPerDay,
            bin_count: baseBins.length,
            truck_count: trucks.length
        },
        methods,
        generated_at: new Date().toISOString()
    };
};
