import { Router, Request, Response } from "express";
import { getAppConfig } from "../services/configService";
import { planFleet } from "../services/fleetPlanner";
import { fetchPlannerBins, getLiveOptimizationReport, getLiveSimulation30 } from "../services/fleetService";
import { runSixWayForecastComparison } from "../services/simulation30Forecast";
import { getAllTrucks } from "../services/truckService";
import { buildRoadDistanceProvider } from "../services/roadDistanceService";
import { getMonitoringSummary, maybeRetrainOnDrift } from "../services/monitoringService";
import { predictBatchFastApi, type MlFeatureRow } from "../services/mlServiceClient";
import { assignLocationType, getIsWeekend, type LocationType } from "../simulator/fillModel";
import { pool } from "../config/db";

const router = Router();

router.get("/optimization", async (_req: Request, res: Response) => {
    try {
        const report = await getLiveOptimizationReport();
        return res.status(200).json(report);
    } catch (error) {
        console.error("Error generating optimization report:", error);
        return res.status(500).json({ message: "Failed to compute optimization report" });
    }
});

router.get("/simulation30", async (req: Request, res: Response) => {
    try {
        const parseNum = (raw: unknown): number | undefined => {
            if (raw === undefined || raw === "") return undefined;
            const n = Number(raw);
            return Number.isFinite(n) ? n : NaN;
        };

        const threshold = parseNum(req.query.threshold);
        const fuelPrice = parseNum(req.query.fuelPrice);
        const truckCost = parseNum(req.query.truckCost);
        const days = parseNum(req.query.days);
        const seeds = parseNum(req.query.seeds);

        if (threshold !== undefined && (Number.isNaN(threshold) || threshold < 1 || threshold > 100)) {
            return res.status(400).json({ message: "threshold must be between 1 and 100" });
        }
        if (fuelPrice !== undefined && (Number.isNaN(fuelPrice) || fuelPrice < 0 || fuelPrice > 1000)) {
            return res.status(400).json({ message: "fuelPrice must be between 0 and 1000" });
        }
        if (truckCost !== undefined && (Number.isNaN(truckCost) || truckCost < 0 || truckCost > 100000)) {
            return res.status(400).json({ message: "truckCost must be between 0 and 100000" });
        }
        if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 90)) {
            return res.status(400).json({ message: "days must be an integer between 1 and 90" });
        }
        if (seeds !== undefined && (!Number.isInteger(seeds) || seeds < 1 || seeds > 30)) {
            return res.status(400).json({ message: "seeds must be an integer between 1 and 30" });
        }

        const report = await getLiveSimulation30({ threshold, fuelPrice, truckCost, days, seeds });
        return res.status(200).json(report);
    } catch (error) {
        console.error("Error running 30-day simulation:", error);
        return res.status(500).json({ message: "Failed to run 30-day simulation" });
    }
});

router.get("/simulation30-forecast", async (req: Request, res: Response) => {
    try {
        const [binsRes, trucks, config] = await Promise.all([
            pool.query(`
                SELECT id, name, latitude, longitude, fill_level,
                       max_waste_capacity_kg, estimated_waste_kg, location_type
                FROM bins
                ORDER BY id ASC
            `),
            getAllTrucks(),
            getAppConfig()
        ]);

        const bins = binsRes.rows.map((row) => ({
            id: Number(row.id),
            name: String(row.name),
            latitude: Number(row.latitude),
            longitude: Number(row.longitude),
            fill_level: Number(row.fill_level),
            max_waste_capacity_kg: Number(row.max_waste_capacity_kg ?? 100),
            estimated_waste_kg: Number(row.estimated_waste_kg ?? 0),
            location_type: (["market", "office", "residential", "park"].includes(row.location_type)
                ? row.location_type
                : assignLocationType(Number(row.id))) as LocationType
        }));

        const points = [
            ...bins.map((b) => ({ latitude: b.latitude, longitude: b.longitude })),
            ...trucks.map((t) => ({ latitude: t.depot_latitude, longitude: t.depot_longitude }))
        ];
        const road = await buildRoadDistanceProvider(points, 12, false);

        const rawThreshold = req.query.threshold !== undefined ? Number(req.query.threshold) : undefined;
        const rawFuelPrice = req.query.fuelPrice !== undefined ? Number(req.query.fuelPrice) : undefined;
        const rawTruckCost = req.query.truckCost !== undefined ? Number(req.query.truckCost) : undefined;

        const routing = {
            ...config.routing,
            minCollectFill: Number.isFinite(rawThreshold) ? rawThreshold! : config.routing.minCollectFill,
            fuelCostPerLitre: Number.isFinite(rawFuelPrice) ? rawFuelPrice! : config.routing.fuelCostPerLitre,
            truckCostPerDay: Number.isFinite(rawTruckCost) ? rawTruckCost! : config.routing.truckCostPerDay
        };

        const report = await runSixWayForecastComparison(
            bins,
            trucks,
            routing,
            config.priorityThresholds,
            {
                days: 30,
                seeds: [301, 302, 303, 304, 305, 306, 307, 308, 309, 310],
                distanceFn: road.distanceFn,
                distanceMeta: road.meta
            }
        );

        return res.status(200).json(report);
    } catch (error) {
        console.error("Error running 6-way forecast comparison:", error);
        return res.status(500).json({ message: "Failed to run 6-way forecast comparison" });
    }
});

