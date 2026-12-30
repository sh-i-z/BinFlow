import type { PriorityThresholds } from "../utils/priority";

export interface SimulationConfig {
    intervalMs: number;
    refreshMs: number;
    defaultSpeed: number;
    speeds: number[];
    minRate: number;
    maxRate: number;
    jitter: number;
    truckSpeedMps: number;
    dwellMs: number;
    resetMinFill: number;
    resetMaxFill: number;
}

export interface RoutingConfig {
    minCollectFill: number;
    criticalFill: number;
    overflowFill: number;
    overflowProbThreshold?: number;
    retrainMaeThreshold?: number;
    averageSpeedKmh: number;
    serviceMinutesPerStop: number;
    fuelLitresPerKm: number;
    fuelCostPerLitre: number;
    truckCostPerDay: number;
    shiftStartHour: number;
}

export interface AppConfig {
    h3Resolution: number;
    priorityThresholds: PriorityThresholds;
    simulation: SimulationConfig;
    routing: RoutingConfig;
}

export interface SimulationStatus {
    running: boolean;
    speed: number;
    allowedSpeeds: number[];
    intervalMs: number;
    effectiveIntervalMs: number;
    tickCount: number;
    lastTickAt: string | null;
    minRate: number;
    maxRate: number;
    jitter: number;
}
