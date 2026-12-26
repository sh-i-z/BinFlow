-- BinFlow PostgreSQL schema (additive-only)
-- Safe to re-run on an existing database: never drops tables or deletes rows.

CREATE TABLE IF NOT EXISTS bins (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    latitude DOUBLE PRECISION NOT NULL CHECK (latitude >= -90 AND latitude <= 90),
    longitude DOUBLE PRECISION NOT NULL CHECK (longitude >= -180 AND longitude <= 180),
    fill_level INTEGER NOT NULL CHECK (fill_level >= 0 AND fill_level <= 100),
    max_waste_capacity_kg NUMERIC(10, 2) NOT NULL DEFAULT 100 CHECK (max_waste_capacity_kg > 0),
    fill_rate_per_tick NUMERIC(5, 2) NOT NULL DEFAULT 2.00 CHECK (fill_rate_per_tick >= 0 AND fill_rate_per_tick <= 25),
    estimated_waste_kg NUMERIC(10, 2) GENERATED ALWAYS AS (((fill_level::numeric * max_waste_capacity_kg) / 100.0)) STORED,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Upgrade path for existing databases created before `fill_rate_per_tick` existed
ALTER TABLE bins
    ADD COLUMN IF NOT EXISTS fill_rate_per_tick NUMERIC(5, 2) NOT NULL DEFAULT 2.00
    CHECK (fill_rate_per_tick >= 0 AND fill_rate_per_tick <= 25);

CREATE TABLE IF NOT EXISTS trucks (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    truck_code VARCHAR(20) NOT NULL UNIQUE,
    capacity_kg NUMERIC(10, 2) NOT NULL DEFAULT 1000 CHECK (capacity_kg > 0),
    depot_latitude DOUBLE PRECISION NOT NULL CHECK (depot_latitude >= -90 AND depot_latitude <= 90),
    depot_longitude DOUBLE PRECISION NOT NULL CHECK (depot_longitude >= -180 AND depot_longitude <= 180),
    shift_duration_minutes INTEGER NOT NULL DEFAULT 480 CHECK (shift_duration_minutes > 0),
    status VARCHAR(20) NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'active', 'maintenance')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Historical fill readings saved on each simulation tick (keeps last 30 simulated days).
CREATE TABLE IF NOT EXISTS bin_readings (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    bin_id BIGINT NOT NULL REFERENCES bins(id) ON DELETE CASCADE,
    fill_level INTEGER NOT NULL CHECK (fill_level >= 0 AND fill_level <= 100),
    sim_day NUMERIC(10, 4) NOT NULL DEFAULT 0,
    tick_number INTEGER NOT NULL DEFAULT 0,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_bin_readings_bin_tick ON bin_readings (bin_id, tick_number);

-- Cached pairwise road distances (km) fetched from OSRM table API.
CREATE TABLE IF NOT EXISTS road_distance_cache (
    from_key VARCHAR(40) NOT NULL,
    to_key VARCHAR(40) NOT NULL,
    distance_km DOUBLE PRECISION NOT NULL CHECK (distance_km >= 0),
    source VARCHAR(16) NOT NULL DEFAULT 'osrm' CHECK (source IN ('osrm', 'haversine')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (from_key, to_key)
);

-- Key-value configuration stored in PostgreSQL so thresholds, speeds,
-- H3 resolution, and routing/fuel assumptions have a single source of truth.
CREATE TABLE IF NOT EXISTS app_config (
    key VARCHAR(64) PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO app_config (key, value)
VALUES
    ('h3_resolution', '8'::jsonb),
    ('priority_thresholds', '{"lowMax": 30, "mediumMax": 60, "highMax": 80}'::jsonb),
    ('simulation', '{"intervalMs": 7000, "refreshMs": 7000, "defaultSpeed": 1, "speeds": [1, 2, 4], "minRate": 0.8, "maxRate": 4.2, "jitter": 0.6, "truckSpeedMps": 200, "dwellMs": 900, "resetMinFill": 10, "resetMaxFill": 90}'::jsonb),
    ('routing', '{"minCollectFill": 60, "criticalFill": 80, "overflowFill": 95, "averageSpeedKmh": 25, "serviceMinutesPerStop": 4, "fuelLitresPerKm": 0.35, "fuelCostPerLitre": 95, "truckCostPerDay": 2500, "shiftStartHour": 8}'::jsonb),
    ('defaults', '{"binCapacityKg": 100, "truckCapacityKg": 1000, "shiftDurationMinutes": 480}'::jsonb)
ON CONFLICT (key) DO NOTHING;
