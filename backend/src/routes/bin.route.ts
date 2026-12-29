import { Router, Request, Response } from "express";
import { binSchema, updateBinSchema } from "../schemas/bin.schema";
import { pool } from "../config/db";
import { getAppConfig } from "../services/configService";
import { markPendingPredictionsCollected } from "../services/monitoringService";
import { pickBinFillRate } from "../simulator/fillSimulator";
import {
    getBinPriority,
    type BinPriority
} from "../utils/binPriority";

const router = Router();

// Database bin row type
type RawBinRow = {
    id: number | string;
    name: string;
    latitude: number | string;
    longitude: number | string;
    fill_level: number | string;
    max_waste_capacity_kg?: number | string;
    estimated_waste_kg?: number | string;
    fill_rate_per_tick?: number | string;
    location_type?: string;
    created_at: Date | string;
};

const normalizeBin = (row: RawBinRow) => ({
    id: Number(row.id),
    name: row.name,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    fill_level: Number(row.fill_level),
    max_waste_capacity_kg: Number(row.max_waste_capacity_kg ?? 100),
    estimated_waste_kg: Number(row.estimated_waste_kg ?? 0),
    fill_rate_per_tick: Number(row.fill_rate_per_tick ?? 2),
    location_type: String(row.location_type ?? "residential"),
    created_at: row.created_at
});

type BinNormalized = ReturnType<typeof normalizeBin>;

type BinWithPriority = BinNormalized & {
    priority: BinPriority;
};

// 1. Register a new bin
router.post("/", async (req: Request, res: Response) => {
    const result = binSchema.safeParse(req.body);

    if (!result.success) {
        return res.status(400).json({
            message: "Invalid bin data",
            errors: result.error.flatten()
        });
    }

    try {
        const config = await getAppConfig();
        const {
            name,
            latitude,
            longitude,
            fill_level,
            max_waste_capacity_kg,
            fill_rate_per_tick
        } = result.data;

        const capacity = max_waste_capacity_kg ?? config.defaults.binCapacityKg;
        const rate = fill_rate_per_tick ?? pickBinFillRate(
            config.simulation.minRate,
            config.simulation.maxRate
        );

        const query = `
            INSERT INTO bins (name, latitude, longitude, fill_level, max_waste_capacity_kg, fill_rate_per_tick)
            VALUES ($1, $2, $3, $4, $5, $6)
            RETURNING *
        `;

        const values = [name, latitude, longitude, fill_level, capacity, rate];
        const dbResult = await pool.query<RawBinRow>(query, values);

        return res.status(201).json({
            message: "Bin registered successfully",
            bin: normalizeBin(dbResult.rows[0])
        });
    } catch (error) {
        console.error("Error registering bin:", error);
        return res.status(500).json({
            message: "Internal server error"
        });
    }
});

// 2. Get all bins
router.get("/", async (_req: Request, res: Response) => {
    try {
        const result = await pool.query<RawBinRow>(
            "SELECT * FROM bins ORDER BY id ASC"
        );
        return res.status(200).json(result.rows.map(normalizeBin));
    } catch (error) {
        console.error("Error fetching bins:", error);
        return res.status(500).json({
            message: "Internal server error"
        });
    }
});

// 3. Get, filter and sort bins by priority (keep before /:id)
router.get("/priority", async (req: Request, res: Response) => {
    try {
        const { level, minFill } = req.query;

        const validPriorities: BinPriority[] = [
            "low",
            "medium",
            "high",
            "critical"
        ];

        if (
            level !== undefined &&
            (
                typeof level !== "string" ||
                !validPriorities.includes(level as BinPriority)
            )
        ) {
            return res.status(400).json({
                message: "Invalid priority level"
            });
        }

        let minimumFill: number | undefined;

        if (minFill !== undefined) {
            minimumFill = Number(minFill);

            if (
                typeof minFill !== "string" ||
                minFill.trim() === "" ||
                !Number.isFinite(minimumFill) ||
                minimumFill < 0 ||
                minimumFill > 100
            ) {
                return res.status(400).json({
                    message: "minFill must be between 0 and 100"
                });
            }
        }

        const [result, config] = await Promise.all([
            pool.query<RawBinRow>("SELECT * FROM bins"),
            getAppConfig()
        ]);

        let bins: BinWithPriority[] = result.rows.map((row) => {
            const bin = normalizeBin(row);
            return {
                ...bin,
                priority: getBinPriority(bin.fill_level, config.priorityThresholds)
            };
        });

        if (level) {
            bins = bins.filter((bin) => bin.priority === level);
        }

        if (minimumFill !== undefined) {
            bins = bins.filter((bin) => bin.fill_level >= minimumFill!);
        }

        const priorityOrder: Record<BinPriority, number> = {
            critical: 1,
            high: 2,
            medium: 3,
            low: 4
        };

        bins.sort(
            (a, b) =>
                priorityOrder[a.priority] - priorityOrder[b.priority] ||
                b.fill_level - a.fill_level
        );

        return res.status(200).json(bins);
    } catch (error) {
        console.error("Error fetching bin priorities:", error);
        return res.status(500).json({
            message: "Internal server error"
        });
    }
});

