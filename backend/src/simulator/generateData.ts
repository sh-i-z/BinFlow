import fs from "node:fs";
import path from "node:path";
import {
    assignLocationType,
    computeDailyFillIncrease,
    getIsWeekend,
    LOCATION_PROFILES,
    type LocationType
} from "./fillModel";

export { LOCATION_PROFILES, type LocationType };

const createRng = (seed: number): (() => number) => {
    let t = seed >>> 0;
    return () => {
        t += 0x6d2b79f5;
        let r = Math.imul(t ^ (t >>> 15), 1 | t);
        r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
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
        const binId = idx + 1;
        const locationType = assignLocationType(binId);
        const prof = LOCATION_PROFILES[locationType];
        const baseRate = prof.baseDailyMin + rng() * (prof.baseDailyMax - prof.baseDailyMin);
        return {
            bin_id: binId,
            location_type: locationType,
            base_rate: Number(baseRate.toFixed(2)),
            fill: Math.round(10 + rng() * 50),
        };
    });

    const rows: GeneratedRow[] = [];

    for (let day = 0; day < days; day++) {
        const weekday = day % 7;
        const isWeekend = getIsWeekend(weekday);

        for (const bin of bins) {
            const dailyIncrease = computeDailyFillIncrease(
                bin.base_rate,
                bin.location_type,
                isWeekend,
                rng
            );

            const fillBefore = bin.fill;
            const fillAfter = Math.min(100, Math.round(fillBefore + dailyIncrease));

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

    // Primary training/CV history (seed 101, 180 days, 40 bins = 7,200 rows)
    const mainRows = generateHistoryRows({ seed: 101, days: 180, binCount: 40 });
    const mainPath = path.join(outDir, "simulated_history.csv");
    fs.writeFileSync(mainPath, toCsv(mainRows), "utf8");

    // Held-out VALIDATION seeds (used ONLY to pick overflow probability threshold!)
    const valSeeds = [201, 202, 203, 204, 205];
    const valRows = valSeeds.flatMap((seed) =>
        generateHistoryRows({ seed, days: 45, binCount: 40 })
    );
    const valPath = path.join(outDir, "simulated_val_seeds.csv");
    fs.writeFileSync(valPath, toCsv(valRows), "utf8");

    // Held-out TEST seeds (10 unseen seeds, NEVER used for training or threshold selection!)
    const testSeeds = [301, 302, 303, 304, 305, 306, 307, 308, 309, 310];
    const unseenRows = testSeeds.flatMap((seed) =>
        generateHistoryRows({ seed, days: 45, binCount: 40 })
    );
    const unseenPath = path.join(outDir, "simulated_unseen_seeds.csv");
    fs.writeFileSync(unseenPath, toCsv(unseenRows), "utf8");

    console.log(`Saved ${mainRows.length} simulated train rows -> ${mainPath}`);
    console.log(`Saved ${valRows.length} validation-seed rows -> ${valPath}`);
    console.log(`Saved ${unseenRows.length} unseen test-seed rows (10 seeds) -> ${unseenPath}`);
}
