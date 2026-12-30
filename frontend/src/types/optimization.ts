export type PlanMetrics = {
    trucks_used: number;
    distance_km: number;
    fleet_time_min: number;
    bins_collected: number;
    unassigned_bins: number;
    waste_kg: number;
    critical_served: number;
    rounds: number;
    utilization_pct: number;
    balance_pct: number;
    fuel_cost: number;
    truck_cost: number;
    total_cost: number;
};

export type TruckCompare = {
    truck_code: string;
    baseline_min: number;
    binflow_min: number;
    baseline_km: number;
    binflow_km: number;
};

export type PlannedRoute = {
    id: number;
    truck_id: number;
    truck_code: string;
    round: number;
    status: "planned" | "running" | "completed";
    start: string;
    end: string;
    distance_km: number;
    duration_min: number;
    load_kg: number;
    capacity_kg: number;
    stops: { id: number; name: string }[];
    points: [number, number][];
};

export type DistanceMatrixMeta = {
    source: "osrm_road" | "mixed" | "straight_line";
    osrm_available: boolean;
    total_pairs: number;
    cached_pairs: number;
    fetched_pairs: number;
    fallback_pairs: number;
    note: string;
};

export type OptimizationReport = {
    baseline: PlanMetrics;
    binflow: PlanMetrics;
    trucks: TruckCompare[];
    routes: PlannedRoute[];
    unassigned_bins: number;
    fuel_cost_per_litre: number;
    fuel_litres_per_km: number;
    distance_meta?: DistanceMatrixMeta;
    generated_at: string;
};

export type DailyAverageMetrics = {
    trucks_used: number;
    distance_km: number;
    fleet_time_min: number;
    fuel_cost: number;
    truck_cost: number;
    total_cost: number;
    bins_collected: number;
    overflows: number;
};

export type Simulation30Report = {
    params: {
        threshold: number;
        fuel_cost_per_litre: number;
        fuel_litres_per_km: number;
        truck_cost_per_day: number;
        average_speed_kmh: number;
        service_minutes_per_stop: number;
        days: number;
        seeds: number;
        daily_rate_factor: number;
        daily_noise_ratio: number;
        bin_count: number;
        truck_count: number;
    };
    distance_meta?: DistanceMatrixMeta;
    assumptions: string[];
    baseline: DailyAverageMetrics;
    every_3_days: DailyAverageMetrics;
    binflow: DailyAverageMetrics;
    straight_line_comparison?: {
        baseline: DailyAverageMetrics;
        every_3_days: DailyAverageMetrics;
        binflow: DailyAverageMetrics;
    };
    diff_pct: {
        trucks_used: number;
        distance_km: number;
        fleet_time_min: number;
        fuel_cost: number;
        total_cost: number;
        bins_collected: number;
        overflows: number;
    };
    diff_vs_3day_pct: {
        trucks_used: number;
        distance_km: number;
        fleet_time_min: number;
        fuel_cost: number;
        total_cost: number;
        bins_collected: number;
        overflows: number;
    };
    outcome: {
        cheaper: "binflow" | "baseline" | "equal";
        daily_cost_delta: number;
        overflow_increased: boolean;
        headline: string;
        detail: string;
    };
    seed_breakdown: {
        seed: number;
        baseline_total_cost: number;
        binflow_total_cost: number;
        baseline_overflows: number;
        binflow_overflows: number;
        baseline_trucks_used: number;
        binflow_trucks_used: number;
    }[];
    generated_at: string;
};

export type StrategyName =
    | "fixed_daily"
    | "every_3_days"
    | "threshold_only"
    | "avg_rate_forecast"
    | "ml_forecast"
    | "ml_prob_forecast";

export type SixWayForecastReport = {
    data_source: "simulated";
    ml_source: "fastapi" | "fallback";
    ml_model: string;
    ml_warning?: string;
    prob_threshold_used: number;
    runtime_ms: number;
    distance_meta?: DistanceMatrixMeta;
    params: {
        days: number;
        seeds: number[];
        threshold: number;
        fuel_cost_per_litre: number;
        truck_cost_per_day: number;
        bin_count: number;
        truck_count: number;
    };
    methods: Record<StrategyName, DailyAverageMetrics>;
    generated_at: string;
};

export type ModelMaeStats = {
    mean: number;
    std: number;
    min?: number;
    max?: number;
};

export type MlStatusResponse = {
    health: {
        available: boolean;
        status: string;
        active_model_name?: string | null;
        last_trained_at?: string | null;
        val_mae?: number | null;
        residual_std?: number | null;
        selected_prob_threshold?: number | null;
        warning?: string;
    };
    metrics: {
        best_model?: string;
        cv_mae_time_series_5fold?: Record<string, ModelMaeStats>;
        test_mae_10_unseen_seeds?: Record<string, ModelMaeStats>;
        prob_threshold_selection?: {
            selected_threshold: number;
            validation_recall: number;
            validation_fp_rate: number;
        };
        calibration_on_10_unseen_seeds?: {
            brier_score: number;
            reliability_bins: {
                range: string;
                count: number;
                mean_predicted: number;
                actual_rate: number;
            }[];
        };
        last_trained_at?: string;
    } | null;
    monitoring: {
        total_predictions: number;
        pending_predictions: number;
        skipped_collected: number;
        skipped_saturated: number;
        matched_predictions: number;
        rolling_mae: number | null;
        retrain_mae_threshold: number;
        drift_detected: boolean;
    };
    checked_at: string;
};

export type BinForecast = {
    bin_id: number;
    location_type: string;
    predicted_increase_24h: number;
    predicted_fill_24h: number;
    overflow_probability: number;
};

export type BinForecastsResponse = {
    source: "fastapi" | "fallback";
    model: string;
    warning?: string;
    forecasts: BinForecast[];
};
