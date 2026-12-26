import { API_URL } from "../config/api";
import type { OptimizationReport, Simulation30Report } from "../types/optimization";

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
