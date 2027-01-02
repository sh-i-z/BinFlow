import { Router, Request, Response } from "express";
import { requireAdminToken } from "../middleware/requireAdminToken";
import { binSchema, updateBinSchema } from "../schemas/bin.schema";
import { pool } from "../config/db";
import { getAppConfig } from "../services/configService";
import { markPendingPredictionsCollected } from "../services/monitoringService";
import { predictBatchFastApi, type MlFeatureRow } from "../services/mlServiceClient";
import {
    computeEffectiveTickRate,
    getIsWeekend,
    normalizeLocationType
} from "../simulator/fillModel";
import { pickBinFillRate } from "../simulator/fillSimulator";
import { resetBinFillCarry } from "../simulator/simulationEngine";
import { TICKS_PER_SIM_DAY } from "../services/readingsService";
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
    waste_type?: string;
    status?: string;
    last_collected_at?: Date | string | null;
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
    waste_type: String(row.waste_type ?? "general"),
    status: (row.status === "inactive" ? "inactive" : "active") as "active" | "inactive",
    last_collected_at: row.last_collected_at ? new Date(row.last_collected_at).toISOString() : null,
    created_at: row.created_at
});

type BinNormalized = ReturnType<typeof normalizeBin>;

type BinWithPriority = BinNormalized & {
    priority: BinPriority;
};

const csvCell = (val: unknown): string => {
    const s = String(val ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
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
            fill_rate_per_tick,
            location_type,
            waste_type,
            status
        } = result.data;

        const capacity = max_waste_capacity_kg ?? config.defaults.binCapacityKg;
        const rate = fill_rate_per_tick ?? pickBinFillRate(
            config.simulation.minRate,
            config.simulation.maxRate
        );

        const query = `
            INSERT INTO bins (
                name, latitude, longitude, fill_level,
                max_waste_capacity_kg, fill_rate_per_tick,
                location_type, waste_type, status
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            RETURNING *
        `;

        const values = [
            name,
            latitude,
            longitude,
            fill_level,
            capacity,
            rate,
            location_type ?? "residential",
            waste_type ?? "general",
            status ?? "active"
        ];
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

// 2. Get all bins (includes backend priority computed using app_config thresholds)
router.get("/", async (_req: Request, res: Response) => {
    try {
        const [result, config] = await Promise.all([
            pool.query<RawBinRow>("SELECT * FROM bins ORDER BY id ASC"),
            getAppConfig()
        ]);
        const bins = result.rows.map((row) => {
            const b = normalizeBin(row);
            return {
                ...b,
                priority: getBinPriority(b.fill_level, config.priorityThresholds)
            };
        });
        return res.status(200).json(bins);
    } catch (error) {
        console.error("Error fetching bins:", error);
        return res.status(500).json({
            message: "Internal server error"
        });
    }
});

// 3. Export all bins as CSV (keep before /:id)
router.get("/export.csv", async (_req: Request, res: Response) => {
    try {
        const [result, config] = await Promise.all([
            pool.query<RawBinRow>("SELECT * FROM bins ORDER BY id ASC"),
            getAppConfig()
        ]);
        const headers = [
            "id",
            "name",
            "latitude",
            "longitude",
            "waste_type",
            "location_type",
            "max_waste_capacity_kg",
            "fill_level",
            "priority",
            "status",
            "last_collected_at"
        ];
        const rows = result.rows.map((raw) => {
            const b = normalizeBin(raw);
            const pr = getBinPriority(b.fill_level, config.priorityThresholds);
            return [
                b.id,
                b.name,
                b.latitude,
                b.longitude,
                b.waste_type,
                b.location_type,
                b.max_waste_capacity_kg,
                b.fill_level,
                pr,
                b.status,
                b.last_collected_at ?? ""
            ];
        });
        const csv = [headers.join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\n") + "\n";
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="binflow_bins.csv"`);
        return res.status(200).send(csv);
    } catch (error) {
        console.error("Error exporting bins CSV:", error);
        return res.status(500).json({ message: "Failed to export bins CSV" });
    }
});

// 4. Bulk import validated bins from parsed CSV rows (keep before /:id)
router.post("/import", requireAdminToken, async (req: Request, res: Response) => {
    const rawRows = req.body?.rows;
    if (!Array.isArray(rawRows) || rawRows.length === 0) {
        return res.status(400).json({ message: "Provide a non-empty rows array." });
    }
    if (rawRows.length > 500) {
        return res.status(400).json({ message: "Maximum 500 rows per import." });
    }

    try {
        const config = await getAppConfig();
        let inserted = 0;
        const errors: { row: number; message: string }[] = [];

        for (let i = 0; i < rawRows.length; i++) {
            const r = rawRows[i] as Record<string, unknown>;
            const candidate = {
                name: typeof r.name === "string" ? r.name : "",
                latitude: Number(r.latitude),
                longitude: Number(r.longitude),
                fill_level: Number(r.fill_level ?? 0),
                max_waste_capacity_kg:
                    r.max_waste_capacity_kg !== undefined && r.max_waste_capacity_kg !== ""
                        ? Number(r.max_waste_capacity_kg)
                        : undefined,
                fill_rate_per_tick:
                    r.fill_rate_per_tick !== undefined && r.fill_rate_per_tick !== ""
                        ? Number(r.fill_rate_per_tick)
                        : undefined,
                waste_type: typeof r.waste_type === "string" && r.waste_type ? r.waste_type.toLowerCase() : undefined,
                location_type: typeof r.location_type === "string" && r.location_type ? r.location_type.toLowerCase() : undefined,
                status: typeof r.status === "string" && r.status ? r.status.toLowerCase() : undefined
            };
            const parsed = binSchema.safeParse(candidate);
            if (!parsed.success) {
                const msg = parsed.error.issues.map((iss) => `${iss.path.join(".")}: ${iss.message}`).join("; ");
                errors.push({ row: i + 1, message: msg });
                continue;
            }
            const d = parsed.data;
            const cap = d.max_waste_capacity_kg ?? config.defaults.binCapacityKg;
            const rate = d.fill_rate_per_tick ?? pickBinFillRate(config.simulation.minRate, config.simulation.maxRate);
            await pool.query(
                `INSERT INTO bins (
                    name, latitude, longitude, fill_level,
                    max_waste_capacity_kg, fill_rate_per_tick,
                    location_type, waste_type, status
                )
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
                [
                    d.name,
                    d.latitude,
                    d.longitude,
                    d.fill_level,
                    cap,
                    rate,
                    d.location_type ?? "residential",
                    d.waste_type ?? "general",
                    d.status ?? "active"
                ]
            );
            inserted++;
        }

        return res.status(200).json({
            inserted,
            failed: errors.length,
            errors
        });
    } catch (error) {
        console.error("Bulk bin import failed:", error);
        return res.status(500).json({ message: "Failed to import bins" });
    }
});

