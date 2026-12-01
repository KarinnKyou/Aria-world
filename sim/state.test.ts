
import assert from "node:assert/strict";
import { test } from "node:test";

import { actualMinutesFrom, resumedMinutesLeft } from "./state";

test("restore: started two hours ago, planned 20 minutes -> negative left (counts as done), minutes records the real 120", () => {
  const started = 13 * 60 + 18;
  const now = 15 * 60 + 18;
  const left = resumedMinutesLeft(started, 20, now);
  assert.ok(left < 0, `it should be expired, ${left} left`);
  assert.equal(left, -100);
  assert.equal(actualMinutesFrom(started, now), 120, "journal minutes is real elapsed time, not the planned 20");
});

test("restore: 5 minutes in (planned 20) -> 15 left, finishing records 20", () => {
  const started = 13 * 60 + 18;
  const now = started + 5;
  assert.equal(resumedMinutesLeft(started, 20, now), 15);
  assert.equal(actualMinutesFrom(started, now + 15), 20, "finishing normally records 20 (the planned duration)");
});

test("restore: a clock wound back gives no extra time (left never exceeds total)", () => {
  assert.equal(resumedMinutesLeft(100, 20, 50), 20);
  assert.equal(resumedMinutesLeft(100, 20, 100), 20);
});

test("restore: a SLEEP saved across midnight (starts day 0 23:00, restores day 1 07:05) counts as expired", () => {
  const started = 0 * 1440 + 23 * 60;
  const now = 1 * 1440 + 7 * 60 + 5;
  assert.ok(resumedMinutesLeft(started, 480, now) < 0);
});
