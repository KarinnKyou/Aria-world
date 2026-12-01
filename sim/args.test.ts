
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseArgs } from "./args";

test("duration: wall mode without --hours runs until killed, --out batch stays 24", () => {
  assert.equal(parseArgs([]).clock, "wall");
  assert.equal(parseArgs([]).hours, null, "the app path (wall + serve) has no duration cap");
  assert.equal(parseArgs(["--serve"]).hours, null);
  assert.equal(parseArgs(["--now", "13:00"]).hours, null);
  assert.equal(parseArgs(["--out", "batch"]).hours, 24, "batch keeps the old default: exit when done");
  assert.equal(parseArgs(["--hours", "5"]).hours, 5);
  assert.equal(parseArgs(["--hours", "5", "--out", "batch"]).hours, 5);
});

test("duration: multiplier mode keeps the 4 hour default, explicit --hours wins", () => {
  assert.equal(parseArgs(["--speed", "60"]).clock, "fast");
  assert.equal(parseArgs(["--speed", "60"]).hours, 4);
  assert.equal(parseArgs(["--clock", "fast"]).hours, 4);
  assert.equal(parseArgs(["--speed", "60", "--out", "batch"]).hours, 4);
  assert.equal(parseArgs(["--speed", "60", "--hours", "2"]).hours, 2);
});

test("duration: non-positive --hours only errors when given explicitly", () => {
  assert.throws(() => parseArgs(["--hours", "0"]), /--hours must be > 0/);
  assert.throws(() => parseArgs(["--hours", "-3"]), /--hours must be > 0/);
  assert.doesNotThrow(() => parseArgs([]));
});
