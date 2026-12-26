export const simulateFillLevel = (
    currentFill: number,
    wasteRate: number
): number => {
    const updatedFill = currentFill + wasteRate;
    return Math.min(Math.max(Math.round(updatedFill), 0), 100);
};

/**
 * Picks a per-bin base fill rate (percentage points per tick) within [minRate, maxRate].
 */
export const pickBinFillRate = (
    minRate: number = 0.8,
    maxRate: number = 4.2,
    rng: () => number = Math.random
): number => {
    const low = Math.min(minRate, maxRate);
    const high = Math.max(minRate, maxRate);
    const raw = low + rng() * (high - low);
    return Number(raw.toFixed(2));
};

/**
 * Computes one tick's slightly randomized fill increase around a bin's base rate.
 * `jitter` is the maximum +/- offset applied to `baseRate`.
 */
export const computeVariedRate = (
    baseRate: number,
    jitter: number = 0.6,
    rng: () => number = Math.random
): number => {
    if (baseRate <= 0) return 0;
    const offset = (rng() * 2 - 1) * jitter;
    return Math.max(0, baseRate + offset);
};

/**
 * Advances a single bin's fill level using its own base rate plus slight randomness.
 * Keeps integer fill levels in [0, 100] to match the PostgreSQL CHECK constraint.
 */
export const simulateBinFill = (
    currentFill: number,
    baseRate: number,
    jitter: number = 0.6,
    rng: () => number = Math.random
): number => {
    const delta = computeVariedRate(baseRate, jitter, rng);
    return Math.min(100, Math.max(0, Math.round(currentFill + delta)));
};

/**
 * Picks a starting fill level for an explicit user-triggered simulation reset.
 */
export const pickResetFillLevel = (
    minFill: number = 10,
    maxFill: number = 90,
    rng: () => number = Math.random
): number => {
    const lo = Math.max(0, Math.min(100, Math.round(minFill)));
    const hi = Math.max(lo, Math.min(100, Math.round(maxFill)));
    return lo + Math.floor(rng() * (hi - lo + 1));
};
