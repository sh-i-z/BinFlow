import { API_URL } from "../config/api";
import type {
    BinForecastsResponse,
    MlStatusResponse,
    OptimizationReport,
    Simulation30Report,
    SixWayForecastReport,
} from "../types/optimization";

export const getOptimization = async (): Promise<OptimizationReport> => {
    const res = await fetch(`${API_URL}/analytics/optimization`);
    if (!res.ok) throw new Error(`Failed to fetch optimization (${res.status})`);
    return (await res.json()) as OptimizationReport;
};

export const getSimulation30 = async (params?: {
    threshold?: number;
    fuelPrice?: number;
    truckCost?: number;
}): Promise<Simulation30Report> => {
    const qs = new URLSearchParams();
    if (params?.threshold !== undefined) qs.set("threshold", String(params.threshold));
    if (params?.fuelPrice !== undefined) qs.set("fuelPrice", String(params.fuelPrice));
    if (params?.truckCost !== undefined) qs.set("truckCost", String(params.truckCost));

    const query = qs.toString();
    const res = await fetch(`${API_URL}/analytics/simulation30${query ? `?${query}` : ""}`);
    if (!res.ok) throw new Error(`Failed to run 30-day simulation (${res.status})`);
    return (await res.json()) as Simulation30Report;
};

export const getSimulation30Forecast = async (params?: {
    threshold?: number;
    fuelPrice?: number;
    truckCost?: number;
}): Promise<SixWayForecastReport> => {
    const qs = new URLSearchParams();
    if (params?.threshold !== undefined) qs.set("threshold", String(params.threshold));
    if (params?.fuelPrice !== undefined) qs.set("fuelPrice", String(params.fuelPrice));
    if (params?.truckCost !== undefined) qs.set("truckCost", String(params.truckCost));

    const query = qs.toString();
    const res = await fetch(`${API_URL}/analytics/simulation30-forecast${query ? `?${query}` : ""}`);
    if (!res.ok) throw new Error(`Failed to run 6-way forecast simulation (${res.status})`);
    return (await res.json()) as SixWayForecastReport;
};

export const getMlStatus = async (): Promise<MlStatusResponse> => {
    const res = await fetch(`${API_URL}/analytics/ml-status`);
    if (!res.ok) throw new Error(`Failed to fetch ML status (${res.status})`);
    return (await res.json()) as MlStatusResponse;
};

export const getBinForecasts = async (): Promise<BinForecastsResponse> => {
    const res = await fetch(`${API_URL}/analytics/bin-forecasts`);
    if (!res.ok) throw new Error(`Failed to fetch bin forecasts (${res.status})`);
    return (await res.json()) as BinForecastsResponse;
};

export const getBinFlow2Report = async (): Promise<{
    phase1: Record<string, unknown> | null;
    phase2: Record<string, unknown> | null;
    phase3: Record<string, unknown> | null;
}> => {
    const res = await fetch(`${API_URL}/analytics/binflow2-report`);
    if (!res.ok) throw new Error(`Failed to fetch BinFlow 2.0 report (${res.status})`);
    return (await res.json()) as {
        phase1: Record<string, unknown> | null;
        phase2: Record<string, unknown> | null;
        phase3: Record<string, unknown> | null;
    };
};
