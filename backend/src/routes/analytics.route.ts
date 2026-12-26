import { Router, Request, Response } from "express";
import { getAppConfig } from "../services/configService";
import { fetchPlannerBins, getLiveOptimizationReport, getLiveSimulation30 } from "../services/fleetService";
import { runFourWayForecastComparison } from "../services/simulation30Forecast";
import { getAllTrucks } from "../services/truckService";

const router = Router();

router.get("/optimization", async (_req: Request, res: Response) => {
    try {
        const report = await getLiveOptimizationReport();
        return res.status(200).json(report);
    } catch (error) {
        console.error("Error generating optimization report:", error);
        return res.status(500).json({
            message: "Failed to compute optimization report"
        });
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

        const report = await getLiveSimulation30({
            threshold,
            fuelPrice,
            truckCost,
            days,
            seeds
        });
        return res.status(200).json(report);
    } catch (error) {
        console.error("Error running 30-day simulation:", error);
        return res.status(500).json({
            message: "Failed to run 30-day simulation"
        });
    }
});

router.get("/simulation30-forecast", async (_req: Request, res: Response) => {
    try {
        const [bins, trucks, config] = await Promise.all([
            fetchPlannerBins(),
            getAllTrucks(),
            getAppConfig()
        ]);
        const report = runFourWayForecastComparison(
            bins,
            trucks,
            config.routing,
            config.priorityThresholds
        );
        return res.status(200).json(report);
    } catch (error) {
        console.error("Error running 4-way forecast comparison:", error);
        return res.status(500).json({
            message: "Failed to run 4-way forecast comparison"
        });
    }
});

export default router;
