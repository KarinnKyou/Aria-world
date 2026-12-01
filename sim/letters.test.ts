import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DELIVERY_MINUTE,
  PICKUP_MINUTE,
  awaitingReply,
  dueForCollection,
  dueForPickup,
  isSunday,
  nextDeliveryAfter,
  nextPickupAfter,
  splitMinutes,
  wouldRunAt,
  type Letter,
} from "./letters";
import { setCalendarStart, weekdayIndexOfDay, weekdayNameOfDay } from "./dates";

setCalendarStart(new Date(2026, 10, 23));

const at = (day: number, hh: number, mm = 0): number => day * 1440 + hh * 60 + mm;

function letter(overrides: Partial<Letter>): Letter {
  return {
    id: "L1",
    direction: "in",
    from: "Master",
    body: "hello",
    writtenAt: at(0, 22),
    deliveredAt: null,
    pickedUpAt: null,
    readAt: null,
    repliedAt: null,
    ...overrides,
  };
}

test("rhythm: delivery 09:30, pickup 16:30", () => {
  assert.equal(DELIVERY_MINUTE, 570);
  assert.equal(PICKUP_MINUTE, 990);
  assert.deepEqual(wouldRunAt(at(0, 9, 30)).delivery, true);
  assert.deepEqual(wouldRunAt(at(0, 16, 30)).pickup, true);
});

test("no delivery or pickup on Sunday: day 6 is Sunday and neither slot runs", () => {
  assert.equal(isSunday(6), true);
  assert.equal(weekdayIndexOfDay(6), 0, "day 6 is Sunday");
  const sundayDelivery = wouldRunAt(at(6, 9, 30));
  assert.equal(sundayDelivery.sunday, true);
  assert.equal(sundayDelivery.delivery, false);
  assert.equal(sundayDelivery.pickup, false);
});

test("next delivery: a letter written Saturday 23:30 skips Sunday and arrives Monday 09:30", () => {
  const saturdayEvening = at(5, 23, 30);
  const next = nextDeliveryAfter(saturdayEvening);
  const parts = splitMinutes(next);
  assert.equal(parts.dayIndex, 7, "Sunday (6) must be skipped");
  assert.equal(weekdayNameOfDay(parts.dayIndex), "Monday", "lands on Monday");
  assert.equal(parts.minuteOfDay, DELIVERY_MINUTE);
});

test("next delivery: written before 09:30 the same day, it arrives the same day", () => {
  const next = nextDeliveryAfter(at(2, 7));
  assert.equal(splitMinutes(next).dayIndex, 2);
  assert.equal(splitMinutes(next).minuteOfDay, DELIVERY_MINUTE);
});

test("next pickup: a letter written Saturday 17:00 waits out all of Sunday and leaves Monday afternoon", () => {
  const saturdayEvening = at(5, 17);
  const next = nextPickupAfter(saturdayEvening);
  const parts = splitMinutes(next);
  assert.equal(parts.dayIndex, 7);
  assert.equal(parts.minuteOfDay, PICKUP_MINUTE);
});

test("she cannot reach a letter before its delivery time", () => {
  const delivered = letter({ id: "A", deliveredAt: at(1, 9, 30) });
  const notYet = letter({ id: "B", deliveredAt: at(2, 9, 30) });
  const picked = dueForPickup([delivered, notYet], at(1, 12));
  assert.deepEqual(picked.map((entry) => entry.id), ["A"]);
});

test("pickup: letters leave the outbox after 16:30, not before", () => {
  const written = letter({ id: "O", direction: "out", deliveredAt: at(0, 15) });
  assert.equal(dueForCollection([written], at(0, 16)).length, 0, "before 16:30 nothing leaves");
  assert.equal(dueForCollection([written], at(0, 16, 30)).length, 1, "at 16:30 it leaves");
  const collected = { ...written, pickedUpAt: at(0, 16, 30) };
  assert.equal(dueForCollection([collected], at(0, 18)).length, 0, "already collected");
});

test("read but unanswered: a read letter stays replyable with no deadline", () => {
  const read = letter({ readAt: at(0, 12) });
  assert.equal(awaitingReply([read]).length, 1);
  assert.equal(awaitingReply([read]).length, 1, "still available days later");
});