// 4. Get a bin by ID
router.get("/:id", async (req: Request, res: Response) => {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({
            message: "Invalid bin ID"
        });
    }

    try {
        const result = await pool.query<RawBinRow>(
            "SELECT * FROM bins WHERE id = $1",
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Bin not found"
            });
        }

        return res.status(200).json(normalizeBin(result.rows[0]));
    } catch (error) {
        console.error("Error fetching bin:", error);
        return res.status(500).json({
            message: "Internal server error"
        });
    }
});

// 5. Update any validated bin fields
router.patch("/:id", async (req: Request, res: Response) => {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({
            message: "Invalid bin ID"
        });
    }

    const result = updateBinSchema.safeParse(req.body);

    if (!result.success) {
        return res.status(400).json({
            message: "Invalid bin update data",
            errors: result.error.flatten()
        });
    }

    try {
        const allowedFields = [
            "name",
            "latitude",
            "longitude",
            "fill_level",
            "max_waste_capacity_kg",
            "fill_rate_per_tick"
        ];

        const entries = Object.entries(result.data).filter(
            ([key, val]) => allowedFields.includes(key) && val !== undefined
        );

        const setClause = entries.map(
            ([key], index) => `${key} = $${index + 1}`
        );
        const values = entries.map(([, value]) => value);

        const dbResult = await pool.query<RawBinRow>(
            `UPDATE bins SET ${setClause.join(", ")} WHERE id = $${values.length + 1} RETURNING *`,
            [...values, id]
        );

        if (dbResult.rows.length === 0) {
            return res.status(404).json({
                message: "Bin not found"
            });
        }

        return res.status(200).json({
            message: "Bin updated successfully",
            bin: normalizeBin(dbResult.rows[0])
        });
    } catch (error) {
        console.error("Error updating bin:", error);
        return res.status(500).json({
            message: "Internal server error"
        });
    }
});

// 6. Delete a bin
router.delete("/:id", async (req: Request, res: Response) => {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({
            message: "Invalid bin ID"
        });
    }

    try {
        const result = await pool.query<RawBinRow>(
            "DELETE FROM bins WHERE id = $1 RETURNING *",
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Bin not found"
            });
        }

        // Exclude this bin from any pending 24h prediction MAE calculation
        await markPendingPredictionsCollected(id);

        return res.status(200).json({
            message: "Bin deleted successfully",
            bin: normalizeBin(result.rows[0])
        });
    } catch (error) {
        console.error("Error deleting bin:", error);
        return res.status(500).json({
            message: "Internal server error"
        });
    }
});

// Collect waste from a bin
router.post("/:id/collect", async (req: Request, res: Response) => {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({
            message: "Invalid bin ID"
        });
    }

    try {
        const result = await pool.query<RawBinRow>(
            `UPDATE bins
             SET fill_level = 0
             WHERE id = $1
             RETURNING *`,
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Bin not found"
            });
        }

        // Exclude this bin from any pending 24h prediction MAE calculation
        await markPendingPredictionsCollected(id);

        return res.status(200).json({
            message: "Waste collected successfully",
            bin: normalizeBin(result.rows[0])
        });
    } catch (error) {
        console.error("Error collecting waste:", error);
        return res.status(500).json({
            message: "Internal server error"
        });
    }
});

export default router;
