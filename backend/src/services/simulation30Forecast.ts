import type { Truck } from "../models/Truck";
import type { PriorityThresholds } from "../utils/binPriority";
import type { RoutingConfig } from "./configService";
import { planFleet, type PlannerBin } from "./fleetPlanner";
import { LOCATION_PROFILES, type LocationType } from "../simulator/generateData";
import { predictWithPythonModel, type ForecastFeatureRow } from "./mlForecastBridge";
import { shouldCollect } from "./forecast";

export type StrategyName =
    | "fixed_daily"
    | "threshold_only"
    | "avg_rate_forecast"
    | "ml_forecast";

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

export interface FourWayForecastReport {
    data_source: "simulated";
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

const LOCATION_TYPES: LocationType[] = ["market", "office", "residential", "park"];

const createRng = (seed: number): (() => number) => {
    let t = seed >>> 0;
    return () => {
        t += 0x6d2b79f5;
        let r = Math.imul(t ^ (t >>> 15), 1 | t);
        r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
};

const gaussian = (rng: () => number): number => {
    const u = Math.max(1e-7, 1 - rng());
    const v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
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
 * Compares 4 strategies on the EXACT SAME 30-day simulated data patterns
 * (location types, weekday/weekend effects, random noise) across unseen seeds:
 *  1. fixed_daily:       visits every non-empty bin (fill >= 1)
 *  2. threshold_only:    visits bins >= threshold
 *  3. avg_rate_forecast: visits bins >= threshold OR predicted to hit 100% via past 7d avg rate
 *  4. ml_forecast:       visits bins >= threshold OR predicted to hit 100% via Random Forest
 */
export const runFourWayForecastComparison = (
    baseBins: PlannerBin[],
    trucks: Truck[],
    routing: RoutingConfig,
    thresholds: PriorityThresholds,
    options: { days?: number; seeds?: number[]; warmupDays?: number } = {}
): FourWayForecastReport => {
    const days = options.days ?? 30;
    const seeds = options.seeds ?? [501, 502, 503]; // unseen seeds (not used in train.py)
    const warmupDays = options.warmupDays ?? 7;

    const results: Record<StrategyName, Acc> = {
        fixed_daily: emptyAcc(),
        threshold_only: emptyAcc(),
        avg_rate_forecast: emptyAcc(),
        ml_forecast: emptyAcc()
    };

    const strategies: StrategyName[] = [
        "fixed_daily",
        "threshold_only",
        "avg_rate_forecast",
        "ml_forecast"
    ];

    for (const seed of seeds) {
        const rng = createRng(seed);

        const binMeta = baseBins.map((b, idx) => {
            const loc = LOCATION_TYPES[idx % LOCATION_TYPES.length]!;
            const prof = LOCATION_PROFILES[loc];
            const baseRate = prof.baseDailyMin + rng() * (prof.baseDailyMax - prof.baseDailyMin);
            const startFill = 10 + Math.floor(rng() * 50);
            return { ...b, location_type: loc, base_rate: baseRate, startFill };
        });

        // Pre-generate shared daily waste additions [day][binIdx] including warmup days
        const totalSimDays = warmupDays + days;
        const additions: number[][] = [];
        for (let d = 0; d < totalSimDays; d++) {
            const weekday = d % 7;
            const isWeekend = weekday >= 5 ? 1 : 0;
            const row: number[] = [];
            for (const m of binMeta) {
                const prof = LOCATION_PROFILES[m.location_type];
                const mult = isWeekend ? prof.weekendMultiplier : 1.0;
                const noise = 1 + gaussian(rng) * 0.16;
                row.push(Math.max(1, Number((m.base_rate * mult * Math.max(0.4, noise)).toFixed(2))));
            }
            additions.push(row);
        }

        // Batch-predict ML 24h increases using a single shared feature template per (day, bin)
        // Strictly past-looking: only warmup + days 0..d-1 are ever read.
        for (const strategy of strategies) {
            const fills = binMeta.map((m) => m.startFill);
            const history: number[][] = binMeta.map(() => []);

            // Warmup: populate past history so forecasts start with real past readings
            for (let d = 0; d < warmupDays; d++) {
                for (let i = 0; i < binMeta.length; i++) {
                    const inc = additions[d]![i]!;
                    history[i]!.push(inc);
                    fills[i] = Math.min(100, Math.round(fills[i]! + inc));
                    if (fills[i]! >= routing.minCollectFill) fills[i] = 0;
                }
            }

            // Main 30 evaluation days
            for (let d = warmupDays; d < totalSimDays; d++) {
                const weekday = d % 7;
                const isWeekend = weekday >= 5 ? 1 : 0;

                // Morning check: compute past-only forecasts BEFORE adding today's waste
                const avgPreds = binMeta.map((_, i) => {
                    const h = history[i]!.slice(-7);
                    return h.length > 0 ? h.reduce((s, v) => s + v, 0) / h.length : 0;
                });

                let mlPreds: number[] = [];
                if (strategy === "ml_forecast") {
                    const featureRows: ForecastFeatureRow[] = binMeta.map((m, i) => {
                        const h = history[i]!;
                        const lag1 = h[h.length - 1] ?? 0;
                        const lag2 = h[h.length - 2] ?? lag1;
                        const last3 = h.slice(-3);
                        const last7 = h.slice(-7);
                        return {
                            weekday,
                            is_weekend: isWeekend,
                            location_type: m.location_type,
                            fill_before: fills[i]!,
                            lag_1_increase: round2(lag1),
                            lag_2_increase: round2(lag2),
                            rolling_mean_3_increase: round2(last3.reduce((s, v) => s + v, 0) / Math.max(1, last3.length)),
                            rolling_mean_7_increase: round2(last7.reduce((s, v) => s + v, 0) / Math.max(1, last7.length))
                        };
                    });
                    mlPreds = predictWithPythonModel(featureRows, "rf");
                }

                // Decide which bins are eligible for TODAY's collection BEFORE day's waste arrives
                // (or flag them by keeping only eligible bins in plannerBins)
                const eligibleIds = new Set<number>();
                for (let i = 0; i < binMeta.length; i++) {
                    const fill = fills[i]!;
                    if (strategy === "fixed_daily") {
                        if (fill >= 1) eligibleIds.add(binMeta[i]!.id);
                    } else if (strategy === "threshold_only") {
                        if (fill >= routing.minCollectFill) eligibleIds.add(binMeta[i]!.id);
                    } else if (strategy === "avg_rate_forecast") {
                        if (fill >= routing.minCollectFill || shouldCollect(fill, avgPreds[i]! / 24, 24)) {
                            eligibleIds.add(binMeta[i]!.id);
                        }
                    } else if (strategy === "ml_forecast") {
                        if (fill >= routing.minCollectFill || shouldCollect(fill, mlPreds[i]! / 24, 24)) {
                            eligibleIds.add(binMeta[i]!.id);
                        }
                    }
                }

                // Plan route on eligible bins only (same single-truck-first planner rule for all 4)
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
                    strategy === "fixed_daily" ? "baseline" : "binflow"
                );

                // Reset ONLY collected bins to 0
                const collectedIds = new Set<number>();
                for (const r of plan.rounds) {
                    for (const s of r.stops) collectedIds.add(s.id);
                }
                for (let i = 0; i < binMeta.length; i++) {
                    if (collectedIds.has(binMeta[i]!.id)) fills[i] = 0;
                }

                // Now add today's waste and count overflows (reaching 100% before tomorrow's visit)
                for (let i = 0; i < binMeta.length; i++) {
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

    const totalDays = days * seeds.length;
    return {
        data_source: "simulated",
        params: {
            days,
            seeds,
            threshold: routing.minCollectFill,
            fuel_cost_per_litre: routing.fuelCostPerLitre,
            truck_cost_per_day: routing.truckCostPerDay,
            bin_count: baseBins.length,
            truck_count: trucks.length
        },
        methods: {
            fixed_daily: avgAcc(results.fixed_daily, totalDays),
            threshold_only: avgAcc(results.threshold_only, totalDays),
            avg_rate_forecast: avgAcc(results.avg_rate_forecast, totalDays),
            ml_forecast: avgAcc(results.ml_forecast, totalDays)
        },
        generated_at: new Date().toISOString()
    };
};
