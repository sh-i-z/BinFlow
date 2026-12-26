import { pool } from "../config/db";
import { getAppConfig } from "./configService";
import { MinHeap } from "../utils/MinHeap";
import { getBinPriority } from "../utils/binPriority";
import {
    compareDispatchBins,
    type DispatchBin
} from "../utils/dispatchComparator";

export const getDispatchQueue = async (limit?: number) => {
    const [result, config] = await Promise.all([
        pool.query(`SELECT id, name, fill_level FROM bins`),
        getAppConfig()
    ]);

    const heap = new MinHeap<DispatchBin>(compareDispatchBins);

    for (const bin of result.rows) {
        const fill = Number(bin.fill_level);
        const dispatchBin: DispatchBin = {
            id: Number(bin.id),
            name: String(bin.name),
            fill_level: fill,
            priority: getBinPriority(fill, config.priorityThresholds)
        };

        heap.insert(dispatchBin);
    }

    const dispatchQueue: DispatchBin[] = [];

    while (
        !heap.isEmpty() &&
        (limit === undefined || dispatchQueue.length < limit)
    ) {
        dispatchQueue.push(heap.extractMin()!);
    }

    return dispatchQueue;
};
