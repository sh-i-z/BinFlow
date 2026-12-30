import { API_URL } from "../config/api";
import type { SimulationStatus } from "../types/config";
import { getAdminActionHeaders } from "./adminAction";

export const getSimulationStatus = async (): Promise<SimulationStatus> => {
    const res = await fetch(`${API_URL}/simulation/status`);
    if (!res.ok) throw new Error(`Failed to fetch simulation status (${res.status})`);
    return (await res.json()) as SimulationStatus;
};

export const pauseSimulation = async (): Promise<SimulationStatus> => {
    const res = await fetch(`${API_URL}/simulation/pause`, { method: "POST" });
    if (!res.ok) throw new Error(`Failed to pause simulation (${res.status})`);
    const json = await res.json();
    return json.status as SimulationStatus;
};

export const resumeSimulation = async (): Promise<SimulationStatus> => {
    const res = await fetch(`${API_URL}/simulation/resume`, { method: "POST" });
    if (!res.ok) throw new Error(`Failed to resume simulation (${res.status})`);
    const json = await res.json();
    return json.status as SimulationStatus;
};

export const setSimulationSpeed = async (speed: number): Promise<SimulationStatus> => {
    const res = await fetch(`${API_URL}/simulation/speed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ speed }),
    });
    if (!res.ok) throw new Error(`Failed to set simulation speed (${res.status})`);
    const json = await res.json();
    return json.status as SimulationStatus;
};

export const resetSimulation = async (
    mode: "spread" | "zero" = "spread"
): Promise<{ updatedCount: number; status: SimulationStatus }> => {
    const res = await fetch(`${API_URL}/simulation/reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAdminActionHeaders() },
        body: JSON.stringify({ mode }),
    });
    if (!res.ok) throw new Error(`Failed to reset simulation (${res.status})`);
    const json = await res.json();
    return {
        updatedCount: Number(json.updatedCount ?? 0),
        status: json.status as SimulationStatus,
    };
};
