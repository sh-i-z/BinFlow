import { API_URL } from "../config/api";
import type { FleetTruck, PlannedRoundSummary, TruckStatus } from "../types/fleet";

export interface FleetRequirementReport {
    status: "sufficient" | "insufficient" | "excess" | "fully_utilised";
    max_fleet_size: number;
    registered_trucks: number;
    available_trucks: number;
    maintenance_trucks: number;
    required_trucks: number;
    dispatched_trucks: number;
    standby_trucks: number;
    shortage_trucks: number;
    total_demand_kg: number;
    available_capacity_kg: number;
    critical_bins_count: number;
    headline: string;
    reasons: string[];
}

export type FleetPlanResponse = {
    trucks: FleetTruck[];
    rounds: PlannedRoundSummary[];
    unassignedBins: { id: number; name: string }[];
    fleet_requirement?: FleetRequirementReport;
    metrics: {
        distance_km: number;
        fleet_time_min: number;
        bins_collected: number;
        waste_kg: number;
        critical_served: number;
        rounds: number;
        utilization_pct: number;
        balance_pct: number;
        fuel_cost: number;
    };
    generated_at: string;
};

const normalizeTruck = (t: Record<string, unknown>): FleetTruck => ({
    id: Number(t.id),
    truck_code: String(t.truck_code),
    capacity_kg: Number(t.capacity_kg),
    depot_latitude: Number(t.depot_latitude),
    depot_longitude: Number(t.depot_longitude),
    shift_duration_minutes: Number(t.shift_duration_minutes),
    status: (t.status as TruckStatus) ?? "available",
    load_kg: Number(t.load_kg ?? 0),
    shift_used_minutes: Number(t.shift_used_minutes ?? 0),
    current_round: Number(t.current_round ?? 0),
    completed_rounds: Number(t.completed_rounds ?? 0),
    total_distance_km: Number(t.total_distance_km ?? 0),
    assigned_bins: ((t.assigned_bins as Record<string, unknown>[]) ?? []).map((b) => ({
        id: Number(b.id),
        name: String(b.name),
        latitude: Number(b.latitude ?? 0),
        longitude: Number(b.longitude ?? 0),
        fill_level: Number(b.fill_level ?? 0),
        estimated_waste_kg: Number(b.estimated_waste_kg ?? 0),
        priority: String(b.priority ?? "low"),
    })),
    rounds: ((t.rounds as PlannedRoundSummary[]) ?? []),
});

export const getTrucks = async (): Promise<FleetTruck[]> => {
    const res = await fetch(`${API_URL}/fleet/trucks`);
    if (!res.ok) throw new Error(`Failed to fetch trucks (${res.status})`);
    const json = await res.json();
    const raw: Record<string, unknown>[] = Array.isArray(json) ? json : json.trucks ?? [];
    return raw.map(normalizeTruck);
};

export const getFleetPlan = async (): Promise<FleetPlanResponse> => {
    const res = await fetch(`${API_URL}/fleet/plan`);
    if (!res.ok) throw new Error(`Failed to fetch fleet plan (${res.status})`);
    const json = await res.json();
    return {
        ...json,
        trucks: ((json.trucks as Record<string, unknown>[]) ?? []).map(normalizeTruck),
    } as FleetPlanResponse;
};

export const updateTruckStatus = async (
    truckId: number,
    status: TruckStatus
): Promise<void> => {
    const res = await fetch(`${API_URL}/trucks/${truckId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
    });
    if (!res.ok) throw new Error(`Failed to update truck status (${res.status})`);
};

export const createTruck = async (payload: {
    truck_code: string;
    capacity_kg: number;
    depot_latitude: number;
    depot_longitude: number;
    shift_duration_minutes: number;
    status: TruckStatus;
}): Promise<FleetTruck> => {
    const res = await fetch(`${API_URL}/trucks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(json?.message ?? `Failed to create truck (${res.status})`);
    }
    return normalizeTruck(json.truck ?? json);
};

export const deleteTruck = async (truckId: number): Promise<void> => {
    const res = await fetch(`${API_URL}/trucks/${truckId}`, {
        method: "DELETE",
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(json?.message ?? `Failed to delete truck (${res.status})`);
    }
};
