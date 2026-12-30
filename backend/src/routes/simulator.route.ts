import { Router, Request, Response } from "express";
import { pool } from "../config/db";
import { getAppConfig } from "../services/configService";
import { generateCityBins } from "../simulator/cityGenerator";
import { computeEffectiveTickRate, getIsWeekend } from "../simulator/fillModel";
import { stepStoredBinFill } from "../simulator/simulationEngine";

const router = Router();

router.post("/generate", async (req: Request, res: Response) => {
    const count = req.body.count ?? 100;

    if (
        !Number.isInteger(count) ||
        count <= 0 ||
        count > 1000
    ) {
        return res.status(400).json({
            message: "Count must be an integer between 1 and 1000"
        });
    }

    const config = await getAppConfig();
    const bins = generateCityBins(
        count,
        config.simulation.minRate,
        config.simulation.maxRate
    );

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const query = `
            INSERT INTO bins (name, latitude, longitude, fill_level, max_waste_capacity_kg, fill_rate_per_tick)
            VALUES ${bins.map((_, i) => {
                const p = i * 6;
                return `($${p + 1}, $${p + 2}, $${p + 3}, $${p + 4}, $${p + 5}, $${p + 6})`;
            }).join(", ")}
            RETURNING *
        `;

        const values = bins.flatMap((bin) => [
            bin.name,
            bin.latitude,
            bin.longitude,
            bin.fill_level,
            config.defaults.binCapacityKg,
            bin.fill_rate_per_tick
        ]);

        const result = await client.query(query, values);

        await client.query("COMMIT");

        return res.status(201).json({
            message: "City bins generated successfully",
            count: result.rows.length,
            bins: result.rows
        });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Error generating city bins:", error);
        return res.status(500).json({
            message: "Failed to generate city bins"
        });
    } finally {
        client.release();
    }
});

// Simulate one waste-generation tick for all bins using each bin's own rate (or optional override)
router.post("/simulate", async (req: Request, res: Response) => {
    const rawOverride = req.body?.wasteRate;
    let overrideRate: number | undefined;

    if (rawOverride !== undefined) {
        if (
            typeof rawOverride !== "number" ||
            !Number.isFinite(rawOverride) ||
            rawOverride < 0 ||
            rawOverride > 100
        ) {
            return res.status(400).json({
                message: "wasteRate must be a number between 0 and 100"
            });
        }
        overrideRate = rawOverride;
    }

    const client = await pool.connect();

    try {
        const config = await getAppConfig();
        await client.query("BEGIN");

        const result = await client.query(
            "SELECT * FROM bins ORDER BY id ASC"
        );

        const updatedBins = [];

        const nowDay = new Date().getDay();
        const isWeekend = getIsWeekend((nowDay + 6) % 7);

        for (const bin of result.rows) {
            const binId = Number(bin.id);
            const baseRate = overrideRate !== undefined
                ? overrideRate
                : computeEffectiveTickRate(Number(bin.fill_rate_per_tick ?? 0.3), {
                    binId,
                    locationType: bin.location_type,
                    isWeekend,
                    wasteType: bin.waste_type,
                    capacityKg: Number(bin.max_waste_capacity_kg ?? 100)
                });

            const newFillLevel = stepStoredBinFill(
                binId,
                Number(bin.fill_level),
                baseRate,
                overrideRate !== undefined ? Math.min(config.simulation.jitter, overrideRate * 0.25) : config.simulation.jitter
            );

            const updated = await client.query(
                `UPDATE bins
                 SET fill_level = $1
                 WHERE id = $2
                 RETURNING *`,
                [newFillLevel, bin.id]
            );

            updatedBins.push(updated.rows[0]);
        }

        await client.query("COMMIT");

        return res.status(200).json({
            message: "Simulation completed successfully",
            updatedCount: updatedBins.length,
            bins: updatedBins
        });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Simulation error:", error);
        return res.status(500).json({
            message: "Simulation failed"
        });
    } finally {
        client.release();
    }
});

export default router;
