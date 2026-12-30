import { pool } from "../config/db";
import { getAppConfig } from "../services/configService";
import {
    clearReadings,
    saveReadingsForTick,
    SIM_DAYS_PER_TICK
} from "../services/readingsService";
import {
    clearPendingPredictions,
    logPredictionsFromTick,
    maybeRetrainOnDrift,
    resolveDuePredictions
} from "../services/monitoringService";
import {
    computeEffectiveTickRate,
    getIsWeekend,
    normalizeLocationType
} from "./fillModel";
import {
    advanceBinFill,
    DEFAULT_FILL_JITTER,
    DEFAULT_MAX_FILL_RATE,
    DEFAULT_MIN_FILL_RATE,
    DEFAULT_RESET_MAX_FILL,
    DEFAULT_RESET_MIN_FILL,
    pickBinFillRate,
    pickResetFillLevel
} from "./fillSimulator";

let simulationTimer: ReturnType<typeof setTimeout> | null = null;
let isTicking = false;
let isRunning = false;
let speed = 1;
let baseIntervalMs = 7000;
let allowedSpeeds: number[] = [1, 2, 4];
let jitter = DEFAULT_FILL_JITTER;
let minRate = DEFAULT_MIN_FILL_RATE;
let maxRate = DEFAULT_MAX_FILL_RATE;
let resetMinFill = DEFAULT_RESET_MIN_FILL;
let resetMaxFill = DEFAULT_RESET_MAX_FILL;
let tickCount = 0;
let lastTickAt: string | null = null;

// Tracks sub-integer fractional fill accumulation per bin so gradual rates
// (e.g. 0.15-0.48% per tick) advance smoothly on integer DB fill columns.
const fillCarryByBin = new Map<number, number>();
const lastObservedFillByBin = new Map<number, number>();

export const resetBinFillCarry = (binId?: number): void => {
    if (binId === undefined) {
        fillCarryByBin.clear();
        lastObservedFillByBin.clear();
        return;
    }
    fillCarryByBin.delete(binId);
    lastObservedFillByBin.delete(binId);
};

export const stepStoredBinFill = (
    binId: number,
    currentFill: number,
    effectiveRate: number,
    stepJitter: number
): number => {
    const prevObserved = lastObservedFillByBin.get(binId);
    const prevCarry =
        currentFill === 0 || (prevObserved !== undefined && currentFill < prevObserved)
            ? 0
            : (fillCarryByBin.get(binId) ?? 0);

    const { fillLevel: newFillLevel, remainder } = advanceBinFill(
        currentFill,
        prevCarry,
        effectiveRate,
        stepJitter
    );

    fillCarryByBin.set(binId, remainder);
    lastObservedFillByBin.set(binId, newFillLevel);
    return newFillLevel;
};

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
            waste_type: string | null;
            max_waste_capacity_kg: string | null;
        }>(
            `SELECT id, fill_level, fill_rate_per_tick, location_type, waste_type, max_waste_capacity_kg
             FROM bins
             ORDER BY id ASC`
        );

        let updatedCount = 0;
        const tickReadings: { binId: number; fillLevel: number }[] = [];
        const simDay = Math.floor((tickCount + 1) * SIM_DAYS_PER_TICK);
        const weekday = simDay % 7;
        const isWeekend = getIsWeekend(weekday);

        for (const bin of result.rows) {
            const binId = Number(bin.id);
            const currentFill = Number(bin.fill_level);
            const loc = normalizeLocationType(bin.location_type, binId);
            const baseRate = overrideRate !== undefined
                ? overrideRate
                : computeEffectiveTickRate(Number(bin.fill_rate_per_tick ?? 0.3), {
                    binId,
                    locationType: loc,
                    isWeekend,
                    wasteType: bin.waste_type,
                    capacityKg: Number(bin.max_waste_capacity_kg ?? 100)
                });

            const newFillLevel = stepStoredBinFill(
                binId,
                currentFill,
                baseRate,
                overrideRate !== undefined ? Math.min(jitter, overrideRate * 0.25) : jitter
            );

            if (newFillLevel !== currentFill) {
                await client.query(
                    "UPDATE bins SET fill_level = $1 WHERE id = $2",
                    [newFillLevel, bin.id]
                );
                updatedCount += 1;
            }

            tickReadings.push({
                binId,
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

        // Automatically log 24h predictions at tick 1 and every 15 ticks (0.25 sim day)
        if (nextTick === 1 || nextTick % 15 === 0) {
            const predBins = result.rows.map((bin, i) => ({
                id: Number(bin.id),
                fill_level: tickReadings[i]?.fillLevel ?? Number(bin.fill_level),
                fill_rate_per_tick: Number(bin.fill_rate_per_tick ?? 0.3),
                location_type: bin.location_type,
                waste_type: bin.waste_type,
                max_waste_capacity_kg: Number(bin.max_waste_capacity_kg ?? 100),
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
        `Automatic simulation started (base interval ${baseIntervalMs}ms, speed ${speed}x, rates ${minRate}-${maxRate}%/tick).`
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
 * Never deletes bins or trucks. Reassigns varied per-bin gradual fill rates.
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

        resetBinFillCarry();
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
