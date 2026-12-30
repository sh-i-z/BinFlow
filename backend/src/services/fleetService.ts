import { pool } from "../config/db";
import { getAppConfig } from "./configService";
import { getAllTrucks } from "./truckService";
import {
    buildOptimizationReport,
    planFleet,
    type PlannerBin
} from "./fleetPlanner";
import { computeFleetRequirement } from "./fleetRequirement";
import { MAX_FLEET_SIZE } from "./truckService";
import { buildRoadDistanceProvider } from "./roadDistanceService";
import { run30DayComparison } from "./simulation30Day";
import { TICKS_PER_SIM_DAY } from "./readingsService";
import { calculateDistance } from "../utils/distance";

export const fetchPlannerBins = async (): Promise<PlannerBin[]> => {
    const result = await pool.query(`
        SELECT id, name, latitude, longitude, fill_level,
               max_waste_capacity_kg, estimated_waste_kg, fill_rate_per_tick
        FROM bins
        ORDER BY id ASC
    `);

    return result.rows.map((row) => ({
        id: Number(row.id),
        name: String(row.name),
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
        fill_level: Number(row.fill_level),
        max_waste_capacity_kg: Number(row.max_waste_capacity_kg ?? 100),
        estimated_waste_kg: Number(row.estimated_waste_kg ?? 0)
    }));
};

export const fetchSimBins = async () => {
    const result = await pool.query(`
        SELECT id, name, latitude, longitude, fill_level,
               max_waste_capacity_kg, estimated_waste_kg, fill_rate_per_tick
        FROM bins
        ORDER BY id ASC
    `);

    return result.rows.map((row) => ({
        id: Number(row.id),
        name: String(row.name),
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
        fill_level: Number(row.fill_level),
        max_waste_capacity_kg: Number(row.max_waste_capacity_kg ?? 100),
        estimated_waste_kg: Number(row.estimated_waste_kg ?? 0),
        fill_rate_per_tick: Number(row.fill_rate_per_tick ?? 2)
    }));
};

export const getLiveFleetPlan = async () => {
    const [bins, trucks, config] = await Promise.all([
        fetchPlannerBins(),
        getAllTrucks(),
        getAppConfig()
    ]);

    const points = [
        ...bins.map((b) => ({ latitude: b.latitude, longitude: b.longitude })),
        ...trucks.map((t) => ({ latitude: t.depot_latitude, longitude: t.depot_longitude }))
    ];
    const road = await buildRoadDistanceProvider(points);

    const plan = planFleet(
        bins,
        trucks,
        config.routing,
        config.priorityThresholds,
        "binflow",
        road.distanceFn
    );

    const fleetRequirement = computeFleetRequirement({
        registeredTrucks: plan.trucks,
        demandBins: bins,
        unassignedBinsCount: plan.unassignedBins.length,
        minCollectFill: config.routing.minCollectFill,
        criticalThreshold: config.priorityThresholds.highMax,
        maxFleetSize: MAX_FLEET_SIZE
    });

    return {
        ...plan,
        fleet_requirement: fleetRequirement,
        distance_meta: road.meta,
        config: {
            routing: config.routing,
            priorityThresholds: config.priorityThresholds
        },
        generated_at: new Date().toISOString()
    };
};

export const getLiveOptimizationReport = async () => {
    const [bins, trucks, config] = await Promise.all([
        fetchPlannerBins(),
        getAllTrucks(),
        getAppConfig()
    ]);

    const points = [
        ...bins.map((b) => ({ latitude: b.latitude, longitude: b.longitude })),
        ...trucks.map((t) => ({ latitude: t.depot_latitude, longitude: t.depot_longitude }))
    ];
    const road = await buildRoadDistanceProvider(points);

    return buildOptimizationReport(
        bins,
        trucks,
        config.routing,
        config.priorityThresholds,
        road.distanceFn,
        road.meta
    );
};

export const getLiveSimulation30 = async (overrides: {
    threshold?: number;
    fuelPrice?: number;
    truckCost?: number;
    days?: number;
    seeds?: number;
}) => {
    const [bins, trucks, config] = await Promise.all([
        fetchSimBins(),
        getAllTrucks(),
        getAppConfig()
    ]);

    const points = [
        ...bins.map((b) => ({ latitude: b.latitude, longitude: b.longitude })),
        ...trucks.map((t) => ({ latitude: t.depot_latitude, longitude: t.depot_longitude }))
    ];
    const road = await buildRoadDistanceProvider(points);

    const routing = {
        ...config.routing,
        minCollectFill: overrides.threshold ?? config.routing.minCollectFill,
        fuelCostPerLitre: overrides.fuelPrice ?? config.routing.fuelCostPerLitre,
        truckCostPerDay: overrides.truckCost ?? config.routing.truckCostPerDay
    };

    const simOpts = {
        days: overrides.days ?? 30,
        seeds: overrides.seeds ?? 10,
        dailyRateFactor: TICKS_PER_SIM_DAY
    };

    const roadReport = run30DayComparison(
        bins,
        trucks,
        routing,
        config.priorityThresholds,
        simOpts,
        road.distanceFn,
        road.meta
    );

    const straightReport = run30DayComparison(
        bins,
        trucks,
        routing,
        config.priorityThresholds,
        simOpts,
        calculateDistance
    );

    return {
        ...roadReport,
        straight_line_comparison: {
            baseline: straightReport.baseline,
            every_3_days: straightReport.every_3_days,
            binflow: straightReport.binflow
        }
    };
};
