import { API_URL } from "../config/api";
import { getAdminActionHeaders } from "./adminAction";
import type {
    Bin,
    BinPredictionsResponse,
    BinPriority,
    BinStatus,
    LocationType,
    WasteType,
} from "../types/bin";

const toBin = (b: unknown): Bin => {
    const r = b as Record<string, unknown>;
    return {
        id: Number(r.id),
        name: String(r.name),
        latitude: Number(r.latitude),
        longitude: Number(r.longitude),
        fill_level: Number(r.fill_level),
        max_waste_capacity_kg: Number(r.max_waste_capacity_kg ?? 100),
        estimated_waste_kg: Number(r.estimated_waste_kg ?? 0),
        fill_rate_per_tick: Number(r.fill_rate_per_tick ?? 2),
        location_type: (String(r.location_type ?? "residential") as LocationType),
        waste_type: (String(r.waste_type ?? "general") as WasteType),
        status: (r.status === "inactive" ? "inactive" : "active") as BinStatus,
        priority: (r.priority as BinPriority | undefined),
        last_collected_at: r.last_collected_at ? String(r.last_collected_at) : null,
        created_at: String(r.created_at ?? ""),
    };
};

export const getBins = async (): Promise<Bin[]> => {
    const response = await fetch(`${API_URL}/bins`);
    if (!response.ok) {
        throw new Error(`Failed to fetch bins (${response.status})`);
    }
    const json = await response.json();
    const raw: unknown[] = Array.isArray(json) ? json : json.bins ?? json.data ?? [];
    return raw.map(toBin);
};

export const createBin = async (payload: {
    name: string;
    latitude: number;
    longitude: number;
    fill_level: number;
    max_waste_capacity_kg: number;
    waste_type: WasteType;
    location_type: LocationType;
    status: BinStatus;
}): Promise<Bin> => {
    const response = await fetch(`${API_URL}/bins`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(json?.message ?? `Failed to add bin (${response.status})`);
    }
    return toBin(json.bin ?? json);
};

export const updateBin = async (
    id: number,
    payload: Partial<{
        name: string;
        latitude: number;
        longitude: number;
        fill_level: number;
        max_waste_capacity_kg: number;
        waste_type: WasteType;
        location_type: LocationType;
        status: BinStatus;
    }>
): Promise<Bin> => {
    const response = await fetch(`${API_URL}/bins/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(json?.message ?? `Failed to update bin (${response.status})`);
    }
    return toBin(json.bin ?? json);
};

export const collectBin = async (id: number): Promise<Bin> => {
    const response = await fetch(`${API_URL}/bins/${id}/collect`, {
        method: "POST",
    });
    if (!response.ok) {
        throw new Error(`Failed to collect bin (${response.status})`);
    }
    const json = await response.json();
    return toBin(json.bin);
};

export const deleteBin = async (id: number): Promise<void> => {
    const response = await fetch(`${API_URL}/bins/${id}`, {
        method: "DELETE",
        headers: getAdminActionHeaders(),
    });
    if (!response.ok) {
        const json = await response.json().catch(() => ({}));
        throw new Error(json?.message ?? `Failed to delete bin (${response.status})`);
    }
};

export const getBinsExportCsvUrl = () => `${API_URL}/bins/export.csv`;

export const importBinsCsv = async (rows: Record<string, string>[]): Promise<{
    inserted: number;
    failed: number;
    errors: { row: number; message: string }[];
}> => {
    const response = await fetch(`${API_URL}/bins/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAdminActionHeaders() },
        body: JSON.stringify({ rows }),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(json?.message ?? `Import failed (${response.status})`);
    }
    return json;
};

export const getBinPredictions = async (): Promise<BinPredictionsResponse> => {
    const response = await fetch(`${API_URL}/bins/predictions`);
    if (!response.ok) {
        throw new Error(`Failed to load ML predictions (${response.status})`);
    }
    return (await response.json()) as BinPredictionsResponse;
};
