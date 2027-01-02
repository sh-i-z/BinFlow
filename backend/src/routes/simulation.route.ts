import { Router, Request, Response } from "express";
import { requireAdminToken } from "../middleware/requireAdminToken";
import {
    getSimulationStatus,
    pauseSimulation,
    resetSimulation,
    resumeSimulation,
    setSimulationSpeed
} from "../simulator/simulationEngine";

const router = Router();

router.get("/status", (_req: Request, res: Response) => {
    return res.status(200).json(getSimulationStatus());
});

router.post("/pause", (_req: Request, res: Response) => {
    pauseSimulation();
    return res.status(200).json({
        message: "Simulation paused",
        status: getSimulationStatus()
    });
});

router.post("/resume", (_req: Request, res: Response) => {
    resumeSimulation();
    return res.status(200).json({
        message: "Simulation resumed",
        status: getSimulationStatus()
    });
});

router.post("/speed", (req: Request, res: Response) => {
    const rawSpeed = Number(req.body?.speed);
    const current = getSimulationStatus();

    if (!Number.isFinite(rawSpeed) || !current.allowedSpeeds.includes(rawSpeed)) {
        return res.status(400).json({
            message: `Speed must be one of: ${current.allowedSpeeds.join(", ")}`
        });
    }

    setSimulationSpeed(rawSpeed);
    return res.status(200).json({
        message: `Simulation speed set to ${rawSpeed}x`,
        status: getSimulationStatus()
    });
});

router.post("/reset", requireAdminToken, async (req: Request, res: Response) => {
    const rawMode = req.body?.mode;
    const mode: "spread" | "zero" = rawMode === "zero" ? "zero" : "spread";

    try {
        const updatedCount = await resetSimulation(mode);
        return res.status(200).json({
            message: `Reset fill levels for ${updatedCount} bins`,
            mode,
            updatedCount,
            status: getSimulationStatus()
        });
    } catch (error) {
        console.error("Simulation reset failed:", error);
        return res.status(500).json({
            message: "Failed to reset simulation"
        });
    }
});

export default router;
