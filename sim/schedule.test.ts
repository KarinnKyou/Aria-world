
import assert from "node:assert/strict";
import { test } from "node:test";

import { DELIVERY_MINUTE } from "./letters";
import {
  CHECK_MAIL_MINUTE,
  DAY_END_MINUTE,
  DAY_START_MINUTE,
  minutesUntilWake,
  phaseAt,
  SLEEP_NODE_MINUTE,
} from "./schedule";

test("schedule: up at 07:00, asleep at 23:00", () => {
  assert.equal(DAY_START_MINUTE, 7 * 60, "wake at 07:00");
  assert.equal(SLEEP_NODE_MINUTE, 23 * 60, "sleep at 23:00");
  assert.equal(DAY_END_MINUTE, 24 * 60);
});

test("phases: 06:59 asleep, 07:00 awake, 22:59 still awake, 23:00 due for bed", () => {
  assert.equal(phaseAt(6 * 60 + 59).id, "night");
  assert.equal(phaseAt(DAY_START_MINUTE).id, "early");
  assert.equal(phaseAt(22 * 60 + 59).id, "evening");
  assert.equal(phaseAt(SLEEP_NODE_MINUTE).id, "night");
  assert.equal(phaseAt(0).id, "night");
});

test("sleep length: until the next 07:00, so she never oversleeps", () => {
  assert.equal(minutesUntilWake(SLEEP_NODE_MINUTE), 8 * 60, "23:00 sleep -> 07:00 wake");
  assert.equal(minutesUntilWake(23 * 60 + 50), 7 * 60 + 10);
  assert.equal(minutesUntilWake(0), 7 * 60);
  assert.equal(minutesUntilWake(6 * 60 + 59), 1);
});

test("the mail check slot is after delivery and after waking (changing either constant turns it red)", () => {
  assert.equal(DELIVERY_MINUTE, 9 * 60 + 30, "delivery 09:30");
  assert.equal(CHECK_MAIL_MINUTE, 9 * 60 + 45, "mail check 09:45");
  assert.ok(CHECK_MAIL_MINUTE > DELIVERY_MINUTE, "checkMailMinute > deliveryMinute");
  assert.ok(CHECK_MAIL_MINUTE > DAY_START_MINUTE, "checkMailMinute > wakeMinute");
  assert.equal(phaseAt(CHECK_MAIL_MINUTE).id, "late-morning");
});
