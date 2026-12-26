import type { Truck } from "../models/Truck";
import type { PriorityThresholds } from "../utils/binPriority";
import { calculateDistance } from "../utils/distance";
import type { RoutingConfig } from "./configService";
import { planFleet, type PlannerBin } from "./fleetPlanner";
import type { DistanceFn, DistanceMatrixMeta } from "./roadDistanceService";

export interface SimBinInput extends PlannerBin {
    fill_rate_per_tick: number;
}

export interface DailyAverageMetrics {
    trucks_used: number;
    distance_km: number;
    fleet_time_min: number;
    fuel_cost: number;
    truck_cost: number;
    total_cost: number;
    bins_collected: number;
    overflows: number;
}

export interface Sim30Options {
    days?: number;
    seeds?: number;
    dailyRateFactor?: number;
    dailyNoiseRatio?: number;
    startMinFill?: number;
    startMaxFill?: number;
}

export interface SeedSummary {
    seed: number;
    baseline_total_cost: number;
    binflow_total_cost: number;
    baseline_overflows: number;
    binflow_overflows: number;
    baseline_trucks_used: number;
    binflow_trucks_used: number;
}

export interface Simulation30Report {
    params: {
        threshold: number;
        fuel_cost_per_litre: number;
        fuel_litres_per_km: number;
        truck_cost_per_day: number;
        average_speed_kmh: number;
        service_minutes_per_stop: number;
        days: number;
        seeds: number;
        daily_rate_factor: number;
        daily_noise_ratio: number;
        bin_count: number;
        truck_count: number;
    };
    distance_meta?: DistanceMatrixMeta;
    assumptions: string[];
    baseline: DailyAverageMetrics;
    every_3_days: DailyAverageMetrics;
    binflow: DailyAverageMetrics;
    straight_line_comparison?: {
        baseline: DailyAverageMetrics;
        every_3_days: DailyAverageMetrics;
        binflow: DailyAverageMetrics;
    };
    diff_pct: {
        trucks_used: number;
        distance_km: number;
        fleet_time_min: number;
        fuel_cost: number;
        total_cost: number;
        bins_collected: number;
        overflows: number;
    };
    diff_vs_3day_pct: {
        trucks_used: number;
        distance_km: number;
        fleet_time_min: number;
        fuel_cost: number;
        total_cost: number;
        bins_collected: number;
        overflows: number;
    };
    outcome: {
        cheaper: "binflow" | "baseline" | "equal";
        daily_cost_delta: number;
        overflow_increased: boolean;
        headline: string;
        detail: string;
    };
    seed_breakdown: SeedSummary[];
    generated_at: string;
}

// Deterministic seeded PRNG (Mulberry32) so every run with the same inputs is reproducible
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

const pctDiff = (base: number, now: number): number => {
    if (base === 0) return now === 0 ? 0 : 100;
    return round2(((now - base) / base) * 100);
};

interface Accumulator {
    trucks_used: number;
    distance_km: number;
    fleet_time_min: number;
    fuel_cost: number;
    truck_cost: number;
    total_cost: number;
    bins_collected: number;
    overflows: number;
}

const emptyAcc = (): Accumulator => ({
    trucks_used: 0,
    distance_km: 0,
    fleet_time_min: 0,
    fuel_cost: 0,
    truck_cost: 0,
    total_cost: 0,
    bins_collected: 0,
    overflows: 0
});

const avgAcc = (acc: Accumulator, totalDays: number): DailyAverageMetrics => {
    const d = Math.max(1, totalDays);
    return {
        trucks_used: round2(acc.trucks_used / d),
        distance_km: round2(acc.distance_km / d),
        fleet_time_min: round2(acc.fleet_time_min / d),
        fuel_cost: Math.round(acc.fuel_cost / d),
        truck_cost: Math.round(acc.truck_cost / d),
        total_cost: Math.round(acc.total_cost / d),
        bins_collected: round2(acc.bins_collected / d),
        overflows: round2(acc.overflows / d)
    };
};