router.get("/ml-status", async (_req: Request, res: Response) => {
    try {
        const summary = await getMonitoringSummary();
        return res.status(200).json(summary);
    } catch (error) {
        console.error("Error fetching ML status:", error);
        return res.status(500).json({ message: "Failed to fetch ML status" });
    }
});

router.post("/ml-retrain", async (_req: Request, res: Response) => {
    try {
        const out = await maybeRetrainOnDrift();
        return res.status(200).json(out);
    } catch (error) {
        console.error("Error triggering ML retrain:", error);
        return res.status(500).json({ message: "Failed to retrain model" });
    }
});

router.get("/bin-forecasts", async (_req: Request, res: Response) => {
    try {
        const binsRes = await pool.query(`
            SELECT id, fill_level, fill_rate_per_tick, location_type
            FROM bins
            ORDER BY id ASC
        `);

        const nowDay = new Date().getDay();
        const weekday = (nowDay + 6) % 7; // Mon=0..Sun=6
        const isWeekend = getIsWeekend(weekday);

        const rows: MlFeatureRow[] = binsRes.rows.map((r) => {
            const dailyBase = Math.max(1, Number(r.fill_rate_per_tick ?? 2) * 10);
            const loc = (["market", "office", "residential", "park"].includes(r.location_type)
                ? r.location_type
                : assignLocationType(Number(r.id))) as LocationType;
            return {
                weekday,
                is_weekend: isWeekend,
                location_type: loc,
                fill_before: Number(r.fill_level),
                lag_1_increase: dailyBase,
                lag_2_increase: dailyBase,
                rolling_mean_3_increase: dailyBase,
                rolling_mean_7_increase: dailyBase
            };
        });

        const pred = await predictBatchFastApi(rows);
        const forecasts = binsRes.rows.map((r, i) => ({
            bin_id: Number(r.id),
            location_type: rows[i]!.location_type,
            predicted_increase_24h: pred.predictions[i] ?? 0,
            predicted_fill_24h: pred.predicted_fills[i] ?? Number(r.fill_level),
            overflow_probability: pred.overflow_probabilities[i] ?? 0
        }));

        return res.status(200).json({
            source: pred.source,
            model: pred.model,
            warning: pred.warning,
            forecasts
        });
    } catch (error) {
        console.error("Error fetching bin forecasts:", error);
        return res.status(500).json({ message: "Failed to compute bin forecasts" });
    }
});

// BinFlow 2.0: Real Zenodo ML metrics & OR-Tools routing report endpoints
router.get("/binflow2-report", async (_req: Request, res: Response) => {
    try {
        const fs = await import("node:fs");
        const path = await import("node:path");
        const reportsDir = path.resolve(process.cwd(), "..", "ml", "reports");

        const readJson = (name: string) => {
            const fp = path.join(reportsDir, name);
            if (!fs.existsSync(fp)) return null;
            return JSON.parse(fs.readFileSync(fp, "utf8"));
        };

        return res.status(200).json({
            phase1: readJson("phase1_data_report.json"),
            phase2: readJson("phase2_ml_report.json"),
            phase3: readJson("phase3_routing_report.json"),
        });
    } catch (error) {
        console.error("Error loading BinFlow 2.0 reports:", error);
        return res.status(500).json({ message: "Failed to load BinFlow 2.0 reports" });
    }
});

// BinFlow 2.0: Dynamic reassignment when a truck becomes unavailable
router.post("/dynamic-reassign", async (req: Request, res: Response) => {
    try {
        const truckId = Number(req.body?.truckId);
        const status = req.body?.status === "maintenance" ? "maintenance" : "available";
        if (!Number.isInteger(truckId) || truckId <= 0) {
            return res.status(400).json({ message: "Valid positive truckId required" });
        }

        const [bins, trucks, config] = await Promise.all([
            fetchPlannerBins(),
            getAllTrucks(),
            getAppConfig()
        ]);

        // Simulate status override without mutating existing DB rows unless requested
        const updatedTrucks = trucks.map((t) =>
            t.id === truckId ? { ...t, status: status as typeof t.status } : t
        );
        const points = [
            ...bins.map((b) => ({ latitude: b.latitude, longitude: b.longitude })),
            ...updatedTrucks.map((t) => ({ latitude: t.depot_latitude, longitude: t.depot_longitude }))
        ];
        const road = await buildRoadDistanceProvider(points, 12, false);
        const plan = planFleet(
            bins,
            updatedTrucks,
            config.routing,
            config.priorityThresholds,
            "binflow",
            road.distanceFn
        );

        return res.status(200).json({
            reassigned_for_truck_id: truckId,
            simulated_status: status,
            trucks_used: plan.metrics.trucks_used,
            bins_collected: plan.metrics.bins_collected,
            unassigned_bins: plan.metrics.unassigned_bins,
            total_distance_km: plan.metrics.distance_km,
            total_cost: plan.metrics.total_cost,
            routes: plan.rounds,
        });
    } catch (error) {
        console.error("Error during dynamic reassignment:", error);
        return res.status(500).json({ message: "Failed to dynamically reassign routes" });
    }
});

// Keep reference to fetchPlannerBins for compatibility
void fetchPlannerBins;

export default router;
