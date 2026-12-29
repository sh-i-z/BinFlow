import { pool } from "../config/db";
import { getAppConfig } from "../services/configService";
import { clearReadings, saveReadingsForTick, SIM_DAYS_PER_TICK } from "../services/readingsService";
import {
    clearPendingPredictions,
    logPredictionsFromTick,
    maybeRetrainOnDrift,
    resolveDuePredictions
} from "../services/monitoringService";
import { assignLocationType, getIsWeekend, getWeekendMultiplier, type LocationType } from "./fillModel";
import {
    pickBinFillRate,
    pickResetFillLevel,
    simulateBinFill
} from "./fillSimulator";

let simulationTimer: ReturnType<typeof setTimeout> | null = null;
let isTicking = false;
let isRunning = false;
let speed = 1;
let baseIntervalMs = 7000;
let allowedSpeeds: number[] = [1, 2, 4];
let jitter = 0.6;
let minRate = 0.8;
let maxRate = 4.2;
let resetMinFill = 10;
let resetMaxFill = 90;
let tickCount = 0;
let lastTickAt: string | null = null;

const getEffectiveIntervalMs = (): number =>
    Math.max(500, Math.round(baseIntervalMs / Math.max(0.25, speed)));

const scheduleNextTick = (): void => {
    if (simulationTimer !== null) {
        clearTimeout(simulationTimer);
        simulationTimer = null;
    }

    if (!isRunning) return;

    simulationTimer = setTimeout(() => {
        void (async () => {
            if (isRunning) {
                await runSimulationTick();
            }
            scheduleNextTick();
        })();
    }, getEffectiveIntervalMs());
};

export const loadSimulationConfig = async (): Promise<void> => {
    const cfg = await getAppConfig();
    baseIntervalMs = cfg.simulation.intervalMs;
    allowedSpeeds = cfg.simulation.speeds.length > 0 ? cfg.simulation.speeds : [1, 2, 4];
    if (!allowedSpeeds.includes(speed)) {
        speed = allowedSpeeds.includes(cfg.simulation.defaultSpeed)
            ? cfg.simulation.defaultSpeed
            : allowedSpeeds[0];
    }
    jitter = cfg.simulation.jitter;
    minRate = cfg.simulation.minRate;
    maxRate = cfg.simulation.maxRate;
    resetMinFill = cfg.simulation.resetMinFill;
    resetMaxFill = cfg.simulation.resetMaxFill;
};

export const runSimulationTick = async (
    overrideRate?: number
): Promise<number> => {
    if (isTicking) return 0;

    isTicking = true;
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const result = await client.query<{
            id: string;
            fill_level: number;
            fill_rate_per_tick: string;
            location_type: string;
        }>(
            "SELECT id, fill_level, fill_rate_per_tick, location_type FROM bins ORDER BY id ASC"
        );

        let updatedCount = 0;
        const tickReadings: { binId: number; fillLevel: number }[] = [];
        const simDay = Math.floor((tickCount + 1) * 0.1);
        const weekday = simDay % 7;
        const isWeekend = getIsWeekend(weekday);

        for (const bin of result.rows) {
            const loc = (["market", "office", "residential", "park"].includes(bin.location_type)
                ? bin.location_type
                : assignLocationType(Number(bin.id))) as LocationType;
            const wkndMult = getWeekendMultiplier(loc, isWeekend);
            const baseRate = overrideRate !== undefined
                ? overrideRate
                : Number(bin.fill_rate_per_tick ?? 2) * wkndMult;

            const newFillLevel = simulateBinFill(
                Number(bin.fill_level),
                baseRate,
                jitter
            );

            if (newFillLevel !== Number(bin.fill_level)) {
                await client.query(
                    "UPDATE bins SET fill_level = $1 WHERE id = $2",
                    [newFillLevel, bin.id]
                );
                updatedCount += 1;
            }

            tickReadings.push({
                binId: Number(bin.id),
                fillLevel: newFillLevel
            });
        }

        const nextTick = tickCount + 1;
        const currentSimDay = Number((nextTick * SIM_DAYS_PER_TICK).toFixed(4));
        const fillMap = new Map<number, number>(tickReadings.map((r) => [r.binId, r.fillLevel]));

        await saveReadingsForTick(client, tickReadings, nextTick);
        const resolved = await resolveDuePredictions(client, currentSimDay, fillMap);

        await client.query("COMMIT");

        tickCount = nextTick;
        lastTickAt = new Date().toISOString();

        // Automatically log 24h predictions once per simulated day (every 10 ticks, plus tick 1)
        if (nextTick === 1 || nextTick % 10 === 0) {
            const predBins = result.rows.map((bin, i) => ({
                id: Number(bin.id),
                fill_level: tickReadings[i]?.fillLevel ?? Number(bin.fill_level),
                fill_rate_per_tick: Number(bin.fill_rate_per_tick ?? 2),
                location_type: bin.location_type,
            }));
            void logPredictionsFromTick(predBins, currentSimDay, nextTick);
        }

        // Check drift & trigger safe auto-retrain when new actuals are matched
        if (resolved.matched > 0) {
            void maybeRetrainOnDrift(true).catch((e) =>
                console.error("Auto-retrain check failed:", e)
            );
        }

        console.log(
            `Simulation tick #${tickCount} completed (${speed}x). Updated ${updatedCount}/${result.rows.length} bins.`
        );
        return updatedCount;
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Simulation tick failed:", error);
        return 0;
    } finally {
        client.release();
        isTicking = false;
    }
};

