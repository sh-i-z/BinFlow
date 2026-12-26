export type TruckStatus = "available" | "active" | "maintenance";

export type AssignedBin = {
    id: number;
    name: string;
    latitude: number;
    longitude: number;
    fill_level: number;
    estimated_waste_kg: number;
    priority: string;
};

export type PlannedRoundSummary = {
    id: number;
    truck_id: number;
    truck_code: string;
    round: number;
    status: "planned" | "running" | "completed";
    start: string;
    end: string;
    depot: { latitude: number; longitude: number };
    stops: AssignedBin[];
    load_kg: number;
    capacity_kg: number;
    distance_km: number;
    duration_min: number;
    points: [number, number][];
};

export type FleetTruck = {
    id: number;
    truck_code: string;
    capacity_kg: number;
    depot_latitude: number;
    depot_longitude: number;
    shift_duration_minutes: number;
    status: TruckStatus;
    load_kg: number;
    shift_used_minutes: number;
    current_round: number;
    completed_rounds: number;
    total_distance_km: number;
    assigned_bins: AssignedBin[];
    rounds: PlannedRoundSummary[];
};
