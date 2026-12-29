import { calculateDistance } from "../utils/distance";
import type { DistanceFn, DistanceMatrixMeta } from "./roadDistanceService";
import {
    DEFAULT_PRIORITY_THRESHOLDS,
    getBinPriority,
    type BinPriority,
    type PriorityThresholds
} from "../utils/binPriority";
import type { RoutingConfig } from "./configService";
import type { Truck } from "../models/Truck";

export interface PlannerBin {
    id: number;
    name: string;
    latitude: number;
    longitude: number;
    fill_level: number;
    max_waste_capacity_kg: number;
    estimated_waste_kg: number;
}

export interface PlannedStop {
    id: number;
    name: string;
    latitude: number;
    longitude: number;
    fill_level: number;
    estimated_waste_kg: number;
    priority: BinPriority;
}

export interface PlannedRound {
    id: number;
    truck_id: number;
    truck_code: string;
    round: number;
    status: "planned" | "running" | "completed";
    start: string;
    end: string;
    depot: { latitude: number; longitude: number };
    stops: PlannedStop[];
    load_kg: number;
    capacity_kg: number;
    distance_km: number;
    duration_min: number;
    points: [number, number][];
}

export interface TruckPlan {
    id: number;
    truck_code: string;
    capacity_kg: number;
    depot_latitude: number;
    depot_longitude: number;
    shift_duration_minutes: number;
    status: Truck["status"];
    load_kg: number;
    shift_used_minutes: number;
    current_round: number;
    completed_rounds: number;
    total_distance_km: number;
    assigned_bins: {
        id: number;
        name: string;
        latitude: number;
        longitude: number;
        fill_level: number;
        estimated_waste_kg: number;
        priority: BinPriority;
    }[];
    rounds: PlannedRound[];
}

export interface PlanMetrics {
    trucks_used: number;
    distance_km: number;
    fleet_time_min: number;
    bins_collected: number;
    unassigned_bins: number;
    waste_kg: number;
    critical_served: number;
    rounds: number;
    utilization_pct: number;
    balance_pct: number;
    fuel_cost: number;
    truck_cost: number;
    total_cost: number;
}

export interface FleetPlanResult {
    strategy: "binflow" | "baseline";
    trucks: TruckPlan[];
    rounds: PlannedRound[];
    unassignedBins: PlannedStop[];
    metrics: PlanMetrics;
}

export interface OptimizationReport {
    baseline: PlanMetrics;
    binflow: PlanMetrics;
    trucks: {
        truck_code: string;
        baseline_min: number;
        binflow_min: number;
        baseline_km: number;
        binflow_km: number;
    }[];
    routes: PlannedRound[];
    unassigned_bins: number;
    fuel_cost_per_litre: number;
    fuel_litres_per_km: number;
    distance_meta?: DistanceMatrixMeta;
    generated_at: string;
}

export const DEFAULT_ROUTING_CONFIG: RoutingConfig = {
    minCollectFill: 60,
    criticalFill: 80,
    overflowFill: 95,
    overflowProbThreshold: 0.4,
    retrainMaeThreshold: 6.0,
    averageSpeedKmh: 25,
    serviceMinutesPerStop: 4,
    fuelLitresPerKm: 0.35,
    fuelCostPerLitre: 95,
    truckCostPerDay: 2500,
    shiftStartHour: 8
};

const urgencyScore = (priority: BinPriority): number => {
    switch (priority) {
        case "critical": return 1.0;
        case "high": return 0.75;
        case "medium": return 0.5;
        default: return 0.25;
    }
};

const formatClock = (minutesFromMidnight: number): string => {
    const wrapped = Math.max(0, Math.round(minutesFromMidnight)) % (24 * 60);
    const hh = String(Math.floor(wrapped / 60)).padStart(2, "0");
    const mm = String(wrapped % 60).padStart(2, "0");
    return `${hh}:${mm}`;
};

const driveMinutes = (distanceKm: number, averageSpeedKmh: number): number =>
    (distanceKm / Math.max(1, averageSpeedKmh)) * 60;

const round1 = (n: number): number => Math.round(n * 10) / 10;
const round2 = (n: number): number => Math.round(n * 100) / 100;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

const wasteOf = (bin: PlannerBin): number => {
    const est = Number(bin.estimated_waste_kg);
    if (Number.isFinite(est) && est > 0) return round2(est);
    return round2((Number(bin.fill_level) * Number(bin.max_waste_capacity_kg || 100)) / 100);
};

interface WorkingTruck {
    truck: Truck;
    shiftUsedMin: number;
    distanceKm: number;
    totalLoadKg: number;
    roundCapacitySumKg: number;
    rounds: PlannedRound[];
}

