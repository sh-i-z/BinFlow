import { API_URL } from "../config/api";
import type { AppConfig } from "../types/config";

export const getAppConfig = async (): Promise<AppConfig> => {
    const res = await fetch(`${API_URL}/config`);
    if (!res.ok) {
        throw new Error(`Failed to fetch config (${res.status})`);
    }
    return (await res.json()) as AppConfig;
};
