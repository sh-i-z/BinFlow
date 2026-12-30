import type { PoolClient } from "pg";
import { pool } from "../config/db";
import { getAppConfig } from "./configService";
import {
    getMlHealth,
    getMlMetrics,
    predictBatchFastApi,
    triggerFastApiRetrain,
    type MlFeatureRow
} from "./mlServiceClient";
import {
    computeEffectiveTickRate,
    getIsWeekend,
    normalizeLocationType,
    type LocationType
} from "../simulator/fillModel";
import { TICKS_PER_SIM_DAY } from "./readingsService";

let lastAutoRetrainAt = 0;
const AUTO_RETRAIN_COOLDOWN_MS = 5 * 60 * 1000;
const MIN_MATCHED_FOR_AUTO_RETRAIN = 20;

export const storePredictionBatch = async (
    client: PoolClient,
    entries: {
        binId: number;
        modelName: string;
        predictedIncrease: number;
        fillBefore: number;
        overflowProbability: number;
        weekday: number;
        isWeekend: number;
        locationType: LocationType;
        simDay: number;
        tickNumber: number;
    }[]
): Promise<void> => {
    if (entries.length === 0) return;

    const placeholders = entries
        .map((_, idx) => {
            const p = idx * 11;
            return `($${p + 1}, $${p + 2}, $${p + 3}, $${p + 4}, $${p + 5}, $${p + 6}, $${p + 7}, $${p + 8}, $${p + 9}, $${p + 10}, $${p + 11}, 'pending')`;
        })
        .join(", ");

    const values = entries.flatMap((e) => [
        e.binId,
        e.modelName,
        e.predictedIncrease,
        Math.round(e.fillBefore),
        e.overflowProbability,
        e.weekday,
        e.isWeekend,
        e.locationType,
        Number(e.simDay.toFixed(4)),
        Number((e.simDay + 1.0).toFixed(4)), // due 24 simulated hours later
        e.tickNumber,
    ]);

    await client.query(
        `INSERT INTO ml_predictions (
            bin_id, model_name, predicted_increase, fill_before,
            overflow_probability, weekday, is_weekend, location_type,
            sim_day, due_sim_day, tick_number, status
        )
        VALUES ${placeholders}`,
        values
    );
};

/**
 * Logs a batch of 24h predictions for all bins from the current simulation state.
 * Uses FastAPI if online, otherwise falls back cleanly to average-rate heuristic.
 */
export const logPredictionsFromTick = async (
    bins: {
        id: number;
        fill_level: number;
        fill_rate_per_tick: number;
        location_type: string;
        waste_type?: string | null;
        max_waste_capacity_kg?: number | null;
    }[],
    simDay: number,
    tickNumber: number
): Promise<number> => {
    if (bins.length === 0) return 0;

    const weekday = Math.floor(simDay) % 7;
    const isWeekend = getIsWeekend(weekday);

    const rows: MlFeatureRow[] = bins.map((b) => {
        const loc = normalizeLocationType(b.location_type, b.id);
        const effTickRate = computeEffectiveTickRate(Number(b.fill_rate_per_tick ?? 0.3), {
            binId: b.id,
            locationType: loc,
            isWeekend,
            wasteType: b.waste_type,
            capacityKg: b.max_waste_capacity_kg
        });
        const dailyBase = Math.max(1, Number((effTickRate * TICKS_PER_SIM_DAY).toFixed(2)));
        return {
            weekday,
            is_weekend: isWeekend,
            location_type: loc,
            fill_before: Number(b.fill_level),
            lag_1_increase: dailyBase,
            lag_2_increase: dailyBase,
            rolling_mean_3_increase: dailyBase,
            rolling_mean_7_increase: dailyBase,
        };
    });

    const pred = await predictBatchFastApi(rows);

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const entries = bins.map((b, i) => ({
            binId: b.id,
            modelName: pred.model,
            predictedIncrease: pred.predictions[i] ?? 0,
            fillBefore: Number(b.fill_level),
            overflowProbability: pred.overflow_probabilities[i] ?? 0,
            weekday,
            isWeekend,
            locationType: rows[i]!.location_type,
            simDay,
            tickNumber,
        }));
        await storePredictionBatch(client, entries);
        await client.query("COMMIT");
        return entries.length;
    } catch (err) {
        await client.query("ROLLBACK");
        console.error("Failed to store ML predictions batch:", err);
        return 0;
    } finally {
        client.release();
    }
};

/**
 * Marks any pending prediction for a collected bin as `skipped_collected`
 * so collections in between never corrupt the MAE calculation.
 */
export const markPendingPredictionsCollected = async (binId: number): Promise<number> => {
    const res = await pool.query(
        `UPDATE ml_predictions
         SET status = 'skipped_collected'
         WHERE bin_id = $1 AND status = 'pending'`,
        [binId]
    );
    return res.rowCount ?? 0;
};

/**
 * Resolves pending predictions whose 24-simulated-hour window has arrived (`due_sim_day <= simDay`).
 * Bins collected in between are already `skipped_collected` and excluded.
 */
