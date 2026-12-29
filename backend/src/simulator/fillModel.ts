/**
 * Single source of truth for simulated waste-fill patterns across:
 * 1. Training CSV generator (backend/src/simulator/generateData.ts)
 * 2. Live simulation engine (backend/src/simulator/simulationEngine.ts)
 * 3. 30-day comparisons (simulation30Day.ts & simulation30Forecast.ts)
 */

export type LocationType = "market" | "office" | "residential" | "park";

export const LOCATION_TYPES: LocationType[] = [
    "market",
    "office",
    "residential",
    "park",
];

export interface LocationProfile {
    baseDailyMin: number;
    baseDailyMax: number;
    weekendMultiplier: number;
}

export const LOCATION_PROFILES: Record<LocationType, LocationProfile> = {
    market: { baseDailyMin: 26, baseDailyMax: 42, weekendMultiplier: 1.35 },
    office: { baseDailyMin: 18, baseDailyMax: 30, weekendMultiplier: 0.45 },
    residential: { baseDailyMin: 15, baseDailyMax: 28, weekendMultiplier: 1.2 },
    park: { baseDailyMin: 10, baseDailyMax: 22, weekendMultiplier: 1.55 },
};

export const DAILY_NOISE_STD = 0.16;

export const assignLocationType = (binId: number): LocationType => {
    const idx = Math.abs(Math.trunc(binId)) % LOCATION_TYPES.length;
    return LOCATION_TYPES[idx]!;
};

export const getIsWeekend = (weekday: number): number => (weekday % 7 >= 5 ? 1 : 0);

export const getWeekendMultiplier = (
    locationType: LocationType,
    isWeekend: number | boolean
): number => {
    if (!isWeekend) return 1.0;
    return LOCATION_PROFILES[locationType].weekendMultiplier;
};

export const gaussianNoise = (rng: () => number): number => {
    const u = Math.max(1e-7, 1 - rng());
    const v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

/**
 * Computes one simulated 24h fill increase (% points) using the exact same
 * location-type, weekend-effect, and Gaussian-noise model everywhere.
 */
export const computeDailyFillIncrease = (
    baseDailyRate: number,
    locationType: LocationType,
    isWeekend: number | boolean,
    rng: () => number = Math.random,
    noiseStd: number = DAILY_NOISE_STD
): number => {
    const mult = getWeekendMultiplier(locationType, isWeekend);
    const noiseFactor = Math.max(0.4, 1 + gaussianNoise(rng) * noiseStd);
    return Number(Math.max(1, baseDailyRate * mult * noiseFactor).toFixed(2));
};
