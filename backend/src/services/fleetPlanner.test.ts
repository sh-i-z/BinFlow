import { test } from "node:test";
import assert from "node:assert/strict";
import {
    buildOptimizationReport,
    DEFAULT_ROUTING_CONFIG,
    planFleet,
    type PlannerBin
} from "./fleetPlanner";
import { DEFAULT_PRIORITY_THRESHOLDS } from "../utils/binPriority";
import type { Truck } from "../models/Truck";

const makeTruck = (id: number, code: string, capacityKg: number, status: Truck["status"] = "available"): Truck => ({
    id,
    truck_code: code,
    capacity_kg: capacityKg,
    depot_latitude: 28.61 + id * 0.005,
    depot_longitude: 77.20 + id * 0.005,
    shift_duration_minutes: 480,
    status,
    created_at: "",
    updated_at: ""
});

const makeBins = (count: number, fillLevel: number = 90): PlannerBin[] =>
    Array.from({ length: count }, (_, idx) => ({
        id: idx + 1,
        name: `Bin ${idx + 1}`,
        latitude: 28.60 + (idx % 5) * 0.006,
        longitude: 77.19 + Math.floor(idx / 5) * 0.006,
        fill_level: fillLevel,
        max_waste_capacity_kg: 100,
        estimated_waste_kg: fillLevel
    }));

test("never assigns the same bin to two trucks or two rounds", () => {
    const bins = makeBins(12, 90); // 12 * 90 kg = 1080 kg total
    const trucks = [makeTruck(1, "T1", 300), makeTruck(2, "T2", 300), makeTruck(3, "T3", 300)];

    const result = planFleet(bins, trucks, DEFAULT_ROUTING_CONFIG, DEFAULT_PRIORITY_THRESHOLDS, "binflow");
    const seen = new Set<number>();

    for (const round of result.rounds) {
        assert.ok(round.load_kg <= round.capacity_kg, `round ${round.id} exceeded capacity`);
        for (const stop of round.stops) {
            assert.equal(seen.has(stop.id), false, `duplicate assignment for bin ${stop.id}`);
            seen.add(stop.id);
        }
    }

    assert.equal(seen.size, bins.length);
});

test("respects truck capacity and returns full truck to depot while spilling to another truck", () => {
    const bins = makeBins(6, 100); // 600 kg total
    const trucks = [makeTruck(1, "T1", 250), makeTruck(2, "T2", 250), makeTruck(3, "T3", 250)];

    const result = planFleet(bins, trucks, DEFAULT_ROUTING_CONFIG, DEFAULT_PRIORITY_THRESHOLDS, "binflow");

    for (const round of result.rounds) {
        assert.ok(round.load_kg <= 250);
        // Normalized points start and end at depot
        assert.deepEqual(round.points[0], round.points[round.points.length - 1]);
    }

    const usedTrucks = result.trucks.filter((t) => t.assigned_bins.length > 0);
    assert.ok(usedTrucks.length >= 1, "expected at least one truck to handle the load");
    // Single-truck-first rule: Truck 1 takes multiple rounds up to its shift limit before Truck 2 is dispatched
    const truck1 = result.trucks.find((t) => t.truck_code === "T1")!;
    assert.equal(truck1.assigned_bins.length, 6);
    assert.ok(truck1.rounds.length >= 2, "expected Truck 1 to run multiple rounds before dispatching Truck 2");
});

test("excludes maintenance trucks from route assignment", () => {
    const bins = makeBins(4, 90);
    const trucks = [
        makeTruck(1, "T1", 500, "maintenance"),
        makeTruck(2, "T2", 500, "available")
    ];

    const result = planFleet(bins, trucks, DEFAULT_ROUTING_CONFIG, DEFAULT_PRIORITY_THRESHOLDS, "binflow");
    const maint = result.trucks.find((t) => t.truck_code === "T1")!;
    const avail = result.trucks.find((t) => t.truck_code === "T2")!;

    assert.equal(maint.assigned_bins.length, 0);
    assert.equal(avail.assigned_bins.length, 4);
});

test("buildOptimizationReport returns live metrics including fuel cost", () => {
    const bins = [
        ...makeBins(6, 90),
        { id: 99, name: "Low Bin", latitude: 28.615, longitude: 77.21, fill_level: 25, max_waste_capacity_kg: 100, estimated_waste_kg: 25 }
    ];
    const trucks = [makeTruck(1, "T1", 500), makeTruck(2, "T2", 500)];

    const report = buildOptimizationReport(bins, trucks, DEFAULT_ROUTING_CONFIG, DEFAULT_PRIORITY_THRESHOLDS);
    assert.ok(report.binflow.fuel_cost >= 0);
    assert.ok(report.baseline.fuel_cost >= 0);
    assert.equal(report.trucks.length, 2);
    assert.equal(report.binflow.bins_collected, 6); // skips 25% low bin
    assert.equal(report.baseline.bins_collected, 7); // baseline visits all >0% bins
});

test("baseline spills to remaining trucks after Truck 1 reaches its shift limit", () => {
    const bins = makeBins(10, 100);
    const shortShiftTrucks = [
        { ...makeTruck(1, "T1", 200), shift_duration_minutes: 30 },
        { ...makeTruck(2, "T2", 200), shift_duration_minutes: 120 },
        { ...makeTruck(3, "T3", 200), shift_duration_minutes: 120 }
    ];

    const result = planFleet(bins, shortShiftTrucks, DEFAULT_ROUTING_CONFIG, DEFAULT_PRIORITY_THRESHOLDS, "baseline");
    const used = result.trucks.filter((t) => t.assigned_bins.length > 0);
    assert.ok(used.length >= 2, `expected baseline to spill to next truck, got ${used.length}`);
});
