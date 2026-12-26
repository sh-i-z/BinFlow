export type BinPriority = "low" | "medium" | "high" | "critical";

export interface PriorityThresholds {
    lowMax: number;
    mediumMax: number;
    highMax: number;
}

export const DEFAULT_PRIORITY_THRESHOLDS: PriorityThresholds = {
    lowMax: 30,
    mediumMax: 60,
    highMax: 80
};

export const getBinPriority = (
    fillLevel: number,
    thresholds: PriorityThresholds = DEFAULT_PRIORITY_THRESHOLDS
): BinPriority => {
    if (fillLevel <= thresholds.lowMax) return "low";
    if (fillLevel <= thresholds.mediumMax) return "medium";
    if (fillLevel <= thresholds.highMax) return "high";
    return "critical";
};
