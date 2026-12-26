import { pool } from "../config/db";
import { getAppConfig } from "./configService";
import {
    getBinCell,
    getHexagonBoundary
} from "../geospatial/h3Converter";
import { getBinPriority } from "../utils/binPriority";

export const getBinsWithH3Cells = async () => {
    const [result, config] = await Promise.all([
        pool.query(
            `SELECT id, name, latitude, longitude, fill_level
             FROM bins
             ORDER BY id ASC`
        ),
        getAppConfig()
    ]);

    const binsWithCells = result.rows.map((bin) => ({
        ...bin,
        id: Number(bin.id),
        latitude: Number(bin.latitude),
        longitude: Number(bin.longitude),
        fill_level: Number(bin.fill_level),
        h3Resolution: config.h3Resolution,
        h3CellId: getBinCell(
            Number(bin.latitude),
            Number(bin.longitude),
            config.h3Resolution
        )
    }));

    return binsWithCells;
};

export const groupBinsByHexagon = async () => {
    const bins = await getBinsWithH3Cells();
    const hexagonMap = new Map<string, typeof bins>();

    for (const bin of bins) {
        const cellId = bin.h3CellId;
        if (!hexagonMap.has(cellId)) {
            hexagonMap.set(cellId, []);
        }
        hexagonMap.get(cellId)!.push(bin);
    }

    return hexagonMap;
};

export const getHexagonStats = async () => {
    const [hexagonMap, config] = await Promise.all([
        groupBinsByHexagon(),
        getAppConfig()
    ]);

    const hexagonStats = [];

    for (const [cellId, bins] of hexagonMap) {
        const totalFill = bins.reduce(
            (sum, bin) => sum + bin.fill_level,
            0
        );
        const averageFill = totalFill / bins.length;

        hexagonStats.push({
            h3CellId: cellId,
            h3Resolution: config.h3Resolution,
            binCount: bins.length,
            averageFill: Number(averageFill.toFixed(2)),
            priority: getBinPriority(averageFill, config.priorityThresholds)
        });
    }

    return hexagonStats;
};

export const getHexagonsWithBoundaries = async () => {
    const stats = await getHexagonStats();

    return stats.map((hexagon) => ({
        ...hexagon,
        boundary: getHexagonBoundary(hexagon.h3CellId)
    }));
};
