import test from "node:test";
import assert from "node:assert/strict";
import { computeFleetRequirement } from "./fleetRequirement";
import { MAX_FLEET_SIZE } from "./truckService";

test("MAX_FLEET_SIZE is strictly enforced at 10", () => {
    assert.equal(MAX_FLEET_SIZE, 10);
});

test("3 trucks required, 5 available -> sufficient with 2 standby", () => {
    const trucks = Array.from({ length: 5 }, (_, i) => ({
        id: i + 1,
        capacity_kg: 1000,
        shift_duration_minutes: 480,
        status: "active",
        assigned_bins: i < 3 ? [{ id: i + 1 }] : [],
    }));
    const bins = Array.from({ length: 30 }, (_, i) => ({
        id: i + 1,
        fill_level: 85,
        estimated_waste_kg: 80,
    }));

    const req = computeFleetRequirement({
        registeredTrucks: trucks,
        demandBins: bins,
        unassignedBinsCount: 0,
        minCollectFill: 60,
        criticalThreshold: 80,
    });

    assert.equal(req.status, "sufficient");
    assert.equal(req.required_trucks, 3);
    assert.equal(req.available_trucks, 5);
    assert.equal(req.standby_trucks, 2);
    assert.equal(req.shortage_trucks, 0);
});

test("unassigned demand exceeding capacity -> insufficient with shortage reported", () => {
    const trucks = Array.from({ length: 4 }, (_, i) => ({
        id: i + 1,
        capacity_kg: 1000,
        shift_duration_minutes: 480,
        status: "active",
        assigned_bins: [{ id: i + 1 }],
    }));
    const bins = Array.from({ length: 60 }, (_, i) => ({
        id: i + 1,
        fill_level: 90,
        estimated_waste_kg: 100,
    }));

    const req = computeFleetRequirement({
        registeredTrucks: trucks,
        demandBins: bins,
        unassignedBinsCount: 20,
        minCollectFill: 60,
        criticalThreshold: 80,
    });

    assert.equal(req.status, "insufficient");
    assert.equal(req.required_trucks, 6);
    assert.equal(req.available_trucks, 4);
    assert.equal(req.shortage_trucks, 2);
});

test("maintenance trucks are excluded from available capacity and explained", () => {
    const trucks = [
        { id: 1, capacity_kg: 1000, shift_duration_minutes: 480, status: "active", assigned_bins: [{ id: 1 }] },
        { id: 2, capacity_kg: 1000, shift_duration_minutes: 480, status: "maintenance", assigned_bins: [] },
    ];
    const bins = [{ id: 1, fill_level: 90, estimated_waste_kg: 200 }];

    const req = computeFleetRequirement({
        registeredTrucks: trucks,
        demandBins: bins,
        unassignedBinsCount: 0,
        minCollectFill: 60,
        criticalThreshold: 80,
    });

    assert.equal(req.available_trucks, 1);
    assert.equal(req.maintenance_trucks, 1);
    assert.equal(req.status, "fully_utilised");
    assert.ok(req.reasons.some((r) => r.toLowerCase().includes("maintenance")));
});

test("excess fleet reports remaining standby trucks clearly", () => {
    const trucks = Array.from({ length: 7 }, (_, i) => ({
        id: i + 1,
        capacity_kg: 1000,
        shift_duration_minutes: 480,
        status: "active",
        assigned_bins: i < 2 ? [{ id: i + 1 }] : [],
    }));
    const bins = Array.from({ length: 10 }, (_, i) => ({
        id: i + 1,
        fill_level: 75,
        estimated_waste_kg: 60,
    }));

    const req = computeFleetRequirement({
        registeredTrucks: trucks,
        demandBins: bins,
        unassignedBinsCount: 0,
        minCollectFill: 60,
        criticalThreshold: 80,
    });

    assert.equal(req.status, "excess");
    assert.equal(req.standby_trucks, 5);
});
