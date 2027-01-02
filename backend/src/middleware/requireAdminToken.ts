import { timingSafeEqual } from "node:crypto";
import type { Request, Response, NextFunction } from "express";

export const requireAdminToken = (req: Request, res: Response, next: NextFunction) => {
    const expected = process.env.ADMIN_ACTION_TOKEN;
    const supplied = req.header("X-Admin-Token") || "";

    if (!expected || !supplied) {
        return res.status(401).json({ message: "Admin key required for this action." });
    }

    const expectedBuffer = Buffer.from(expected);
    const suppliedBuffer = Buffer.from(supplied);
    if (expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
        return res.status(403).json({ message: "Invalid admin key." });
    }

    return next();
};