const simulateOneStrategy = (
    initialBins: SimBinInput[],
    dailyAdditions: number[][],
    trucks: Truck[],
    routing: RoutingConfig,
    thresholds: PriorityThresholds,
    strategy: "baseline" | "every_3_days" | "binflow",
    distanceFn: DistanceFn
): Accumulator => {
    const acc = emptyAcc();

    // Clone starting fill levels in memory (never mutates inputs or DB)
    const state: PlannerBin[] = initialBins.map((b) => ({
        id: b.id,
        name: b.name,
        latitude: Number(b.latitude),
        longitude: Number(b.longitude),
        fill_level: b.fill_level,
        max_waste_capacity_kg: Number(b.max_waste_capacity_kg || 100),
        estimated_waste_kg: Number(
            ((b.fill_level * Number(b.max_waste_capacity_kg || 100)) / 100).toFixed(2)
        )
    }));

    for (let day = 0; day < dailyAdditions.length; day++) {
        const adds = dailyAdditions[day];

        // 1. Fill every bin for this day; count an overflow whenever it reaches/stays >= 100%
        for (let i = 0; i < state.length; i++) {
            const nextFill = state[i].fill_level + adds[i];
            if (nextFill >= 100) {
                acc.overflows += 1;
                state[i].fill_level = 100;
            } else {
                state[i].fill_level = Math.max(0, Math.round(nextFill));
            }
            state[i].estimated_waste_kg = round2(
                (state[i].fill_level * state[i].max_waste_capacity_kg) / 100
            );
        }

        // Every-3-days baseline only dispatches on days 0, 3, 6, ...
        if (strategy === "every_3_days" && day % 3 !== 0) {
            continue;
        }

        // 2. Plan one daily run for this method (same truck rule for all 3 methods)
        const plan = planFleet(
            state,
            trucks,
            routing,
            thresholds,
            strategy === "binflow" ? "binflow" : "baseline",
            distanceFn
        );

        // 3. Reset ONLY collected bins to 0; uncollected and unserved keep their fill level
        const collectedIds = new Set<number>();
        for (const r of plan.rounds) {
            for (const s of r.stops) {
                collectedIds.add(s.id);
            }
        }
        for (const bin of state) {
            if (collectedIds.has(bin.id)) {
                bin.fill_level = 0;
                bin.estimated_waste_kg = 0;
            }
        }

        // 4. Record exact daily metrics
        const exactFuel = plan.metrics.distance_km * routing.fuelLitresPerKm * routing.fuelCostPerLitre;
        const exactTruckCost = plan.metrics.trucks_used * routing.truckCostPerDay;
        const exactTotalCost = exactFuel + exactTruckCost;

        acc.trucks_used += plan.metrics.trucks_used;
        acc.distance_km += plan.metrics.distance_km;
        acc.fleet_time_min += plan.metrics.fleet_time_min;
        acc.fuel_cost += exactFuel;
        acc.truck_cost += exactTruckCost;
        acc.total_cost += exactTotalCost;
        acc.bins_collected += plan.metrics.bins_collected;
    }

    return acc;
};

/**
 * Runs a paired 30-day in-memory simulation across N random seeds.
 * Both methods receive the EXACT SAME starting bin fills, daily fill additions,
 * trucks, depots, capacities, and shift limits.
 */
