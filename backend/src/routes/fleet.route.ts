import { Router, Request, Response } from "express";
import { getLiveFleetPlan } from "../services/fleetService";

const router = Router();

router.get("/trucks", async (_req: Request, res: Response) => {
    try {
        const plan = await getLiveFleetPlan();
        return res.status(200).json({
            count: plan.trucks.length,
            trucks: plan.trucks,
            unassignedBins: plan.unassignedBins.length,
            metrics: plan.metrics,
            fleet_requirement: plan.fleet_requirement,
            generated_at: plan.generated_at
        });
    } catch (error) {
        console.error("Error fetching live fleet trucks:", error);
        return res.status(500).json({
            message: "Failed to load fleet status"
        });
    }
});

router.get("/plan", async (_req: Request, res: Response) => {
    try {
        const plan = await getLiveFleetPlan();
        return res.status(200).json(plan);
    } catch (error) {
        console.error("Error generating fleet plan:", error);
        return res.status(500).json({
            message: "Failed to generate fleet plan"
        });
    }
});

export default router;
