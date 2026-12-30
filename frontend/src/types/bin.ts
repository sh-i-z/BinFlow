export type BinPriority = "low" | "medium" | "high" | "critical";
export type BinStatus = "active" | "inactive";
export type WasteType = "general" | "organic" | "recyclable" | "hazardous";
export type LocationType = "residential" | "market" | "office" | "park";

export interface Bin {
    id: number;
    name: string;
    latitude: number;
    longitude: number;
    fill_level: number;
    max_waste_capacity_kg: number;
    estimated_waste_kg: number;
    fill_rate_per_tick: number;
    location_type?: LocationType;
    waste_type?: WasteType;
    status?: BinStatus;
    priority?: BinPriority;
    last_collected_at?: string | null;
    created_at: string;
}

export interface BinPredictionRow {
    bin_id: number;
    name: string;
    waste_type: string;
    status: BinStatus;
    current_fill: number;
    predicted_6h: number;
    predicted_12h: number;
    predicted_24h: number;
    overflow_probability: number;
    hours_to_critical_80: number | null;
}

export interface BinPredictionsResponse {
    source: "fastapi" | "unavailable";
    model_name: string | null;
    message: string | null;
    predictions: BinPredictionRow[];
}
