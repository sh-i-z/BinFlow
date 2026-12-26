import { test } from "node:test";
import assert from "node:assert/strict";
import {
    computeVariedRate,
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

test("pickBinFillRate stays within bounds", () => {
    assert.equal(pickBinFillRate(1, 5, () => 0), 1);
    assert.equal(pickBinFillRate(1, 5, () => 1), 5);
    assert.equal(pickBinFillRate(1, 5, () => 0.5), 3);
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

test("pickResetFillLevel stays in [min, max]", () => {
    assert.equal(pickResetFillLevel(10, 90, () => 0), 10);
    assert.equal(pickResetFillLevel(10, 90, () => 0.9999), 90);
});
