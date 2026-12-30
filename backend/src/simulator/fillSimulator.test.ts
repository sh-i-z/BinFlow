import { test } from "node:test";
import assert from "node:assert/strict";
import { computeEffectiveTickRate } from "./fillModel";
import {
    advanceBinFill,
    computeVariedRate,
    DEFAULT_MAX_FILL_RATE,
    DEFAULT_MIN_FILL_RATE,
    DEFAULT_RESET_MAX_FILL,
    pickBinFillRate,
    pickResetFillLevel,
    simulateBinFill,
    simulateFillLevel
} from "./fillSimulator";

test("increases fill level correctly", () => {
    assert.equal(simulateFillLevel(20, 5), 25);
});

test("does not exceed 100 percent", () => {
    assert.equal(simulateFillLevel(90, 15), 100);
});

test("keeps full bins at 100 percent", () => {
    assert.equal(simulateFillLevel(100, 5), 100);
});

test("handles zero waste generation", () => {
    assert.equal(simulateFillLevel(40, 0), 40);
});

test("pickBinFillRate stays within bounds and defaults are gradual", () => {
    assert.equal(pickBinFillRate(1, 5, () => 0), 1);
    assert.equal(pickBinFillRate(1, 5, () => 1), 5);
    assert.equal(pickBinFillRate(1, 5, () => 0.5), 3);
    assert.ok(DEFAULT_MIN_FILL_RATE >= 0.1 && DEFAULT_MAX_FILL_RATE <= 0.6);
});

test("computeVariedRate applies +/- jitter around base rate and never goes negative", () => {
    assert.ok(Math.abs(computeVariedRate(2, 0.5, () => 0) - 1.5) < 1e-9);
    assert.ok(Math.abs(computeVariedRate(2, 0.5, () => 1) - 2.5) < 1e-9);
    assert.equal(computeVariedRate(0.2, 1.0, () => 0), 0);
    assert.equal(computeVariedRate(0, 1.0, () => 1), 0);
});

test("simulateBinFill rounds and clamps between 0 and 100", () => {
    assert.equal(simulateBinFill(50, 2.4, 0.6, () => 1), 53);
    assert.equal(simulateBinFill(99, 2.0, 0.5, () => 1), 100);
});

test("pickResetFillLevel stays in [min, max] and default reset stays below critical", () => {
    assert.equal(pickResetFillLevel(10, 90, () => 0), 10);
    assert.equal(pickResetFillLevel(10, 90, () => 0.9999), 90);
    assert.ok(DEFAULT_RESET_MAX_FILL < 80);
    assert.ok(pickResetFillLevel() < 80);
});

test("advanceBinFill accumulates sub-1% rates gradually across ticks without jumping to 80% quickly", () => {
    let fill = 0;
    let carry = 0;
    // Simulate 30 ticks (~3.5 min at 7s/tick) at average 0.30%/tick with deterministic midpoint RNG
    for (let i = 0; i < 30; i++) {
        const res = advanceBinFill(fill, carry, 0.3, 0.06, () => 0.5);
        fill = res.fillLevel;
        carry = res.remainder;
    }
    assert.equal(fill, 9);
    assert.ok(carry < 1);
    assert.ok(fill < 80);
});

test("advanceBinFill resets remainder when capped at 100", () => {
    const res = advanceBinFill(99, 0.8, 0.4, 0, () => 0.5);
    assert.equal(res.fillLevel, 100);
    assert.equal(res.remainder, 0);
});

test("computeEffectiveTickRate varies by waste type, capacity, and location/weekend", () => {
    const organicSmall = computeEffectiveTickRate(0.3, {
        binId: 4, // market
        locationType: "market",
        isWeekend: 1,
        wasteType: "organic",
        capacityKg: 100
    });
    const recyclableLarge = computeEffectiveTickRate(0.3, {
        binId: 3, // park
        locationType: "park",
        isWeekend: 0,
        wasteType: "recyclable",
        capacityKg: 200
    });
    assert.ok(organicSmall > recyclableLarge);
});