const normalizeRoundPoints = (rounds: PlannedRound[]): void => {
    const coords: { lat: number; lng: number }[] = [];
    for (const r of rounds) {
        coords.push({ lat: r.depot.latitude, lng: r.depot.longitude });
        for (const s of r.stops) {
            coords.push({ lat: s.latitude, lng: s.longitude });
        }
    }
    if (coords.length === 0) return;

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;

    for (const c of coords) {
        if (c.lat < minLat) minLat = c.lat;
        if (c.lat > maxLat) maxLat = c.lat;
        if (c.lng < minLng) minLng = c.lng;
        if (c.lng > maxLng) maxLng = c.lng;
    }

    const latSpan = maxLat - minLat || 0.01;
    const lngSpan = maxLng - minLng || 0.01;

    const project = (lat: number, lng: number): [number, number] => [
        round3((lng - minLng) / lngSpan),
        round3(1 - (lat - minLat) / latSpan)
    ];

    for (const r of rounds) {
        r.points = [
            project(r.depot.latitude, r.depot.longitude),
            ...r.stops.map((s) => project(s.latitude, s.longitude)),
            project(r.depot.latitude, r.depot.longitude)
        ];
    }
};

/**
 * Multi-truck capacity-constrained planner.
 * Guarantees:
 * - Every truck starts and returns to its own depot on every round.
 * - A full truck returns to its depot and remaining bins go to another truck (or next round).
 * - No bin is ever assigned to more than one truck or round.
 */
