import { Router, Request, Response } from "express";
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

export default router;
