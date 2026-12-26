import fs from "node:fs";
import path from "node:path";

/**
 * Generates multi-month SIMULATED bin history CSV files for ML training and evaluation.
 * NEVER touches PostgreSQL or the live `bins` table.
 *
 * Includes:
 * - location-type differences (market, office, residential, park)
 * - weekday/weekend effects
 * - periodic collection events (fill resets to 0)
 * - random daily noise
 */

export type LocationType = "market" | "office" | "residential" | "park";

export const LOCATION_PROFILES: Record<
    LocationType,
    { baseDailyMin: number; baseDailyMax: number; weekendMultiplier: number }
> = {
    market: { baseDailyMin: 26, baseDailyMax: 42, weekendMultiplier: 1.35 },
    office: { baseDailyMin: 18, baseDailyMax: 30, weekendMultiplier: 0.45 },
    residential: { baseDailyMin: 15, baseDailyMax: 28, weekendMultiplier: 1.2 },
    park: { baseDailyMin: 10, baseDailyMax: 22, weekendMultiplier: 1.55 },
};

const createRng = (seed: number): (() => number) => {
    let t = seed >>> 0;
    return () => {
        t += 0x6d2b79f5;
        let r = Math.imul(t ^ (t >>> 15), 1 | t);
        r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
};

const gaussian = (rng: () => number): number => {
    const u = Math.max(1e-7, 1 - rng());
    const v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

export interface GeneratedRow {
    seed: number;
    day: number;
    weekday: number; // 0 = Mon .. 6 = Sun
    is_weekend: number;
    bin_id: number;
    location_type: LocationType;
    fill_before: number;
    daily_increase: number; // actual waste added in next 24h (uncapped)
    fill_after: number; // capped at 100
    collected: number; // 1 if collected at end of day
    fill_next_24h: number; // fill at start of next day after any collection
    data_source: "simulated";
}

const LOCATION_TYPES: LocationType[] = ["market", "office", "residential", "park"];

export function generateHistoryRows(options: {
    seed: number;
    days?: number;
    binCount?: number;
    collectThreshold?: number;
}): GeneratedRow[] {
    const days = options.days ?? 180;
    const binCount = options.binCount ?? 40;
    const collectThreshold = options.collectThreshold ?? 75;
    const rng = createRng(options.seed);

    const bins = Array.from({ length: binCount }, (_, idx) => {
        const locationType = LOCATION_TYPES[idx % LOCATION_TYPES.length]!;
        const prof = LOCATION_PROFILES[locationType];
        const baseRate = prof.baseDailyMin + rng() * (prof.baseDailyMax - prof.baseDailyMin);
        return {
            bin_id: idx + 1,
            location_type: locationType,
            base_rate: Number(baseRate.toFixed(2)),
            fill: Math.round(10 + rng() * 50),
        };
    });

    const rows: GeneratedRow[] = [];

    for (let day = 0; day < days; day++) {
        const weekday = day % 7;
        const isWeekend = weekday >= 5 ? 1 : 0;

        for (const bin of bins) {
            const prof = LOCATION_PROFILES[bin.location_type];
            const mult = isWeekend ? prof.weekendMultiplier : 1.0;
            const noise = 1 + gaussian(rng) * 0.16;
            const rawIncrease = Math.max(1, bin.base_rate * mult * Math.max(0.4, noise));
            const dailyIncrease = Number(rawIncrease.toFixed(2));

            const fillBefore = bin.fill;
            const fillAfter = Math.min(100, Math.round(fillBefore + dailyIncrease));

            // Realistic collection: collected if >= threshold or occasionally on scheduled day
            const scheduledCleanup = day % 5 === bin.bin_id % 5 && fillAfter >= 50;
            const collected = fillAfter >= collectThreshold || scheduledCleanup ? 1 : 0;
            const fillNext = collected ? 0 : fillAfter;

            rows.push({
                seed: options.seed,
                day,
                weekday,
                is_weekend: isWeekend,
                bin_id: bin.bin_id,
                location_type: bin.location_type,
                fill_before: fillBefore,
                daily_increase: dailyIncrease,
                fill_after: fillAfter,
                collected,
                fill_next_24h: fillNext,
                data_source: "simulated",
            });

            bin.fill = fillNext;
        }
    }

    return rows;
}

const toCsv = (rows: GeneratedRow[]): string => {
    const headers: (keyof GeneratedRow)[] = [
        "seed",
        "day",
        "weekday",
        "is_weekend",
        "bin_id",
        "location_type",
        "fill_before",
        "daily_increase",
        "fill_after",
        "collected",
        "fill_next_24h",
        "data_source",
    ];
    const lines = [headers.join(",")];
    for (const r of rows) {
        lines.push(headers.map((h) => String(r[h])).join(","));
    }
    return lines.join("\n") + "\n";
};

const isDirectRun = process.argv[1]?.includes("generateData");
if (isDirectRun) {
    const outDir = path.resolve(process.cwd(), "..", "ml", "data");
    fs.mkdirSync(outDir, { recursive: true });

    // Primary multi-month training/time-split history (seed 101, 180 days, 40 bins = 7,200 rows)
    const mainRows = generateHistoryRows({ seed: 101, days: 180, binCount: 40 });
    const mainPath = path.join(outDir, "simulated_history.csv");
    fs.writeFileSync(mainPath, toCsv(mainRows), "utf8");

    // Held-out unseen seeds CSV for out-of-seed generalization testing (seeds 202, 303, 404)
    const testSeeds = [202, 303, 404];
    const unseenRows = testSeeds.flatMap((seed) =>
        generateHistoryRows({ seed, days: 60, binCount: 40 })
    );
    const unseenPath = path.join(outDir, "simulated_unseen_seeds.csv");
    fs.writeFileSync(unseenPath, toCsv(unseenRows), "utf8");

    console.log(`Saved ${mainRows.length} simulated rows -> ${mainPath}`);
    console.log(`Saved ${unseenRows.length} unseen-seed simulated rows -> ${unseenPath}`);
}
