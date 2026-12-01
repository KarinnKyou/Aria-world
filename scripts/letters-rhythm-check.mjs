#!/usr/bin/env node

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Mailbox, courierTick, startCourier } = require("../var/sim-build/sim/mail.js");
const { scheduledPickup, splitMinutes, clockLabel } = require("../var/sim-build/sim/letters.js");
const { setCalendarStart, weekdayNameOfDay } = require("../var/sim-build/sim/dates.js");
setCalendarStart(new Date(2026, 10, 23));

const at = (day, hh, mm = 0) => day * 1440 + hh * 60 + mm;
const WEEK_START = at(0, 7);
const WEEK_END = at(8, 0);

const mailbox = new Mailbox();
const events = [];
const stamp = (minute) => {
  const { dayIndex } = splitMinutes(minute);
  return `day ${String(dayIndex).padEnd(2)} ${weekdayNameOfDay(dayIndex).padEnd(9)} ${clockLabel(minute)}`;
};

let readTarget = null;
let reply = null;
let saturdayLetter = null;

const script = [
  { at: at(5, 7), run: () => { readTarget = mailbox.queue("Master", "read on Saturday", at(5, 7)); } },
  { at: at(5, 10), run: () => { mailbox.take(at(5, 10)); } },
  { at: at(5, 11), run: () => { mailbox.read(at(5, 11)); } },
  { at: at(5, 17), run: () => { reply = mailbox.reply(readTarget, at(5, 17), "a reply written on Saturday afternoon"); } },
  { at: at(5, 23, 30), run: () => { saturdayLetter = mailbox.queue("Master", "written on Saturday night", at(5, 23, 30)); } },
];

let courier = startCourier(WEEK_START - 1);
let nextScript = 0;
for (let now = WEEK_START; now < WEEK_END; now += 10 / 60) {
  while (nextScript < script.length && now >= script[nextScript].at) {
    script[nextScript].run();
    nextScript += 1;
  }
  const run = courierTick(mailbox, courier, now);
  courier = run.state;
  for (const letter of run.delivered) events.push({ kind: "delivered", letter: letter.id, at: letter.deliveredAt });
  for (const letter of run.collected) events.push({ kind: "collected", letter: letter.id, at: letter.pickedUpAt });
}

const failures = [];
const sundayEvents = events.filter((event) => weekdayNameOfDay(splitMinutes(event.at).dayIndex) === "Sunday");
if (sundayEvents.length > 0) {
  failures.push(`Sunday has ${sundayEvents.length} delivery/pickup event(s): ${JSON.stringify(sundayEvents)}`);
}
const deliveredEvents = events.filter((event) => event.kind === "delivered");
if (!saturdayLetter || saturdayLetter.deliveredAt !== at(7, 9, 30)) {
  failures.push(`Saturday 23:30 letter should be delivered Monday 09:30, got ${saturdayLetter?.deliveredAt}`);
}
if (!reply || reply.pickedUpAt !== at(7, 16, 30)) {
  failures.push(`Saturday 17:00 reply should be collected Monday 16:30, got ${reply?.pickedUpAt}`);
}
if (scheduledPickup(at(5, 17)) !== at(7, 16, 30)) {
  failures.push(`scheduledPickup(Saturday 17:00) should be Monday 16:30, got ${scheduledPickup(at(5, 17))}`);
}

console.log(`[rhythm] run: ${stamp(WEEK_START)} .. ${stamp(WEEK_END)}`);
console.log("[rhythm] delivery / pickup events:");
for (const event of events) {
  console.log(`  ${stamp(event.at)}  ${event.kind.padEnd(9)} ${event.letter}`);
}
console.log(`[rhythm] Sunday events: ${sundayEvents.length} (expected 0)`);
console.log(`[rhythm] delivery events: ${deliveredEvents.length}, collection events: ${events.length - deliveredEvents.length}`);
console.log(`[rhythm] Saturday 23:30 letter -> ${stamp(saturdayLetter.deliveredAt)}`);
console.log(`[rhythm] Saturday 17:00 reply  -> ${stamp(reply.pickedUpAt)}`);

if (failures.length > 0) {
  console.log(`[rhythm] FAILED with ${failures.length} problem(s):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log("[rhythm] OK: nothing comes or goes on Sunday; Saturday letters wait for Monday");
