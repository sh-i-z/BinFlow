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
    location_type VARCHAR(20) NOT NULL DEFAULT 'residential' CHECK (location_type IN ('market', 'office', 'residential', 'park')),
    waste_type VARCHAR(20) NOT NULL DEFAULT 'general' CHECK (waste_type IN ('general', 'organic', 'recyclable', 'hazardous')),
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    last_collected_at TIMESTAMPTZ,
    estimated_waste_kg NUMERIC(10, 2) GENERATED ALWAYS AS (((fill_level::numeric * max_waste_capacity_kg) / 100.0)) STORED,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Upgrade path for existing databases created before `fill_rate_per_tick` / `location_type` existed
ALTER TABLE bins
    ADD COLUMN IF NOT EXISTS fill_rate_per_tick NUMERIC(5, 2) NOT NULL DEFAULT 2.00
    CHECK (fill_rate_per_tick >= 0 AND fill_rate_per_tick <= 25);

ALTER TABLE bins
    ADD COLUMN IF NOT EXISTS location_type VARCHAR(20) NOT NULL DEFAULT 'residential'
    CHECK (location_type IN ('market', 'office', 'residential', 'park'));

ALTER TABLE bins ADD COLUMN IF NOT EXISTS waste_type VARCHAR(20) NOT NULL DEFAULT 'general';
ALTER TABLE bins ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active';
ALTER TABLE bins ADD COLUMN IF NOT EXISTS last_collected_at TIMESTAMPTZ;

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

-- Stored ML predictions paired with actuals for rolling MAE monitoring & safe retraining.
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
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'matched', 'skipped_collected', 'skipped_saturated')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE ml_predictions ADD COLUMN IF NOT EXISTS sim_day NUMERIC(10, 4) NOT NULL DEFAULT 0;
ALTER TABLE ml_predictions ADD COLUMN IF NOT EXISTS due_sim_day NUMERIC(10, 4) NOT NULL DEFAULT 1;
ALTER TABLE ml_predictions ADD COLUMN IF NOT EXISTS tick_number INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ml_predictions ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'pending';

CREATE INDEX IF NOT EXISTS idx_ml_predictions_bin ON ml_predictions (bin_id, id DESC);

-- Phase 3/4/5: Global dispatch plans, route assignments, collection records, operational events.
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
    status VARCHAR(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'superseded')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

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
    status VARCHAR(24) NOT NULL DEFAULT 'dispatched' CHECK (status IN ('dispatched', 'in_progress', 'completed', 'breakdown', 'delayed', 'reassigned')),
    stops_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_simulated BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS collection_records (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    plan_id BIGINT REFERENCES dispatch_plans(id) ON DELETE SET NULL,
    bin_id BIGINT NOT NULL REFERENCES bins(id) ON DELETE CASCADE,
    truck_id BIGINT REFERENCES trucks(id) ON DELETE SET NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'collected', 'inaccessible', 'skipped', 'missed')),
    planned_time TIMESTAMPTZ,
    actual_time TIMESTAMPTZ,
    collected_kg DOUBLE PRECISION,
    priority_reason VARCHAR(200),
    missed_reason VARCHAR(200),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_collection_records_plan ON collection_records (plan_id, status);

CREATE TABLE IF NOT EXISTS operational_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_type VARCHAR(40) NOT NULL,
    truck_id BIGINT REFERENCES trucks(id) ON DELETE SET NULL,
    bin_id BIGINT REFERENCES bins(id) ON DELETE SET NULL,
    severity VARCHAR(16) NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
    message TEXT NOT NULL,
    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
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
