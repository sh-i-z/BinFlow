import { pool } from "../config/db";

export interface PriorityThresholds {
    lowMax: number;
    mediumMax: number;
    highMax: number;
}

export interface SimulationConfig {
    intervalMs: number;
    refreshMs: number;
    defaultSpeed: number;
    speeds: number[];
    minRate: number;
    maxRate: number;
    jitter: number;
    truckSpeedMps: number;
    dwellMs: number;
    resetMinFill: number;
    resetMaxFill: number;
}

export interface RoutingConfig {
    minCollectFill: number;
    criticalFill: number;
    overflowFill: number;
    averageSpeedKmh: number;
    serviceMinutesPerStop: number;
    fuelLitresPerKm: number;
    fuelCostPerLitre: number;
    truckCostPerDay: number;
    shiftStartHour: number;
}

export interface DefaultsConfig {
    binCapacityKg: number;
    truckCapacityKg: number;
    shiftDurationMinutes: number;
}

export interface AppConfig {
    h3Resolution: number;
    priorityThresholds: PriorityThresholds;
    simulation: SimulationConfig;
    routing: RoutingConfig;
    defaults: DefaultsConfig;
}

const DEFAULT_CONFIG: AppConfig = {
    h3Resolution: 8,
    priorityThresholds: {
        lowMax: 30,
        mediumMax: 60,
        highMax: 80
    },
    simulation: {
        intervalMs: 7000,
        refreshMs: 7000,
        defaultSpeed: 1,
        speeds: [1, 2, 4],
        minRate: 0.8,
        maxRate: 4.2,
        jitter: 0.6,
        truckSpeedMps: 200,
        dwellMs: 900,
        resetMinFill: 10,
        resetMaxFill: 90
    },
    routing: {
        minCollectFill: 60,
        criticalFill: 80,
        overflowFill: 95,
        averageSpeedKmh: 25,
        serviceMinutesPerStop: 4,
        fuelLitresPerKm: 0.35,
        fuelCostPerLitre: 95,
        truckCostPerDay: 2500,
        shiftStartHour: 8
    },
    defaults: {
        binCapacityKg: 100,
        truckCapacityKg: 1000,
        shiftDurationMinutes: 480
    }
};

/**
 * Ensures additive schema additions exist without modifying or deleting any rows.
 * Also initializes per-bin fill rates ONLY for bins that still have the exact
 * legacy constant default (2.00) so each bin rises at its own rate.
 */
export const ensureAdditiveSchema = async (): Promise<void> => {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        await client.query(`
            ALTER TABLE bins
            ADD COLUMN IF NOT EXISTS fill_rate_per_tick NUMERIC(5, 2) NOT NULL DEFAULT 2.00
            CHECK (fill_rate_per_tick >= 0 AND fill_rate_per_tick <= 25)
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS bin_readings (
                id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                bin_id BIGINT NOT NULL REFERENCES bins(id) ON DELETE CASCADE,
                fill_level INTEGER NOT NULL CHECK (fill_level >= 0 AND fill_level <= 100),
                sim_day NUMERIC(10, 4) NOT NULL DEFAULT 0,
                tick_number INTEGER NOT NULL DEFAULT 0,
                recorded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);

        await client.query(`
            CREATE INDEX IF NOT EXISTS idx_bin_readings_bin_tick
            ON bin_readings (bin_id, tick_number)
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS road_distance_cache (
                from_key VARCHAR(40) NOT NULL,
                to_key VARCHAR(40) NOT NULL,
                distance_km DOUBLE PRECISION NOT NULL CHECK (distance_km >= 0),
                source VARCHAR(16) NOT NULL DEFAULT 'osrm' CHECK (source IN ('osrm', 'haversine')),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (from_key, to_key)
            )
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS app_config (
                key VARCHAR(64) PRIMARY KEY,
                value JSONB NOT NULL,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);

        const seedEntries: [string, unknown][] = [
            ["h3_resolution", DEFAULT_CONFIG.h3Resolution],
            ["priority_thresholds", DEFAULT_CONFIG.priorityThresholds],
            ["simulation", DEFAULT_CONFIG.simulation],
            ["routing", DEFAULT_CONFIG.routing],
            ["defaults", DEFAULT_CONFIG.defaults]
        ];

        for (const [key, value] of seedEntries) {
            await client.query(
                `INSERT INTO app_config (key, value)
                 VALUES ($1, $2::jsonb)
                 ON CONFLICT (key) DO NOTHING`,
                [key, JSON.stringify(value)]
            );
        }

        // If all bins still share the identical legacy rate (2.00), assign each bin
        // its own varied rate (0.8..4.2) using a deterministic hash of id so existing
        // fill_level values are NEVER modified.
        const rateCheck = await client.query<{ distinct_rates: number }>(
            `SELECT COUNT(DISTINCT fill_rate_per_tick)::int AS distinct_rates FROM bins`
        );
        if (rateCheck.rows[0]?.distinct_rates === 1) {
            await client.query(
                `UPDATE bins
                 SET fill_rate_per_tick = ROUND(
                     (
                         $1::numeric
                         + ((ABS((id * 2654435761) % 1000))::numeric / 999.0)
                         * ($2::numeric - $1::numeric)
                     ),
                     2
                 )
                 WHERE fill_rate_per_tick = 2.00`,
                [DEFAULT_CONFIG.simulation.minRate, DEFAULT_CONFIG.simulation.maxRate]
            );
        }

        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

export const getAppConfig = async (): Promise<AppConfig> => {
    const result = await pool.query<{ key: string; value: unknown }>(
        `SELECT key, value FROM app_config`
    );

    const map = new Map<string, unknown>();
    for (const row of result.rows) {
        map.set(row.key, row.value);
    }

    const h3Raw = Number(map.get("h3_resolution"));
    const h3Resolution = Number.isInteger(h3Raw) && h3Raw >= 0 && h3Raw <= 15
        ? h3Raw
        : DEFAULT_CONFIG.h3Resolution;

    return {
        h3Resolution,
        priorityThresholds: {
            ...DEFAULT_CONFIG.priorityThresholds,
            ...((map.get("priority_thresholds") as Partial<PriorityThresholds>) ?? {})
        },
        simulation: {
            ...DEFAULT_CONFIG.simulation,
            ...((map.get("simulation") as Partial<SimulationConfig>) ?? {})
        },
        routing: {
            ...DEFAULT_CONFIG.routing,
            ...((map.get("routing") as Partial<RoutingConfig>) ?? {})
        },
        defaults: {
            ...DEFAULT_CONFIG.defaults,
            ...((map.get("defaults") as Partial<DefaultsConfig>) ?? {})
        }
    };
};