export const resolveDuePredictions = async (
    client: PoolClient,
    currentSimDay: number,
    currentFillByBin: Map<number, number>
): Promise<{ matched: number; skipped: number; saturated: number }> => {
    const dueRes = await client.query<{
        id: string;
        bin_id: string;
        fill_before: number;
    }>(
        `SELECT id, bin_id, fill_before
         FROM ml_predictions
         WHERE status = 'pending' AND due_sim_day <= $1
         ORDER BY id ASC`,
        [Number(currentSimDay.toFixed(4))]
    );

    let matched = 0;
    let skipped = 0;
    let saturated = 0;

    for (const row of dueRes.rows) {
        const binId = Number(row.bin_id);
        const fillBefore = Number(row.fill_before);
        const currFill = currentFillByBin.get(binId);
        if (currFill === undefined) continue;

        // Safety check 1: if fill dropped below fill_before, bin was collected in between
        if (currFill < fillBefore) {
            await client.query(
                `UPDATE ml_predictions SET status = 'skipped_collected' WHERE id = $1`,
                [row.id]
            );
            skipped += 1;
            continue;
        }

        // Safety check 2: if bin was already 100% or hit the 100% cap, true increase is censored
        if (fillBefore >= 100 || currFill >= 100) {
            await client.query(
                `UPDATE ml_predictions SET status = 'skipped_saturated' WHERE id = $1`,
                [row.id]
            );
            saturated += 1;
            continue;
        }

        const actualIncrease = Number((currFill - fillBefore).toFixed(2));
        await client.query(
            `UPDATE ml_predictions
             SET actual_increase = $1, status = 'matched'
             WHERE id = $2`,
            [actualIncrease, row.id]
        );
        matched += 1;
    }

    return { matched, skipped, saturated };
};

/**
 * Clears pending predictions on explicit simulation Reset.
 */
export const clearPendingPredictions = async (client?: PoolClient): Promise<number> => {
    const runner = client ?? pool;
    const res = await runner.query(`DELETE FROM ml_predictions WHERE status = 'pending'`);
    return res.rowCount ?? 0;
};

export const getMonitoringSummary = async () => {
    const [config, health, metrics, statsRes] = await Promise.all([
        getAppConfig(),
        getMlHealth(),
        getMlMetrics(),
        pool.query<{
            total_predictions: number;
            pending_predictions: number;
            skipped_collected: number;
            skipped_saturated: number;
            matched_predictions: number;
            rolling_mae: number | null;
        }>(`
            WITH recent AS (
                SELECT predicted_increase, actual_increase
                FROM ml_predictions
                WHERE status = 'matched'
                  AND actual_increase IS NOT NULL
                  AND fill_before < 100
                  AND (fill_before + actual_increase) < 100
                ORDER BY id DESC
                LIMIT 200
            )
            SELECT
                (SELECT COUNT(*)::int FROM ml_predictions) AS total_predictions,
                (SELECT COUNT(*)::int FROM ml_predictions WHERE status = 'pending') AS pending_predictions,
                (SELECT COUNT(*)::int FROM ml_predictions WHERE status = 'skipped_collected') AS skipped_collected,
                (SELECT COUNT(*)::int FROM ml_predictions WHERE status = 'skipped_saturated') AS skipped_saturated,
                (SELECT COUNT(*)::int FROM recent) AS matched_predictions,
                (SELECT ROUND(AVG(ABS(predicted_increase - actual_increase))::numeric, 3)::float8 FROM recent) AS rolling_mae
        `),
    ]);

    const row = statsRes.rows[0];
    const rollingMae = row?.rolling_mae ?? null;
    const threshold = config.routing.retrainMaeThreshold;
    const driftDetected =
        rollingMae !== null &&
        (row?.matched_predictions ?? 0) >= MIN_MATCHED_FOR_AUTO_RETRAIN &&
        rollingMae > threshold;

    return {
        health,
        metrics,
        monitoring: {
            total_predictions: row?.total_predictions ?? 0,
            pending_predictions: row?.pending_predictions ?? 0,
            skipped_collected: row?.skipped_collected ?? 0,
            skipped_saturated: row?.skipped_saturated ?? 0,
            matched_predictions: row?.matched_predictions ?? 0,
            rolling_mae: rollingMae,
            retrain_mae_threshold: threshold,
            drift_detected: driftDetected,
        },
        checked_at: new Date().toISOString(),
    };
};

export const maybeRetrainOnDrift = async (respectCooldown: boolean = false) => {
    const summary = await getMonitoringSummary();
    if (!summary.monitoring.drift_detected) {
        return { retrained: false, reason: "Rolling MAE within threshold (or insufficient matched actuals)", summary };
    }
    if (respectCooldown && Date.now() - lastAutoRetrainAt < AUTO_RETRAIN_COOLDOWN_MS) {
        return { retrained: false, reason: "Auto-retrain cooldown active", summary };
    }
    if (!summary.health.available) {
        return { retrained: false, reason: "FastAPI service offline", summary };
    }
    lastAutoRetrainAt = Date.now();
    const result = await triggerFastApiRetrain();
    return { retrained: true, result, summary };
};