export const startSimulation = async (): Promise<void> => {
    await loadSimulationConfig();
    if (isRunning) return;

    isRunning = true;
    console.log(
        `Automatic simulation started (base interval ${baseIntervalMs}ms, speed ${speed}x).`
    );
    scheduleNextTick();
};

export const pauseSimulation = (): void => {
    isRunning = false;
    if (simulationTimer !== null) {
        clearTimeout(simulationTimer);
        simulationTimer = null;
    }
    console.log("Automatic simulation paused.");
};

export const resumeSimulation = (): void => {
    if (isRunning) return;
    isRunning = true;
    console.log(`Automatic simulation resumed (${speed}x).`);
    scheduleNextTick();
};

export const setSimulationSpeed = (newSpeed: number): number => {
    if (!allowedSpeeds.includes(newSpeed)) {
        throw new Error(`Speed must be one of: ${allowedSpeeds.join(", ")}`);
    }
    speed = newSpeed;
    if (isRunning) {
        scheduleNextTick();
    }
    console.log(`Simulation speed changed to ${speed}x.`);
    return speed;
};

/**
 * Resets bin fill levels ONLY when explicitly requested via POST /simulation/reset.
 * Never deletes bins or trucks. Reassigns varied per-bin fill rates.
 */
export const resetSimulation = async (
    mode: "spread" | "zero" = "spread"
): Promise<number> => {
    await loadSimulationConfig();

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const result = await client.query<{ id: string }>(
            "SELECT id FROM bins ORDER BY id ASC"
        );

        for (const bin of result.rows) {
            const fillLevel = mode === "zero"
                ? 0
                : pickResetFillLevel(resetMinFill, resetMaxFill);
            const rate = pickBinFillRate(minRate, maxRate);

            await client.query(
                "UPDATE bins SET fill_level = $1, fill_rate_per_tick = $2 WHERE id = $3",
                [fillLevel, rate, bin.id]
            );
        }

        await clearReadings(client);
        await clearPendingPredictions(client);

        await client.query("COMMIT");

        tickCount = 0;
        lastTickAt = new Date().toISOString();
        console.log(`Simulation reset (${mode}) completed for ${result.rows.length} bins.`);
        return result.rows.length;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

export const getSimulationStatus = () => ({
    running: isRunning,
    speed,
    allowedSpeeds,
    intervalMs: baseIntervalMs,
    effectiveIntervalMs: getEffectiveIntervalMs(),
    tickCount,
    lastTickAt,
    minRate,
    maxRate,
    jitter
});

export const stopSimulation = (): void => {
    pauseSimulation();
};
