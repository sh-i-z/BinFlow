import { pool } from "../config/db";

import {
    DEFAULT_FILL_JITTER,
    DEFAULT_MAX_FILL_RATE,
    DEFAULT_MIN_FILL_RATE,
    DEFAULT_RESET_MAX_FILL,
    DEFAULT_RESET_MIN_FILL
} from "../simulator/fillSimulator";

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
    overflowProbThreshold: number;
    retrainMaeThreshold: number;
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
        minRate: DEFAULT_MIN_FILL_RATE,
        maxRate: DEFAULT_MAX_FILL_RATE,
        jitter: DEFAULT_FILL_JITTER,
        truckSpeedMps: 200,
        dwellMs: 900,
        resetMinFill: DEFAULT_RESET_MIN_FILL,
        resetMaxFill: DEFAULT_RESET_MAX_FILL
    },
    routing: {
        minCollectFill: 60,
        criticalFill: 80,
        overflowFill: 95,
        overflowProbThreshold: 0.4,
        retrainMaeThreshold: 6.0,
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
            ALTER TABLE bins
            ADD COLUMN IF NOT EXISTS location_type VARCHAR(20) NOT NULL DEFAULT 'residential'
            CHECK (location_type IN ('market', 'office', 'residential', 'park'))
        `);

        await client.query(`
            ALTER TABLE bins
            ADD COLUMN IF NOT EXISTS waste_type VARCHAR(20) NOT NULL DEFAULT 'general'
            CHECK (waste_type IN ('general', 'organic', 'recyclable', 'hazardous'))
        `);

        await client.query(`
            ALTER TABLE bins
            ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active'
            CHECK (status IN ('active', 'inactive'))
        `);

        await client.query(`ALTER TABLE bins ADD COLUMN IF NOT EXISTS last_collected_at TIMESTAMPTZ`);

        await client.query(`
            CREATE TABLE IF NOT EXISTS ml_predictions (
                id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                bin_id BIGINT NOT NULL REFERENCES bins(id) ON DELETE CASCADE,
                model_name VARCHAR(32) NOT NULL,
                predicted_increase DOUBLE PRECISION NOT NULL,
                actual_increase DOUBLE PRECISION,
                fill_before INTEGER NOT NULL,
                overflow_probability DOUBLE PRECISION NOT NULL,
                weekday INTEGER NOT NULL,
                is_weekend INTEGER NOT NULL,
                location_type VARCHAR(20) NOT NULL,
                sim_day NUMERIC(10, 4) NOT NULL DEFAULT 0,
                due_sim_day NUMERIC(10, 4) NOT NULL DEFAULT 1,
                tick_number INTEGER NOT NULL DEFAULT 0,
                status VARCHAR(20) NOT NULL DEFAULT 'pending',
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);

        await client.query(`ALTER TABLE ml_predictions ADD COLUMN IF NOT EXISTS sim_day NUMERIC(10, 4) NOT NULL DEFAULT 0`);
        await client.query(`ALTER TABLE ml_predictions ADD COLUMN IF NOT EXISTS due_sim_day NUMERIC(10, 4) NOT NULL DEFAULT 1`);
        await client.query(`ALTER TABLE ml_predictions ADD COLUMN IF NOT EXISTS tick_number INTEGER NOT NULL DEFAULT 0`);
        await client.query(`ALTER TABLE ml_predictions ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'pending'`);

        await client.query(`
            CREATE INDEX IF NOT EXISTS idx_ml_predictions_bin
            ON ml_predictions (bin_id, id DESC)
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS dispatch_plans (
                id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                solver VARCHAR(32) NOT NULL DEFAULT 'ortools_cvrp',
                distance_source VARCHAR(24) NOT NULL DEFAULT 'osrm_road',
                total_trucks INTEGER NOT NULL DEFAULT 0,
                available_trucks INTEGER NOT NULL DEFAULT 0,
                dispatched_trucks INTEGER NOT NULL DEFAULT 0,
                standby_trucks INTEGER NOT NULL DEFAULT 0,
                maintenance_trucks INTEGER NOT NULL DEFAULT 0,
                required_bins INTEGER NOT NULL DEFAULT 0,
                assigned_bins INTEGER NOT NULL DEFAULT 0,
                unassigned_bins INTEGER NOT NULL DEFAULT 0,
                critical_bins INTEGER NOT NULL DEFAULT 0,
                critical_assigned INTEGER NOT NULL DEFAULT 0,
                total_distance_km DOUBLE PRECISION NOT NULL DEFAULT 0,
                estimated_travel_time_min DOUBLE PRECISION NOT NULL DEFAULT 0,
                fuel_litres DOUBLE PRECISION NOT NULL DEFAULT 0,
                co2_kg DOUBLE PRECISION NOT NULL DEFAULT 0,
                total_cost DOUBLE PRECISION NOT NULL DEFAULT 0,
                utilization_pct DOUBLE PRECISION NOT NULL DEFAULT 0,
                status VARCHAR(24) NOT NULL DEFAULT 'active',
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS route_assignments (
                id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                plan_id BIGINT REFERENCES dispatch_plans(id) ON DELETE CASCADE,
                truck_id BIGINT NOT NULL REFERENCES trucks(id) ON DELETE CASCADE,
                truck_code VARCHAR(20) NOT NULL,
                capacity_kg DOUBLE PRECISION NOT NULL,
                load_kg DOUBLE PRECISION NOT NULL DEFAULT 0,
                utilization_pct DOUBLE PRECISION NOT NULL DEFAULT 0,
                distance_km DOUBLE PRECISION NOT NULL DEFAULT 0,
                duration_min DOUBLE PRECISION NOT NULL DEFAULT 0,
                status VARCHAR(24) NOT NULL DEFAULT 'dispatched',
                stops_json JSONB NOT NULL DEFAULT '[]'::jsonb,
                is_simulated BOOLEAN NOT NULL DEFAULT TRUE,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // Keep route assignment statuses aligned with the driver workflow.
        await client.query(`
            ALTER TABLE route_assignments
            DROP CONSTRAINT IF EXISTS route_assignments_status_check
        `);

        await client.query(`
            ALTER TABLE route_assignments
            ADD CONSTRAINT route_assignments_status_check
            CHECK (status IN (
                'planned',
                'dispatched',
                'in_progress',
                'paused',
                'completed',
                'breakdown',
                'delayed',
                'reassigned'
            ))
        `);


        await client.query(`
            CREATE TABLE IF NOT EXISTS collection_records (
                id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                plan_id BIGINT REFERENCES dispatch_plans(id) ON DELETE SET NULL,
                bin_id BIGINT NOT NULL REFERENCES bins(id) ON DELETE CASCADE,
                truck_id BIGINT REFERENCES trucks(id) ON DELETE SET NULL,
                status VARCHAR(24) NOT NULL DEFAULT 'planned',
                planned_time TIMESTAMPTZ,
                actual_time TIMESTAMPTZ,
                collected_kg DOUBLE PRECISION,
                priority_reason VARCHAR(200),
                missed_reason VARCHAR(200),
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);

        await client.query(`
            CREATE INDEX IF NOT EXISTS idx_collection_records_plan
            ON collection_records (plan_id, status)
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS operational_events (
                id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                event_type VARCHAR(40) NOT NULL,
                truck_id BIGINT REFERENCES trucks(id) ON DELETE SET NULL,
                bin_id BIGINT REFERENCES bins(id) ON DELETE SET NULL,
                severity VARCHAR(16) NOT NULL DEFAULT 'info',
                message TEXT NOT NULL,
                payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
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

        // Upgrade untouched legacy fast simulation config (`0.8..4.2` / tick) to gradual defaults
        const simCfgRes = await client.query<{ value: Partial<SimulationConfig> }>(
            `SELECT value FROM app_config WHERE key = 'simulation'`
        );
        const curSim = simCfgRes.rows[0]?.value;
        if (curSim && Number(curSim.minRate) === 0.8 && Number(curSim.maxRate) === 4.2) {
            const nextSim = {
                ...curSim,
                minRate: DEFAULT_CONFIG.simulation.minRate,
                maxRate: DEFAULT_CONFIG.simulation.maxRate,
                jitter: DEFAULT_CONFIG.simulation.jitter,
                resetMinFill:
                    Number(curSim.resetMaxFill) === 90 ? DEFAULT_CONFIG.simulation.resetMinFill : curSim.resetMinFill,
                resetMaxFill:
                    Number(curSim.resetMaxFill) === 90 ? DEFAULT_CONFIG.simulation.resetMaxFill : curSim.resetMaxFill
            };
            await client.query(
                `UPDATE app_config SET value = $1::jsonb, updated_at = CURRENT_TIMESTAMP WHERE key = 'simulation'`,
                [JSON.stringify(nextSim)]
            );
        }

        // If all bins still share the identical legacy rate (2.00), assign each bin
        // its own varied gradual rate (0.15..0.48) using a deterministic hash of id.
        const rateCheck = await client.query<{ distinct_rates: number; max_rate: string | null }>(
            `SELECT COUNT(DISTINCT fill_rate_per_tick)::int AS distinct_rates, MAX(fill_rate_per_tick) AS max_rate FROM bins`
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
        } else if (Number(rateCheck.rows[0]?.max_rate ?? 0) > 0.75) {
            // Rescale legacy [0.8..4.2] per-tick rates proportionally into gradual [0.15..0.48]
            // without altering existing fill_level values or losing per-bin differentiation.
            await client.query(
                `UPDATE bins
                 SET fill_rate_per_tick = ROUND(
                     GREATEST(
                         $1::numeric,
                         LEAST(
                             $2::numeric,
                             $1::numeric + ((GREATEST(0.8, LEAST(4.2, fill_rate_per_tick)) - 0.8) / 3.4) * ($2::numeric - $1::numeric)
                         )
                     ),
                     2
                 )
                 WHERE fill_rate_per_tick > 0.75`,
                [DEFAULT_CONFIG.simulation.minRate, DEFAULT_CONFIG.simulation.maxRate]
            );
        }

        // Assign deterministic varied location_type only when all bins still have default 'residential'
        const locCheck = await client.query<{ distinct_locs: number }>(
            `SELECT COUNT(DISTINCT location_type)::int AS distinct_locs FROM bins`
        );
        if (locCheck.rows[0]?.distinct_locs === 1) {
            await client.query(`
                UPDATE bins
                SET location_type = CASE (ABS(id) % 4)
                    WHEN 0 THEN 'market'
                    WHEN 1 THEN 'office'
                    WHEN 2 THEN 'residential'
                    ELSE 'park'
                END
            `);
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
