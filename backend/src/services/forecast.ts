export interface Reading {
    hour: number;
    fill: number;
}

/**
 * Estimates average fill rate (% per hour) from ordered readings.
 * Ignores:
 * - collection drops (curr.fill < prev.fill)
 * - saturated pairs where prev.fill is already 100% (bin cannot rise above 100)
 * - non-increasing timestamps (curr.hour <= prev.hour)
 */
export function estimateRate(readings: Reading[]): number {
    let increase = 0;
    let time = 0;

    for (let i = 1; i < readings.length; i++) {
        const prev = readings[i - 1]!;
        const curr = readings[i]!;

        if (prev.fill >= 100) continue;
        if (curr.hour <= prev.hour) continue;

        if (curr.fill >= prev.fill) {
            increase += curr.fill - prev.fill;
            time += curr.hour - prev.hour;
        }
    }

    return time === 0 ? 0 : increase / time;
}

export function predictFill(current: number, rate: number, hours: number): number {
    return current + rate * hours;
}

export function shouldCollect(current: number, rate: number, hoursToNextVisit: number): boolean {
    return predictFill(current, rate, hoursToNextVisit) >= 100;
}
