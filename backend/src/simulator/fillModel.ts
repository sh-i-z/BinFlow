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

export const WASTE_TYPE_MULTIPLIERS: Record<string, number> = {
    organic: 1.2,
    food: 1.2,
    general: 1.0,
    recyclable: 0.85,
    plastic: 0.85,
    paper: 0.85,
    glass: 0.7,
    hazardous: 0.65,
    ewaste: 0.65,
};

export const DAILY_NOISE_STD = 0.16;

export const assignLocationType = (binId: number): LocationType => {
    const idx = Math.abs(Math.trunc(binId)) % LOCATION_TYPES.length;
    return LOCATION_TYPES[idx]!;
};

export const normalizeLocationType = (
    raw: string | null | undefined,
    binId: number
): LocationType =>
    raw && LOCATION_TYPES.includes(raw as LocationType)
        ? (raw as LocationType)
        : assignLocationType(binId);

export const getIsWeekend = (weekday: number): number => (weekday % 7 >= 5 ? 1 : 0);

export const getWeekendMultiplier = (
    locationType: LocationType,
    isWeekend: number | boolean
): number => {
    if (!isWeekend) return 1.0;
    return LOCATION_PROFILES[locationType].weekendMultiplier;
};

export const getWasteTypeMultiplier = (wasteType?: string | null): number => {
    const key = String(wasteType ?? "general").trim().toLowerCase();
    return WASTE_TYPE_MULTIPLIERS[key] ?? 1.0;
};

/**
 * Scales percentage accumulation inversely with bin capacity:
 * a 200 kg bin gains half as many % points per kg as a 100 kg bin (clamped cleanly).
 */
export const getCapacityScale = (
    capacityKg?: number | null,
    referenceKg: number = 100
): number => {
    const cap = Number(capacityKg);
    if (!Number.isFinite(cap) || cap <= 0) return 1.0;
    return Math.min(1.5, Math.max(0.5, referenceKg / Math.max(25, cap)));
};

/**
 * Computes effective percentage fill rate per tick combining each bin's
 * configured rate with location weekend pattern, waste type, and bin capacity.
 */
export const computeEffectiveTickRate = (
    baseRatePerTick: number,
    opts: {
        binId: number;
        locationType?: string | null;
        isWeekend?: number | boolean;
        wasteType?: string | null;
        capacityKg?: number | null;
    }
): number => {
    const loc = normalizeLocationType(opts.locationType, opts.binId);
    const wkndMult = getWeekendMultiplier(loc, opts.isWeekend ?? 0);
    const wasteMult = getWasteTypeMultiplier(opts.wasteType);
    const capScale = getCapacityScale(opts.capacityKg);
    return Math.max(0, Number((baseRatePerTick * wkndMult * wasteMult * capScale).toFixed(4)));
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
