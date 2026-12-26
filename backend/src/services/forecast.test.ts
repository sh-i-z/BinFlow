import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateRate, predictFill, shouldCollect } from "./forecast.js";

test("rate ignores collection drops", () => {
    const rate = estimateRate([
        { hour: 0, fill: 20 },
        { hour: 10, fill: 40 },
        { hour: 20, fill: 0 },
        { hour: 30, fill: 20 },
    ]);
    assert.equal(rate, 2);
});

test("rate ignores pairs where previous reading is already 100", () => {
    const rate = estimateRate([
        { hour: 0, fill: 40 },
        { hour: 10, fill: 100 },
        { hour: 20, fill: 100 },
        { hour: 30, fill: 100 },
    ]);
    // Only (0->10, +60 in 10h) counts; saturated 100->100 pairs are ignored
    assert.equal(rate, 6);
});

test("rate returns 0 when all pairs are saturated at 100", () => {
    const rate = estimateRate([
        { hour: 0, fill: 100 },
        { hour: 12, fill: 100 },
    ]);
    assert.equal(rate, 0);
});

test("predictFill computes linear projection", () => {
    assert.equal(predictFill(40, 2, 12), 64);
});

test("collects only bins that would overflow", () => {
    assert.equal(shouldCollect(75, 35 / 24, 24), true);
    assert.equal(shouldCollect(55, 50 / 24, 24), true);
    assert.equal(shouldCollect(70, 10 / 24, 24), false);
});
