import { pool } from "../config/db";
import { calculateDistance } from "../utils/distance";

export interface GeoPoint {
    latitude: number;
    longitude: number;
}

export type DistanceFn = (
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number
) => number;

export interface DistanceMatrixMeta {
    source: "osrm_road" | "mixed" | "straight_line";
    osrm_available: boolean;
    total_pairs: number;
    cached_pairs: number;
    fetched_pairs: number;
    fallback_pairs: number;
    note: string;
}

export interface RoadDistanceProvider {
    distanceFn: DistanceFn;
    meta: DistanceMatrixMeta;
}

const OSRM_BASE = "https://router.project-osrm.org/table/v1/driving";
// Respect public OSRM demo server limits: small batches + short pause + timeout
const BATCH_SIZE = 15;
const REQUEST_TIMEOUT_MS = 6000;
const BATCH_DELAY_MS = 120;

export const coordKey = (lat: number, lon: number): string =>
    `${Number(lat).toFixed(4)},${Number(lon).toFixed(4)}`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const loadCachedPairs = async (keys: string[]): Promise<Map<string, number>> => {
    const map = new Map<string, number>();
    if (keys.length === 0) return map;

    const result = await pool.query<{
        from_key: string;
        to_key: string;
        distance_km: number;
    }>(
        `SELECT from_key, to_key, distance_km
         FROM road_distance_cache
         WHERE from_key = ANY($1::text[])
           AND to_key = ANY($1::text[])
           AND source = 'osrm'`,
        [keys]
    );

    for (const row of result.rows) {
        map.set(`${row.from_key}|${row.to_key}`, Number(row.distance_km));
    }
    return map;
};

const upsertCachedPairs = async (
    entries: { fromKey: string; toKey: string; km: number }[]
): Promise<void> => {
    if (entries.length === 0) return;

    const chunkSize = 250;
    for (let i = 0; i < entries.length; i += chunkSize) {
        const chunk = entries.slice(i, i + chunkSize);
        const placeholders = chunk
            .map((_, idx) => {
                const p = idx * 3;
                return `($${p + 1}, $${p + 2}, $${p + 3}, 'osrm')`;
            })
            .join(", ");
        const values = chunk.flatMap((e) => [e.fromKey, e.toKey, e.km]);

        await pool.query(
            `INSERT INTO road_distance_cache (from_key, to_key, distance_km, source)
             VALUES ${placeholders}
             ON CONFLICT (from_key, to_key)
             DO UPDATE SET distance_km = EXCLUDED.distance_km, source = 'osrm', updated_at = CURRENT_TIMESTAMP`,
            values
        );
    }
};

const fetchOsrmSubMatrix = async (
    sources: { key: string; lat: number; lon: number }[],
    dests: { key: string; lat: number; lon: number }[]
): Promise<{ fromKey: string; toKey: string; km: number }[] | null> => {
    const allPoints = [...sources, ...dests];
    const coords = allPoints.map((p) => `${p.lon},${p.lat}`).join(";");
    const srcIdx = sources.map((_, i) => i).join(";");
    const dstIdx = dests.map((_, i) => sources.length + i).join(";");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
        const url = `${OSRM_BASE}/${coords}?sources=${srcIdx}&destinations=${dstIdx}&annotations=distance`;
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return null;

        const json = (await res.json()) as {
            code?: string;
            distances?: (number | null)[][];
        };
        if (json.code !== "Ok" || !Array.isArray(json.distances)) return null;

        const rows: { fromKey: string; toKey: string; km: number }[] = [];
        for (let i = 0; i < sources.length; i++) {
            const distRow = json.distances[i];
            if (!Array.isArray(distRow)) continue;
            for (let j = 0; j < dests.length; j++) {
                const meters = distRow[j];
                if (typeof meters === "number" && Number.isFinite(meters) && meters >= 0) {
                    rows.push({
                        fromKey: sources[i]!.key,
                        toKey: dests[j]!.key,
                        km: Number((meters / 1000).toFixed(3))
                    });
                }
            }
        }
        return rows;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
};

/**
 * Builds a pairwise road distance lookup backed by PostgreSQL cache + optional OSRM fetch.
 * By default (`fetchMissing = false`), reads cached road distances instantly (<20ms) and
 * falls back to Haversine for uncached pairs so API requests NEVER hang on public OSRM.
 */
