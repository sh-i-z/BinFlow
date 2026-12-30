import { API_URL } from "../config/api";

export interface OpsStop {
    stop_order: number;
    id: number;
    name: string;
    latitude: number;
    longitude: number;
    fill_level: number;
    estimated_waste_kg: number;
    priority: string;
    status: "planned" | "collected" | "inaccessible" | "skipped";
    reason?: string | null;
}

export interface OpsAssignment {
    id: number;
    plan_id: number;
    truck_id: number;
    truck_code: string;
    capacity_kg: number;
    load_kg: number;
    utilization_pct: number;
    distance_km: number;
    duration_min: number;
    status:
        | "planned"
        | "dispatched"
        | "in_progress"
        | "paused"
        | "completed"
        | "breakdown"
        | "delayed"
        | "reassigned";
    depot_latitude?: number | null;
    depot_longitude?: number | null;
    truck_status?: "available" | "active" | "maintenance" | null;
    stops_json: OpsStop[];
    is_simulated: boolean;
    updated_at: string;
}

export interface OpsEvent {
    id: number;
    event_type: string;
    truck_id: number | null;
    bin_id: number | null;
    severity: "info" | "warning" | "critical";
    message: string;
    created_at: string;
}

export interface OpsStateResponse {
    plan: {
        id: number;
        solver: string;
        distance_source: string;
        total_trucks: number;
        available_trucks: number;
        dispatched_trucks: number;
        standby_trucks: number;
        maintenance_trucks: number;
        required_bins: number;
        assigned_bins: number;
        unassigned_bins: number;
        critical_bins: number;
        critical_assigned: number;
        total_distance_km: number;
        estimated_travel_time_min: number;
        fuel_litres: number;
        co2_kg: number;
        total_cost: number;
        utilization_pct: number;
        created_at: string;
    } | null;
    assignments: OpsAssignment[];
    events: OpsEvent[];
    collections: {
        total: number;
        collected: number;
        planned: number;
        missed: number;
    };
    simulated_notice: string;
}

export const getOpsState = async (): Promise<OpsStateResponse> => {
    const res = await fetch(`${API_URL}/ops/state`);
    if (!res.ok) throw new Error(`Failed to load operations state (${res.status})`);
    return (await res.json()) as OpsStateResponse;
};

export const createDispatchPlan = async () => {
    const res = await fetch(`${API_URL}/ops/dispatch-plan`, { method: "POST" });
    if (!res.ok) throw new Error(`Failed to create dispatch plan (${res.status})`);
    return await res.json();
};

export const updateAssignmentStatus = async (payload: {
    truckId: number;
    status: "planned" | "dispatched" | "in_progress" | "paused" | "completed";
}) => {
    const res = await fetch(`${API_URL}/ops/driver/assignment-status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(err?.message ?? `Status update failed (${res.status})`);
    }
    return await res.json();
};

export const submitStopAction = async (payload: {
    truckId: number;
    binId: number;
    action: "collected" | "inaccessible" | "skipped";
    reason?: string;
}) => {
    const res = await fetch(`${API_URL}/ops/driver/stop-action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Stop action failed (${res.status})`);
    return await res.json();
};

export const submitDriverIncident = async (payload: {
    truckId: number;
    type: "breakdown" | "delay";
    note?: string;
}) => {
    const res = await fetch(`${API_URL}/ops/driver/incident`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Incident report failed (${res.status})`);
    return await res.json();
};

export const getReportCsvUrl = (kind: "fleet" | "collections" | "missed"): string =>
    `${API_URL}/ops/reports/${kind}.csv`;

export const updateAppConfig = async (payload: Record<string, unknown>) => {
    const res = await fetch(`${API_URL}/config`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Config update failed (${res.status})`);
    return await res.json();
};
