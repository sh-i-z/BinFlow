import { Router, Request, Response } from "express";
import { getLiveOptimizationReport } from "../services/fleetService";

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

export default router;