export const buildRoadDistanceProvider = async (
    points: GeoPoint[],
    maxBatches: number = 12,
    fetchMissing: boolean = false
): Promise<RoadDistanceProvider> => {
    const uniqueMap = new Map<string, { key: string; lat: number; lon: number }>();
    for (const p of points) {
        const key = coordKey(p.latitude, p.longitude);
        if (!uniqueMap.has(key)) {
            uniqueMap.set(key, { key, lat: Number(p.latitude), lon: Number(p.longitude) });
        }
    }
    const unique = [...uniqueMap.values()];
    const keys = unique.map((u) => u.key);

    const cache = await loadCachedPairs(keys);
    const cachedStartCount = cache.size;

    // Group points into small batches and fetch only uncached source×dest blocks
    const batches: { key: string; lat: number; lon: number }[][] = [];
    for (let i = 0; i < unique.length; i += BATCH_SIZE) {
        batches.push(unique.slice(i, i + BATCH_SIZE));
    }

    let fetchedCount = 0;
    let batchesCalled = 0;
    let osrmFailed = false;
    const toPersist: { fromKey: string; toKey: string; km: number }[] = [];

    for (let si = 0; si < batches.length && fetchMissing && batchesCalled < maxBatches && !osrmFailed; si++) {
        for (let di = 0; di < batches.length && batchesCalled < maxBatches && !osrmFailed; di++) {
            const srcBatch = batches[si]!;
            const dstBatch = batches[di]!;

            let missingAny = false;
            for (const s of srcBatch) {
                for (const d of dstBatch) {
                    if (s.key !== d.key && !cache.has(`${s.key}|${d.key}`)) {
                        missingAny = true;
                        break;
                    }
                }
                if (missingAny) break;
            }
            if (!missingAny) continue;

            if (batchesCalled > 0) await sleep(BATCH_DELAY_MS);
            batchesCalled += 1;

            const fetched = await fetchOsrmSubMatrix(srcBatch, dstBatch);
            if (!fetched) {
                osrmFailed = true;
                break;
            }

            for (const row of fetched) {
                if (row.fromKey !== row.toKey && !cache.has(`${row.fromKey}|${row.toKey}`)) {
                    cache.set(`${row.fromKey}|${row.toKey}`, row.km);
                    toPersist.push(row);
                    fetchedCount += 1;
                }
            }
        }
    }

    if (toPersist.length > 0) {
        try {
            await upsertCachedPairs(toPersist);
        } catch (err) {
            console.error("Failed to persist road distance cache:", err);
        }
    }

    const totalPairs = Math.max(0, unique.length * (unique.length - 1));
    let coveredPairs = 0;
    for (const s of unique) {
        for (const d of unique) {
            if (s.key !== d.key && cache.has(`${s.key}|${d.key}`)) {
                coveredPairs += 1;
            }
        }
    }
    const fallbackPairs = Math.max(0, totalPairs - coveredPairs);

    const source: DistanceMatrixMeta["source"] =
        coveredPairs === 0
            ? "straight_line"
            : fallbackPairs === 0
                ? "osrm_road"
                : "mixed";

    const note =
        source === "osrm_road"
            ? "Using cached/OSRM road distances for all pairs."
            : source === "mixed"
                ? `Using OSRM road distances for ${coveredPairs}/${totalPairs} pairs; ${fallbackPairs} pairs fell back to straight-line distance.`
                : "OSRM road distances unavailable; fell back to straight-line (Haversine) distance.";

    const distanceFn: DistanceFn = (lat1, lon1, lat2, lon2) => {
        const k1 = coordKey(lat1, lon1);
        const k2 = coordKey(lat2, lon2);
        if (k1 === k2) return 0;
        const cached = cache.get(`${k1}|${k2}`);
        if (cached !== undefined) return cached;
        return calculateDistance(lat1, lon1, lat2, lon2);
    };

    return {
        distanceFn,
        meta: {
            source,
            osrm_available: coveredPairs > 0,
            total_pairs: totalPairs,
            cached_pairs: cachedStartCount,
            fetched_pairs: fetchedCount,
            fallback_pairs: fallbackPairs,
            note
        }
    };
};