export const planFleet = (
    bins: PlannerBin[],
    trucks: Truck[],
    routing: RoutingConfig = DEFAULT_ROUTING_CONFIG,
    thresholds: PriorityThresholds = DEFAULT_PRIORITY_THRESHOLDS,
    strategy: "binflow" | "baseline" = "binflow",
    distanceFn: DistanceFn = calculateDistance
): FleetPlanResult => {
    const startMin = routing.shiftStartHour * 60;

    // Candidate bins that need collection (skip empty bins)
    const minFill = strategy === "baseline" ? 1 : routing.minCollectFill;
    const remaining: (PlannerBin & { waste: number; priority: BinPriority })[] = bins
        .filter((b) => Number(b.fill_level) >= minFill)
        .map((b) => ({
            ...b,
            latitude: Number(b.latitude),
            longitude: Number(b.longitude),
            fill_level: Number(b.fill_level),
            max_waste_capacity_kg: Number(b.max_waste_capacity_kg || 100),
            estimated_waste_kg: wasteOf(b),
            waste: wasteOf(b),
            priority: getBinPriority(Number(b.fill_level), thresholds)
        }));

    const working: WorkingTruck[] = trucks.map((truck) => ({
        truck: {
            ...truck,
            id: Number(truck.id),
            capacity_kg: Number(truck.capacity_kg),
            depot_latitude: Number(truck.depot_latitude),
            depot_longitude: Number(truck.depot_longitude),
            shift_duration_minutes: Number(truck.shift_duration_minutes)
        },
        shiftUsedMin: 0,
        distanceKm: 0,
        totalLoadKg: 0,
        roundCapacitySumKg: 0,
        rounds: []
    }));

    const assignedIds = new Set<number>();
    const allRounds: PlannedRound[] = [];
    let globalRoundId = 1;

    // Keep dispatching eligible trucks until no remaining bin fits on any truck
    const eligible = working.filter((w) => w.truck.status !== "maintenance");
    const exhausted = new Set<number>();

    while (remaining.length > 0 && exhausted.size < eligible.length) {
        // Shared truck-dispatch rule for BOTH methods:
        // Use one truck up to its shift limit (multiple rounds allowed,
        // respecting capacity & depot return) and dispatch another only when needed.
        const candidates = eligible.filter((w) => !exhausted.has(w.truck.id));
        if (candidates.length === 0) break;

        candidates.sort((a, b) => a.truck.id - b.truck.id);

        const active = candidates[0];
        const depot = {
            latitude: active.truck.depot_latitude,
            longitude: active.truck.depot_longitude
        };

        let currentLat = depot.latitude;
        let currentLng = depot.longitude;
        let roundLoad = 0;
        let roundDist = 0;
        let roundTime = 0;
        let returnedToDepot = false;
        const roundStops: PlannedStop[] = [];
        const remainingShift = active.truck.shift_duration_minutes - active.shiftUsedMin;

        while (remaining.length > 0) {
            let bestIdx = -1;
            let bestScore = -Infinity;
            let bestLegDist = 0;
            let bestReturnDist = 0;
            let bestAddedTime = 0;

            for (let i = 0; i < remaining.length; i++) {
                const bin = remaining[i];
                if (assignedIds.has(bin.id)) continue;

                // Must fit inside remaining truck capacity
                if (roundLoad + bin.waste > active.truck.capacity_kg) continue;

                const legDist = distanceFn(
                    currentLat,
                    currentLng,
                    bin.latitude,
                    bin.longitude
                );
                const returnDist = distanceFn(
                    bin.latitude,
                    bin.longitude,
                    depot.latitude,
                    depot.longitude
                );
                const addedDrive = driveMinutes(legDist, routing.averageSpeedKmh);
                const returnDrive = driveMinutes(returnDist, routing.averageSpeedKmh);
                const addedTime = addedDrive + routing.serviceMinutesPerStop;

                // Ensure truck can still return to depot within its shift
                if (roundTime + addedTime + returnDrive > remainingShift) continue;

                let score: number;
                if (strategy === "baseline") {
                    // Nearest-first ignoring fill priority
                    score = -legDist;
                } else {
                    const proximity = 1 / (1 + legDist);
                    const urgency = urgencyScore(bin.priority);
                    score = bin.fill_level >= routing.overflowFill
                        ? 2 + proximity
                        : bin.fill_level >= routing.criticalFill
                            ? 1.2 + 0.5 * urgency + 0.5 * proximity
                            : 0.7 * urgency + 0.3 * proximity;
                }

                if (score > bestScore) {
                    bestScore = score;
                    bestIdx = i;
                    bestLegDist = legDist;
                    bestReturnDist = returnDist;
                    bestAddedTime = addedTime;
                }
            }

            if (bestIdx === -1) break;

            const chosen = remaining.splice(bestIdx, 1)[0];
            assignedIds.add(chosen.id);

            roundStops.push({
                id: chosen.id,
                name: chosen.name,
                latitude: chosen.latitude,
                longitude: chosen.longitude,
                fill_level: chosen.fill_level,
                estimated_waste_kg: chosen.waste,
                priority: chosen.priority
            });

            roundLoad = round2(roundLoad + chosen.waste);
            roundDist = round3(roundDist + bestLegDist);
            roundTime += bestAddedTime;
            currentLat = chosen.latitude;
            currentLng = chosen.longitude;

            // Full truck returns to its depot immediately
            if (roundLoad >= active.truck.capacity_kg) {
                roundDist = round3(roundDist + bestReturnDist);
                roundTime += driveMinutes(bestReturnDist, routing.averageSpeedKmh);
                returnedToDepot = true;
                break;
            }
        }

        if (roundStops.length === 0) {
            exhausted.add(active.truck.id);
            continue;
        }

        // Add return-to-depot leg exactly once if not already added at full capacity
        if (!returnedToDepot) {
            const last = roundStops[roundStops.length - 1];
            const returnDist = distanceFn(
                last.latitude,
                last.longitude,
                depot.latitude,
                depot.longitude
            );
            roundDist = round3(roundDist + returnDist);
            roundTime += driveMinutes(returnDist, routing.averageSpeedKmh);
        }

        const roundDuration = Math.round(roundTime);
        const startOffset = startMin + Math.round(active.shiftUsedMin);
        const endOffset = startOffset + roundDuration;

        const round: PlannedRound = {
            id: globalRoundId++,
            truck_id: active.truck.id,
            truck_code: active.truck.truck_code,
            round: active.rounds.length + 1,
            status: active.truck.status === "active" && active.rounds.length === 0
                ? "running"
                : "planned",
            start: formatClock(startOffset),
            end: formatClock(endOffset),
            depot,
            stops: roundStops,
            load_kg: round2(roundLoad),
            capacity_kg: active.truck.capacity_kg,
            distance_km: round3(roundDist),
            duration_min: roundDuration,
            points: []
        };

        active.rounds.push(round);
        active.shiftUsedMin += roundDuration;
        active.distanceKm = round3(active.distanceKm + roundDist);
        active.totalLoadKg = round2(active.totalLoadKg + roundLoad);
        active.roundCapacitySumKg += active.truck.capacity_kg;
        allRounds.push(round);
    }

    normalizeRoundPoints(allRounds);

    const truckPlans: TruckPlan[] = working.map((w) => {
        const assignedBins = w.rounds.flatMap((r) =>
            r.stops.map((s) => ({
                id: s.id,
                name: s.name,
                latitude: s.latitude,
                longitude: s.longitude,
                fill_level: s.fill_level,
                estimated_waste_kg: s.estimated_waste_kg,
                priority: s.priority
            }))
        );
        const activeRound = w.rounds.find((r) => r.status === "running");

        return {
            id: w.truck.id,
            truck_code: w.truck.truck_code,
            capacity_kg: w.truck.capacity_kg,
            depot_latitude: w.truck.depot_latitude,
            depot_longitude: w.truck.depot_longitude,
            shift_duration_minutes: w.truck.shift_duration_minutes,
            status: w.truck.status,
            load_kg: activeRound
                ? activeRound.load_kg
                : w.rounds[0]?.load_kg ?? 0,
            shift_used_minutes: Math.round(w.shiftUsedMin),
            current_round: w.rounds.length > 0 ? 1 : 0,
            completed_rounds: 0,
            total_distance_km: round2(w.distanceKm),
            assigned_bins: assignedBins,
            rounds: w.rounds
        };
    });

    const totalDist = round2(allRounds.reduce((s, r) => s + r.distance_km, 0));
    const totalTime = Math.round(allRounds.reduce((s, r) => s + r.duration_min, 0));
    const binsCollected = allRounds.reduce((s, r) => s + r.stops.length, 0);
    const totalWaste = round2(allRounds.reduce((s, r) => s + r.load_kg, 0));
    const criticalServed = allRounds.reduce(
        (s, r) => s + r.stops.filter((b) => b.priority === "critical").length,
        0
    );
    const capSum = working.reduce((s, w) => s + w.roundCapacitySumKg, 0);
    const utilizationPct = capSum > 0 ? Math.round((totalWaste / capSum) * 100) : 0;

    // Workload balance across eligible trucks (100% = perfectly even shift times)
    const times = working
        .filter((w) => w.truck.status !== "maintenance")
        .map((w) => w.shiftUsedMin);
    let balancePct = 100;
    if (times.length > 1) {
        const maxT = Math.max(...times);
        const avgT = times.reduce((s, t) => s + t, 0) / times.length;
        balancePct = maxT > 0 ? Math.round((avgT / maxT) * 100) : 100;
    }

    const trucksUsed = working.filter((w) => w.rounds.length > 0).length;
    const fuelCost = round2(totalDist * routing.fuelLitresPerKm * routing.fuelCostPerLitre);
    const truckCost = round2(trucksUsed * (routing.truckCostPerDay ?? 0));
    const totalCost = round2(fuelCost + truckCost);

    const unassignedBins: PlannedStop[] = remaining.map((b) => ({
        id: b.id,
        name: b.name,
        latitude: b.latitude,
        longitude: b.longitude,
        fill_level: b.fill_level,
        estimated_waste_kg: b.waste,
        priority: b.priority
    }));

    return {
        strategy,
        trucks: truckPlans,
        rounds: allRounds,
        unassignedBins,
        metrics: {
            trucks_used: trucksUsed,
            distance_km: round1(totalDist),
            fleet_time_min: totalTime,
            bins_collected: binsCollected,
            unassigned_bins: unassignedBins.length,
            waste_kg: Math.round(totalWaste),
            critical_served: criticalServed,
            rounds: allRounds.length,
            utilization_pct: utilizationPct,
            balance_pct: balancePct,
            fuel_cost: Math.round(fuelCost),
            truck_cost: Math.round(truckCost),
            total_cost: Math.round(totalCost)
        }
    };
};

