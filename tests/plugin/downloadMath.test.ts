import assert from "node:assert/strict";
import { test } from "node:test";

import { addSample, formatBytes, formatDuration, nextRoundRobin, secondsLeft, SPEED_WINDOW_MS, speedOf } from "../../plugin/utils/downloadMath";

test("speed follows only the last ten seconds", () => {
    let samples = addSample([], 1_000_000, 0);
    samples = addSample(samples, 1_000_000, 1_000);
    assert.equal(speedOf(samples, 2_000), 1_000_000);
    // An old burst drops out of the window
    samples = addSample(samples, 500_000, SPEED_WINDOW_MS + 5_000);
    assert.deepEqual(samples.map(s => s.bytes), [500_000]);
    assert.equal(speedOf(samples, SPEED_WINDOW_MS + 5_000), 500_000);
    assert.equal(speedOf(samples, SPEED_WINDOW_MS * 3), 0);
});

test("time left needs a known speed", () => {
    assert.equal(secondsLeft(10_000, 1_000), 10);
    assert.equal(secondsLeft(10_000, 0), null);
    assert.equal(secondsLeft(0, 0), 0);
});

test("sizes and durations read like people write them", () => {
    assert.equal(formatBytes(0), "0 B");
    assert.equal(formatBytes(1536), "1.5 KB");
    assert.equal(formatBytes(212 * 1024 * 1024), "212 MB");
    assert.equal(formatBytes(1.25 * 1024 ** 3), "1.3 GB");
    assert.equal(formatDuration(0.2), "1 s");
    assert.equal(formatDuration(45), "45 s");
    assert.equal(formatDuration(190), "3 min");
    assert.equal(formatDuration(3720), "1 h 2 min");
    assert.equal(formatDuration(7200), "2 h");
});

test("jobs take turns for download slots", () => {
    const work = [true, false, true];
    assert.equal(nextRoundRobin(3, 0, i => work[i]), 2);
    assert.equal(nextRoundRobin(3, 2, i => work[i]), 0);
    assert.equal(nextRoundRobin(3, 0, () => false), -1);
    assert.equal(nextRoundRobin(0, 0, () => true), -1);
});