export const run30DayComparison = (
    bins: SimBinInput[],
    trucks: Truck[],
    routing: RoutingConfig,
    thresholds: PriorityThresholds,
    options: Sim30Options = {},
    distanceFn: DistanceFn = calculateDistance,
    distanceMeta?: DistanceMatrixMeta
): Simulation30Report => {
    const days = options.days ?? 30;
    const seeds = options.seeds ?? 10;
    // Per-tick rates in DB are ~0.8..4.2 %/tick (tuned for live UI ticks).
    // Multiplying by 10 converts them to realistic ~8..42 %/day (~2.5 to 12 days to fill).
    const dailyRateFactor = options.dailyRateFactor ?? 10;
    const dailyNoiseRatio = options.dailyNoiseRatio ?? 0.15;
    const startMinFill = options.startMinFill ?? 10;
    const startMaxFill = options.startMaxFill ?? 70;

    const baseTotal = emptyAcc();
    const every3Total = emptyAcc();
    const bfTotal = emptyAcc();
    const seedBreakdown: SeedSummary[] = [];

    for (let s = 1; s <= seeds; s++) {
        const rng = createRng(1000 + s * 7919);

        // Paired starting fill levels for this seed (shared by all 3 methods)
        const initialBins: SimBinInput[] = bins.map((b) => {
            const fill = startMinFill + Math.floor(rng() * (startMaxFill - startMinFill + 1));
            return {
                ...b,
                fill_level: fill,
                estimated_waste_kg: round2((fill * Number(b.max_waste_capacity_kg || 100)) / 100)
            };
        });

        // Paired daily fill additions matrix [day][binIdx] (shared by all 3 methods)
        const dailyAdditions: number[][] = [];
        for (let d = 0; d < days; d++) {
            const row: number[] = [];
            for (let i = 0; i < initialBins.length; i++) {
                const baseDaily = Number(initialBins[i].fill_rate_per_tick || 2) * dailyRateFactor;
                const noise = 1 + (rng() * 2 - 1) * dailyNoiseRatio;
                row.push(Math.max(0, baseDaily * noise));
            }
            dailyAdditions.push(row);
        }

        const baseAcc = simulateOneStrategy(initialBins, dailyAdditions, trucks, routing, thresholds, "baseline", distanceFn);
        const e3Acc = simulateOneStrategy(initialBins, dailyAdditions, trucks, routing, thresholds, "every_3_days", distanceFn);
        const bfAcc = simulateOneStrategy(initialBins, dailyAdditions, trucks, routing, thresholds, "binflow", distanceFn);

        (Object.keys(baseTotal) as (keyof Accumulator)[]).forEach((k) => {
            baseTotal[k] += baseAcc[k];
            every3Total[k] += e3Acc[k];
            bfTotal[k] += bfAcc[k];
        });

        seedBreakdown.push({
            seed: s,
            baseline_total_cost: Math.round(baseAcc.total_cost / days),
            binflow_total_cost: Math.round(bfAcc.total_cost / days),
            baseline_overflows: round2(baseAcc.overflows / days),
            binflow_overflows: round2(bfAcc.overflows / days),
            baseline_trucks_used: round2(baseAcc.trucks_used / days),
            binflow_trucks_used: round2(bfAcc.trucks_used / days)
        });
    }

    const totalDays = days * seeds;
    const baseline = avgAcc(baseTotal, totalDays);
    const every_3_days = avgAcc(every3Total, totalDays);
    const binflow = avgAcc(bfTotal, totalDays);

    const diff_pct = {
        trucks_used: pctDiff(baseline.trucks_used, binflow.trucks_used),
        distance_km: pctDiff(baseline.distance_km, binflow.distance_km),
        fleet_time_min: pctDiff(baseline.fleet_time_min, binflow.fleet_time_min),
        fuel_cost: pctDiff(baseline.fuel_cost, binflow.fuel_cost),
        total_cost: pctDiff(baseline.total_cost, binflow.total_cost),
        bins_collected: pctDiff(baseline.bins_collected, binflow.bins_collected),
        overflows: pctDiff(baseline.overflows, binflow.overflows)
    };

    const diff_vs_3day_pct = {
        trucks_used: pctDiff(every_3_days.trucks_used, binflow.trucks_used),
        distance_km: pctDiff(every_3_days.distance_km, binflow.distance_km),
        fleet_time_min: pctDiff(every_3_days.fleet_time_min, binflow.fleet_time_min),
        fuel_cost: pctDiff(every_3_days.fuel_cost, binflow.fuel_cost),
        total_cost: pctDiff(every_3_days.total_cost, binflow.total_cost),
        bins_collected: pctDiff(every_3_days.bins_collected, binflow.bins_collected),
        overflows: pctDiff(every_3_days.overflows, binflow.overflows)
    };

    const dailyCostDelta = binflow.total_cost - baseline.total_cost;
    const cheaper: "binflow" | "baseline" | "equal" =
        dailyCostDelta < 0 ? "binflow" : dailyCostDelta > 0 ? "baseline" : "equal";
    const overflowIncreased = binflow.overflows > baseline.overflows;

    let headline: string;
    let detail: string;
    if (cheaper === "binflow" && !overflowIncreased) {
        headline = `BinFlow lowers daily cost by ₹${Math.abs(dailyCostDelta)}/day without increasing overflow.`;
        detail = `Across ${seeds} seeds × ${days} days, BinFlow averages ₹${binflow.total_cost}/day vs ₹${baseline.total_cost}/day for fixed daily collection, with ${binflow.overflows} vs ${baseline.overflows} overflows/day.`;
    } else if (cheaper === "binflow" && overflowIncreased) {
        headline = `BinFlow lowers daily cost by ₹${Math.abs(dailyCostDelta)}/day, but overflows increased.`;
        detail = `BinFlow averages ₹${binflow.total_cost}/day vs ₹${baseline.total_cost}/day, while overflows rose from ${baseline.overflows} to ${binflow.overflows}/day. Lower the threshold to reduce overflows.`;
    } else if (cheaper === "baseline") {
        headline = `Fixed daily collection is cheaper by ₹${Math.abs(dailyCostDelta)}/day at these settings.`;
        detail = `BinFlow averages ₹${binflow.total_cost}/day vs ₹${baseline.total_cost}/day (${binflow.overflows} vs ${baseline.overflows} overflows/day).`;
    } else {
        headline = `Both methods cost the same (₹${binflow.total_cost}/day).`;
        detail = `Overflows average ${binflow.overflows}/day (BinFlow) vs ${baseline.overflows}/day (fixed daily).`;
    }

    const avgRatePerDay = bins.length > 0
        ? round2((bins.reduce((s, b) => s + Number(b.fill_rate_per_tick || 2), 0) / bins.length) * dailyRateFactor)
        : 0;

    return {
        params: {
            threshold: routing.minCollectFill,
            fuel_cost_per_litre: routing.fuelCostPerLitre,
            fuel_litres_per_km: routing.fuelLitresPerKm,
            truck_cost_per_day: routing.truckCostPerDay,
            average_speed_kmh: routing.averageSpeedKmh,
            service_minutes_per_stop: routing.serviceMinutesPerStop,
            days,
            seeds,
            daily_rate_factor: dailyRateFactor,
            daily_noise_ratio: dailyNoiseRatio,
            bin_count: bins.length,
            truck_count: trucks.length
        },
        distance_meta: distanceMeta,
        assumptions: [
            `Each bin's DB fill_rate_per_tick is multiplied by ${dailyRateFactor} to represent %/day (current fleet average: ~${avgRatePerDay}%/day, so bins typically fill in ${avgRatePerDay > 0 ? Math.round(100 / avgRatePerDay) : "—"} days).`,
            `Each day applies paired ±${Math.round(dailyNoiseRatio * 100)}% randomness from seeds 1..${seeds} so all three methods see the exact same daily waste arrivals.`,
            `Starting fill levels per seed are drawn uniformly from ${startMinFill}%–${startMaxFill}% in memory (DB is never modified).`,
            `An overflow event is counted each day a bin's fill level reaches or stays at 100% before that day's pickup.`,
            `Second baseline ("Every 3 days") collects all non-empty bins on days 0, 3, 6, ... using the exact same truck-dispatch rule.`,
            `Both baselines and BinFlow share the exact same single-truck-first rule: use Truck 1 up to its shift limit (multiple rounds allowed), then dispatch Truck 2 only if needed, then Truck 3.`,
            `Total daily cost = (distance_km × ${routing.fuelLitresPerKm} L/km × ₹${routing.fuelCostPerLitre}/L) + (trucks_used × ₹${routing.truckCostPerDay}/truck/day).`
        ],
        baseline,
        every_3_days,
        binflow,
        diff_pct,
        diff_vs_3day_pct,
        outcome: {
            cheaper,
            daily_cost_delta: dailyCostDelta,
            overflow_increased: overflowIncreased,
            headline,
            detail
        },
        seed_breakdown: seedBreakdown,
        generated_at: new Date().toISOString()
    };
};
