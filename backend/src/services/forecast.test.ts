import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateRate, shouldCollect } from "./forecast.js";

test("rate ignores collection drops", () => {
    const rate = estimateRate([
        { hour: 0, fill: 20 },
        { hour: 10, fill: 40 },
        { hour: 20, fill: 0 },
        { hour: 30, fill: 20 },
    ]);
    assert.equal(rate, 2);
});

test("collects only bins that would overflow", () => {
    assert.equal(shouldCollect(75, 35 / 24, 24), true);
    assert.equal(shouldCollect(55, 50 / 24, 24), true);
    assert.equal(shouldCollect(70, 10 / 24, 24), false);
});