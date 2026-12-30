export const DEFAULT_MIN_FILL_RATE = 0.15;
export const DEFAULT_MAX_FILL_RATE = 0.48;
export const DEFAULT_FILL_JITTER = 0.06;
export const DEFAULT_RESET_MIN_FILL = 5;
export const DEFAULT_RESET_MAX_FILL = 55;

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
    minRate: number = DEFAULT_MIN_FILL_RATE,
    maxRate: number = DEFAULT_MAX_FILL_RATE,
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
    jitter: number = DEFAULT_FILL_JITTER,
    rng: () => number = Math.random
): number => {
    if (baseRate <= 0) return 0;
    const offset = (rng() * 2 - 1) * jitter;
    return Math.max(0, baseRate + offset);
};

/**
 * Advances a single bin's integer fill level using its own base rate plus slight randomness.
 * Keeps integer fill levels in [0, 100] to match the PostgreSQL CHECK constraint.
 */
export const simulateBinFill = (
    currentFill: number,
    baseRate: number,
    jitter: number = DEFAULT_FILL_JITTER,
    rng: () => number = Math.random
): number => {
    const delta = computeVariedRate(baseRate, jitter, rng);
    return Math.min(100, Math.max(0, Math.round(currentFill + delta)));
};

/**
 * Gradual fractional accumulator for integer DB fill columns (`0..100`).
 * Sub-1% per-tick increments accumulate smoothly across ticks instead of
 * vanishing to 0 via `Math.round(fill + 0.25)` or jumping unrealistically fast.
 */
export const advanceBinFill = (
    currentFill: number,
    carry: number,
    baseRate: number,
    jitter: number = DEFAULT_FILL_JITTER,
    rng: () => number = Math.random
): { fillLevel: number; remainder: number } => {
    const clampedFill = Math.min(100, Math.max(0, Math.round(currentFill)));
    if (clampedFill >= 100) {
        return { fillLevel: 100, remainder: 0 };
    }

    const delta = computeVariedRate(baseRate, jitter, rng);
    const total = Math.max(0, carry) + delta;
    const whole = Math.floor(total);
    const nextFill = Math.min(100, clampedFill + whole);
    const remainder = nextFill >= 100 ? 0 : Number((total - whole).toFixed(4));

    return { fillLevel: nextFill, remainder };
};

/**
 * Picks a starting fill level for an explicit user-triggered simulation reset.
 * Default [5, 55] starts bins well below critical so accumulation rises gradually.
 */
export const pickResetFillLevel = (
    minFill: number = DEFAULT_RESET_MIN_FILL,
    maxFill: number = DEFAULT_RESET_MAX_FILL,
    rng: () => number = Math.random
): number => {
    const lo = Math.max(0, Math.min(100, Math.round(minFill)));
    const hi = Math.max(lo, Math.min(100, Math.round(maxFill)));
    return lo + Math.floor(rng() * (hi - lo + 1));
};
