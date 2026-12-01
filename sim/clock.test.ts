import assert from "node:assert/strict";
import { test } from "node:test";

import { Clock, TICK_SECONDS, formatStamp, speedToWaitPerTickMs } from "./clock";

test("multiplier math: 1x is 10s per tick, 60x is 166ms per tick", () => {
  assert.equal(speedToWaitPerTickMs(1), TICK_SECONDS * 1000);
  assert.equal(speedToWaitPerTickMs(60), Math.round((TICK_SECONDS * 1000) / 60));
  assert.equal(speedToWaitPerTickMs(600), Math.round((TICK_SECONDS * 1000) / 600));
});

test("multiplier must be positive", () => {
  assert.throws(() => speedToWaitPerTickMs(0), /speed must be a positive number/);
  assert.throws(() => speedToWaitPerTickMs(-5), /speed must be a positive number/);
  assert.throws(() => speedToWaitPerTickMs(Number.NaN), /speed must be a positive number/);
});

test("game time is decided by tick alone, independent of the multiplier", () => {
  const fast = new Clock({ startMinute: 420, waitPerTickMs: speedToWaitPerTickMs(60) });
  const slow = new Clock({ startMinute: 420, waitPerTickMs: speedToWaitPerTickMs(1) });
  for (let i = 0; i < 30; i += 1) {
    assert.equal(fast.gameSeconds(), slow.gameSeconds());
    assert.equal(fast.stamp(), slow.stamp());
    fast.advance();
    slow.advance();
  }
  assert.equal(fast.gameSeconds(), 420 * 60 + 30 * TICK_SECONDS);
});

test("timestamp format and origin", () => {
  const clock = new Clock({ startMinute: 420, waitPerTickMs: 0 });
  assert.equal(clock.stamp(), "07:00:00");
  clock.advance();
  assert.equal(clock.stamp(), "07:00:10");
  assert.equal(formatStamp(7 * 3600 + 5 * 60 + 3), "07:05:03");
  assert.equal(clock.gameMinute(), 420 + TICK_SECONDS / 60);
});
