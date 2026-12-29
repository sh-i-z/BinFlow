import type { LocationType } from "../simulator/fillModel";

export const ML_SERVICE_URL = (process.env.ML_SERVICE_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");

export interface MlFeatureRow {
    weekday: number;
    is_weekend: number;
    location_type: LocationType;
    fill_before: number;
    lag_1_increase: number;
    lag_2_increase: number;
    rolling_mean_3_increase: number;
    rolling_mean_7_increase: number;
}

export interface MlPredictionResponse {
    available: boolean;
    source: "fastapi" | "fallback";
    model: string;
    residual_std: number;
    selected_prob_threshold: number;
    predictions: number[];
    predicted_fills: number[];
    overflow_probabilities: number[];
    warning?: string;
}

export interface MlHealthResponse {
    available: boolean;
    status: string;
    active_model_name?: string | null;
    last_trained_at?: string | null;
    val_mae?: number | null;
    residual_std?: number | null;
    selected_prob_threshold?: number | null;
    data_source?: string;
    warning?: string;
}

const fetchWithTimeout = async (url: string, init: RequestInit, timeoutMs: number) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
};

export const getMlHealth = async (): Promise<MlHealthResponse> => {
    try {
        const res = await fetchWithTimeout(`${ML_SERVICE_URL}/health`, { method: "GET" }, 2000);
        if (!res.ok) {
            return {
                available: false,
                status: "unavailable",
                warning: `FastAPI returned HTTP ${res.status}`,
            };
        }
        const json = (await res.json()) as Record<string, unknown>;
        return {
            available: Boolean(json.model_loaded),
            status: String(json.status ?? "ok"),
            active_model_name: (json.active_model_name as string) ?? null,
            last_trained_at: (json.last_trained_at as string) ?? null,
            val_mae: json.val_mae !== undefined ? Number(json.val_mae) : null,
            residual_std: json.residual_std !== undefined ? Number(json.residual_std) : null,
            selected_prob_threshold:
                json.selected_prob_threshold !== undefined
                    ? Number(json.selected_prob_threshold)
                    : null,
            data_source: String(json.data_source ?? "simulated"),
        };
    } catch {
        return {
            available: false,
            status: "offline",
            warning: `FastAPI service offline at ${ML_SERVICE_URL}; using average-rate fallback.`,
        };
    }
};

export const getMlMetrics = async (): Promise<Record<string, unknown> | null> => {
    try {
        const res = await fetchWithTimeout(`${ML_SERVICE_URL}/metrics`, { method: "GET" }, 2500);
        if (!res.ok) return null;
        return (await res.json()) as Record<string, unknown>;
    } catch {
        return null;
    }
};

export const predictBatchFastApi = async (
    rows: MlFeatureRow[]
): Promise<MlPredictionResponse> => {
    if (rows.length === 0) {
        return {
            available: true,
            source: "fastapi",
            model: "none",
            residual_std: 0,
            selected_prob_threshold: 0.4,
            predictions: [],
            predicted_fills: [],
            overflow_probabilities: [],
        };
    }

    try {
        const res = await fetchWithTimeout(
            `${ML_SERVICE_URL}/predict`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ rows }),
            },
            5000
        );
        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }
        const json = (await res.json()) as {
            predictions: number[];
            predicted_fills: number[];
            overflow_probabilities: number[];
            model: string;
            residual_std: number;
            selected_prob_threshold?: number;
        };
        return {
            available: true,
            source: "fastapi",
            model: json.model || "unknown",
            residual_std: Number(json.residual_std ?? 5),
            selected_prob_threshold: Number(json.selected_prob_threshold ?? 0.4),
            predictions: json.predictions,
            predicted_fills: json.predicted_fills,
            overflow_probabilities: json.overflow_probabilities,
        };
    } catch {
        // Clear, honest fallback: past 7-day rolling mean increase
        const fallbackPreds = rows.map((r) => Number(r.rolling_mean_7_increase.toFixed(2)));
        const fallbackFills = rows.map((r, i) =>
            Number(Math.min(100, r.fill_before + fallbackPreds[i]!).toFixed(1))
        );
        const fallbackProbs = fallbackFills.map((f) => (f >= 100 ? 0.9 : f >= 90 ? 0.55 : f >= 80 ? 0.25 : 0.05));
        return {
            available: false,
            source: "fallback",
            model: "average_rate_fallback",
            residual_std: 0,
            selected_prob_threshold: 0.4,
            predictions: fallbackPreds,
            predicted_fills: fallbackFills,
            overflow_probabilities: fallbackProbs,
            warning: `FastAPI unreachable at ${ML_SERVICE_URL}; fell back to average-rate heuristic.`,
        };
    }
};

export const triggerFastApiRetrain = async (): Promise<Record<string, unknown>> => {
    const res = await fetchWithTimeout(`${ML_SERVICE_URL}/retrain`, { method: "POST" }, 60000);
    if (!res.ok) {
        throw new Error(`Retrain failed with HTTP ${res.status}`);
    }
    return (await res.json()) as Record<string, unknown>;
};
