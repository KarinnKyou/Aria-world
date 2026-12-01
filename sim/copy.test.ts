import assert from "node:assert/strict";
import { test } from "node:test";

import { SUBTITLE } from "../src/ui/copy";

test("final subtitle: house twice, ends on one resident, no her / world", () => {
  assert.equal(SUBTITLE, "a house, and in the house, one resident");
  assert.equal((SUBTITLE.match(/house/g) ?? []).length, 2, "house must appear twice");
  assert.equal(SUBTITLE.endsWith("one resident"), true, "must end on one resident");
  assert.equal(/\bher\b/i.test(SUBTITLE), false, "her must not appear again");
  assert.equal(/world/i.test(SUBTITLE), false, "world must not appear (it would repeat the title)");
  assert.equal(SUBTITLE, SUBTITLE.toLowerCase(), "all lowercase");
  assert.equal(SUBTITLE.endsWith("."), false, "no trailing period");
  assert.equal(SUBTITLE.length, 39, "39 characters");
});