export const buildOptimizationReport = (
    bins: PlannerBin[],
    trucks: Truck[],
    routing: RoutingConfig,
    thresholds: PriorityThresholds,
    distanceFn: DistanceFn = calculateDistance,
    distanceMeta?: DistanceMatrixMeta
): OptimizationReport => {
    const baseline = planFleet(bins, trucks, routing, thresholds, "baseline", distanceFn);
    const binflow = planFleet(bins, trucks, routing, thresholds, "binflow", distanceFn);

    const baseByCode = new Map(baseline.trucks.map((t) => [t.truck_code, t]));
    const bfByCode = new Map(binflow.trucks.map((t) => [t.truck_code, t]));

    const truckCodes = trucks.map((t) => t.truck_code);
    const truckCompare = truckCodes.map((code) => ({
        truck_code: code,
        baseline_min: baseByCode.get(code)?.shift_used_minutes ?? 0,
        binflow_min: bfByCode.get(code)?.shift_used_minutes ?? 0,
        baseline_km: baseByCode.get(code)?.total_distance_km ?? 0,
        binflow_km: bfByCode.get(code)?.total_distance_km ?? 0
    }));

    return {
        baseline: baseline.metrics,
        binflow: binflow.metrics,
        trucks: truckCompare,
        routes: binflow.rounds,
        unassigned_bins: binflow.unassignedBins.length,
        fuel_cost_per_litre: routing.fuelCostPerLitre,
        fuel_litres_per_km: routing.fuelLitresPerKm,
        distance_meta: distanceMeta,
        generated_at: new Date().toISOString()
    };
};
