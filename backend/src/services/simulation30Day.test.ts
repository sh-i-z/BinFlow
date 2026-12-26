import { test } from "node:test";
import assert from "node:assert/strict";
import { run30DayComparison, type SimBinInput } from "./simulation30Day";
import { DEFAULT_ROUTING_CONFIG } from "./fleetPlanner";
import { DEFAULT_PRIORITY_THRESHOLDS } from "../utils/binPriority";
import type { Truck } from "../models/Truck";

const makeTruck = (id: number, code: string, capacityKg: number = 1000): Truck => ({
    id,
    truck_code: code,
    capacity_kg: capacityKg,
    depot_latitude: 28.61 + id * 0.004,
    depot_longitude: 77.20 + id * 0.004,
    shift_duration_minutes: 480,
    status: "available",
    created_at: "",
    updated_at: ""
});

const makeBins = (count: number): SimBinInput[] =>
    Array.from({ length: count }, (_, idx) => ({
        id: idx + 1,
        name: `Bin ${idx + 1}`,
        latitude: 28.60 + (idx % 5) * 0.005,
        longitude: 77.19 + Math.floor(idx / 5) * 0.005,
        fill_level: 50,
        max_waste_capacity_kg: 100,
        estimated_waste_kg: 50,
        fill_rate_per_tick: 1 + (idx % 4) * 0.7
    }));

test("run30DayComparison is deterministic for the same inputs", () => {
    const bins = makeBins(15);
    const trucks = [makeTruck(1, "T1"), makeTruck(2, "T2")];

    const a = run30DayComparison(bins, trucks, DEFAULT_ROUTING_CONFIG, DEFAULT_PRIORITY_THRESHOLDS, {
        days: 10,
        seeds: 3
    });
    const b = run30DayComparison(bins, trucks, DEFAULT_ROUTING_CONFIG, DEFAULT_PRIORITY_THRESHOLDS, {
        days: 10,
        seeds: 3
    });

    assert.deepEqual(a.baseline, b.baseline);
    assert.deepEqual(a.binflow, b.binflow);
    assert.equal(a.seed_breakdown.length, 3);
    assert.equal(a.params.days, 10);
});

test("run30DayComparison never mutates input bins and computes total_cost = fuel + truck cost", () => {
    const bins = makeBins(10);
    const snapshot = bins.map((b) => b.fill_level);
    const trucks = [makeTruck(1, "T1", 500)];

    const report = run30DayComparison(bins, trucks, DEFAULT_ROUTING_CONFIG, DEFAULT_PRIORITY_THRESHOLDS, {
        days: 5,
        seeds: 2
    });

    assert.deepEqual(bins.map((b) => b.fill_level), snapshot);
    assert.ok(Math.abs(report.baseline.total_cost - (report.baseline.fuel_cost + report.baseline.truck_cost)) <= 1);
    assert.ok(Math.abs(report.binflow.total_cost - (report.binflow.fuel_cost + report.binflow.truck_cost)) <= 1);
});

test("higher threshold collects fewer bins per day on average", () => {
    const bins = makeBins(20);
    const trucks = [makeTruck(1, "T1"), makeTruck(2, "T2")];

    const lowT = run30DayComparison(
        bins,
        trucks,
        { ...DEFAULT_ROUTING_CONFIG, minCollectFill: 30 },
        DEFAULT_PRIORITY_THRESHOLDS,
        { days: 15, seeds: 3 }
    );
    const highT = run30DayComparison(
        bins,
        trucks,
        { ...DEFAULT_ROUTING_CONFIG, minCollectFill: 80 },
        DEFAULT_PRIORITY_THRESHOLDS,
        { days: 15, seeds: 3 }
    );

    assert.ok(
        highT.binflow.bins_collected < lowT.binflow.bins_collected,
        `expected high threshold (${highT.binflow.bins_collected}) to collect fewer bins than low (${lowT.binflow.bins_collected})`
    );
});

test("every_3_days baseline dispatches fewer trucks/day than daily baseline", () => {
    const bins = makeBins(20);
    const trucks = [makeTruck(1, "T1"), makeTruck(2, "T2")];

    const report = run30DayComparison(bins, trucks, DEFAULT_ROUTING_CONFIG, DEFAULT_PRIORITY_THRESHOLDS, {
        days: 15,
        seeds: 3
    });

    assert.ok(report.every_3_days.trucks_used < report.baseline.trucks_used);
    assert.ok(report.every_3_days.bins_collected < report.baseline.bins_collected);
    assert.equal(typeof report.diff_vs_3day_pct.total_cost, "number");
});

test("custom distanceFn scales total distance and fuel cost proportionally", () => {
    const bins = makeBins(10);
    const trucks = [makeTruck(1, "T1")];

    const straight = run30DayComparison(bins, trucks, DEFAULT_ROUTING_CONFIG, DEFAULT_PRIORITY_THRESHOLDS, {
        days: 5,
        seeds: 2
    });
    const doubleDist = run30DayComparison(
        bins,
        trucks,
        DEFAULT_ROUTING_CONFIG,
        DEFAULT_PRIORITY_THRESHOLDS,
        { days: 5, seeds: 2 },
        (a, b, c, d) => {
            const dx = a - c;
            const dy = b - d;
            return Math.sqrt(dx * dx + dy * dy) * 200;
        }
    );

    assert.ok(doubleDist.baseline.distance_km > straight.baseline.distance_km);
    assert.ok(doubleDist.baseline.fuel_cost > straight.baseline.fuel_cost);
});
