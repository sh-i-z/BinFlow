import type { PoolClient } from "pg";
import { pool } from "../config/db";

// Retention window: keep the last 30 simulated days of readings
export const RETENTION_SIM_DAYS = 30;
// Each live simulation tick represents 0.1 simulated days (2.4 hours),
// so 10 ticks = 1 simulated day, 300 ticks = 30 simulated days.
export const SIM_DAYS_PER_TICK = 0.1;

export interface BinReadingInput {
    binId: number;
    fillLevel: number;
}

/**
 * Inserts one reading per bin inside the caller's transaction and prunes
 * rows older than the last 30 simulated days.
 */
export const saveReadingsForTick = async (
    client: PoolClient,
    readings: BinReadingInput[],
    tickNumber: number
): Promise<void> => {
    if (readings.length === 0) return;

    const simDay = Number((tickNumber * SIM_DAYS_PER_TICK).toFixed(4));

    const placeholders = readings
        .map((_, idx) => {
            const p = idx * 4;
            return `($${p + 1}, $${p + 2}, $${p + 3}, $${p + 4})`;
        })
        .join(", ");

    const values = readings.flatMap((r) => [
        r.binId,
        Math.min(100, Math.max(0, Math.round(r.fillLevel))),
        simDay,
        tickNumber
    ]);

    await client.query(
        `INSERT INTO bin_readings (bin_id, fill_level, sim_day, tick_number)
         VALUES ${placeholders}`,
        values
    );

    const cutoffSimDay = simDay - RETENTION_SIM_DAYS;
    if (cutoffSimDay > 0) {
        await client.query(
            `DELETE FROM bin_readings WHERE sim_day < $1`,
            [cutoffSimDay]
        );
    }
};

/**
 * Clears all simulated readings (called ONLY on explicit simulation Reset).
 */
export const clearReadings = async (client?: PoolClient): Promise<void> => {
    if (client) {
        await client.query("DELETE FROM bin_readings");
        return;
    }
    await pool.query("DELETE FROM bin_readings");
};

export const getReadingsForBin = async (binId: number, limit: number = 200) => {
    const result = await pool.query(
        `SELECT bin_id, fill_level, sim_day, tick_number, recorded_at
         FROM bin_readings
         WHERE bin_id = $1
         ORDER BY tick_number ASC
         LIMIT $2`,
        [binId, limit]
    );
    return result.rows.map((r) => ({
        bin_id: Number(r.bin_id),
        fill_level: Number(r.fill_level),
        sim_day: Number(r.sim_day),
        tick_number: Number(r.tick_number),
        recorded_at: r.recorded_at
    }));
};