// 5. Real ML predictions for all active bins (never fakes fallback as real ML!)
router.get("/predictions", async (_req: Request, res: Response) => {
    try {
        const result = await pool.query<RawBinRow>("SELECT * FROM bins ORDER BY id ASC");
        const bins = result.rows.map(normalizeBin);
        const nowDay = new Date().getDay();
        const weekday = (nowDay + 6) % 7;
        const isWeekend = getIsWeekend(weekday);

        const featureRows: MlFeatureRow[] = bins.map((b) => {
            const loc = normalizeLocationType(b.location_type, b.id);
            const effRate = computeEffectiveTickRate(b.fill_rate_per_tick, {
                binId: b.id,
                locationType: loc,
                isWeekend,
                wasteType: b.waste_type,
                capacityKg: b.max_waste_capacity_kg
            });
            const dailyBase = Math.max(1, Number((effRate * TICKS_PER_SIM_DAY).toFixed(2)));
            return {
                weekday,
                is_weekend: isWeekend,
                location_type: loc,
                fill_before: b.fill_level,
                lag_1_increase: dailyBase,
                lag_2_increase: dailyBase,
                rolling_mean_3_increase: dailyBase,
                rolling_mean_7_increase: dailyBase
            };
        });

        const pred = await predictBatchFastApi(featureRows);
        if (pred.source !== "fastapi") {
            return res.status(200).json({
                source: "unavailable",
                model_name: null,
                message: "ML prediction service (FastAPI) is currently offline. Start ml/serve.py to view real ML predictions.",
                predictions: []
            });
        }

        const predictions = bins.map((b, i) => {
            const inc24 = Math.max(0, Number(pred.predictions[i] ?? 0));
            const pred24 = Math.min(100, Math.round(b.fill_level + inc24));
            const pred12 = Math.min(100, Math.round(b.fill_level + inc24 * 0.5));
            const pred6 = Math.min(100, Math.round(b.fill_level + inc24 * 0.25));
            const prob = Number((pred.overflow_probabilities[i] ?? 0).toFixed(3));
            const rateHr = inc24 / 24;
            const hoursTo80 =
                b.fill_level >= 80
                    ? 0
                    : rateHr > 0.01
                        ? Number(((80 - b.fill_level) / rateHr).toFixed(1))
                        : null;

            return {
                bin_id: b.id,
                name: b.name,
                waste_type: b.waste_type,
                status: b.status,
                current_fill: b.fill_level,
                predicted_6h: pred6,
                predicted_12h: pred12,
                predicted_24h: pred24,
                overflow_probability: prob,
                hours_to_critical_80: hoursTo80
            };
        });

        return res.status(200).json({
            source: "fastapi",
            model_name: pred.model ?? "active_ml_model",
            message: null,
            predictions
        });
    } catch (error) {
        console.error("Error fetching ML bin predictions:", error);
        return res.status(500).json({
            source: "unavailable",
            model_name: null,
            message: "Failed to load ML predictions",
            predictions: []
        });
    }
});

// 6. Get, filter and sort bins by priority (keep before /:id)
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

// 7. Get a bin by ID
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

// 8. Update validated bin fields (including soft status: active/inactive)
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
            "fill_rate_per_tick",
            "location_type",
            "waste_type",
            "status"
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

// 9. Delete a bin (retained for backwards compatibility; UI uses soft deactivation)
router.delete("/:id", requireAdminToken, async (req: Request, res: Response) => {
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

        resetBinFillCarry(id);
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

// 10. Collect waste from a bin (resets fill to 0 & stamps last_collected_at)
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
             SET fill_level = 0, last_collected_at = CURRENT_TIMESTAMP
             WHERE id = $1
             RETURNING *`,
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Bin not found"
            });
        }

        resetBinFillCarry(id);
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
