export interface PriorityThresholds {
    lowMax: number;
    mediumMax: number;
    highMax: number;
}

export const DEFAULT_PRIORITY_THRESHOLDS: PriorityThresholds = {
    lowMax: 30,
    mediumMax: 60,
    highMax: 80,
};

export function getBinColor(
    fillLevel: number,
    thresholds: PriorityThresholds = DEFAULT_PRIORITY_THRESHOLDS
): string {
    if (fillLevel <= thresholds.lowMax) return "#5f7f4b";
    if (fillLevel <= thresholds.mediumMax) return "#c9a227";
    if (fillLevel <= thresholds.highMax) return "#c8742a";
    return "#b4402a";
}

export function getPriority(
    fillLevel: number,
    thresholds: PriorityThresholds = DEFAULT_PRIORITY_THRESHOLDS
): "Low" | "Medium" | "High" | "Critical" {
    if (fillLevel > thresholds.highMax) return "Critical";
    if (fillLevel > thresholds.mediumMax) return "High";
    if (fillLevel > thresholds.lowMax) return "Medium";
    return "Low";
}
