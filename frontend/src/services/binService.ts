import { API_URL } from "../config/api";
import type { Bin } from "../types/bin";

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
        created_at: String(r.created_at ?? ""),
    };
};

export const getBins = async (): Promise<Bin[]> => {
    const response = await fetch(`${API_URL}/bins`);

    if (!response.ok) {
        throw new Error(`Failed to fetch bins (${response.status})`);
    }

    const json = await response.json();
    const raw: unknown[] = Array.isArray(json)
        ? json
        : json.bins ?? json.data ?? [];

    return raw.map(toBin);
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
