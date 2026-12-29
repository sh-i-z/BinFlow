import { Router, Request, Response } from "express";
import { pool } from "../config/db";
import { getAppConfig } from "../services/configService";

const router = Router();

router.get("/", async (_req: Request, res: Response) => {
    try {
        const config = await getAppConfig();
        return res.status(200).json(config);
    } catch (error) {
        console.error("Error loading app config:", error);
        return res.status(500).json({
            message: "Failed to load configuration"
        });
    }
});

router.patch("/", async (req: Request, res: Response) => {
    try {
        const current = await getAppConfig();
        const body = req.body ?? {};
        const updates: [string, unknown][] = [];

        if (body.h3Resolution !== undefined) {
            const h3 = Number(body.h3Resolution);
            if (!Number.isInteger(h3) || h3 < 0 || h3 > 15) {
                return res.status(400).json({ message: "h3Resolution must be an integer 0..15" });
            }
            updates.push(["h3_resolution", h3]);
        }

        if (body.routing && typeof body.routing === "object") {
            const merged = { ...current.routing, ...body.routing };
            if (
                merged.minCollectFill < 1 || merged.minCollectFill > 100 ||
                merged.fuelCostPerLitre < 0 || merged.truckCostPerDay < 0 ||
                merged.overflowProbThreshold < 0 || merged.overflowProbThreshold > 1
            ) {
                return res.status(400).json({ message: "Invalid routing configuration values" });
            }
            updates.push(["routing", merged]);
        }

        if (body.priorityThresholds && typeof body.priorityThresholds === "object") {
            const merged = { ...current.priorityThresholds, ...body.priorityThresholds };
            if (!(merged.lowMax < merged.mediumMax && merged.mediumMax < merged.highMax && merged.highMax <= 100)) {
                return res.status(400).json({ message: "Thresholds must satisfy lowMax < mediumMax < highMax <= 100" });
            }
            updates.push(["priority_thresholds", merged]);
        }

        for (const [key, value] of updates) {
            await pool.query(
                `INSERT INTO app_config (key, value, updated_at)
                 VALUES ($1, $2::jsonb, CURRENT_TIMESTAMP)
                 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP`,
                [key, JSON.stringify(value)]
            );
        }

        const updated = await getAppConfig();
        return res.status(200).json({ message: "Configuration updated", config: updated });
    } catch (error) {
        console.error("Error updating app config:", error);
        return res.status(500).json({ message: "Failed to update configuration" });
    }
});

export default router;
