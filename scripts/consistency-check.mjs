#!/usr/bin/env node

const argv = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : fallback;
};
const base = arg("--base", "http://127.0.0.1:4174");
const watch = argv.includes("--watch");

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const failures = [];
const fail = (message) => {
  failures.push(message);
  console.error(`[fail] ${message}`);
};
const ok = (message) => console.log(`[ok]   ${message}`);

async function json(path, init) {
  const response = await fetch(`${base}${path}`, { cache: "no-store", ...init });
  if (!response.ok) throw new Error(`${path} -> ${response.status}`);
  return response.json();
}

const hhmm = (minute) => {
  const total = ((Math.floor(minute) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

const state = await json("/state");
const letters = await json("/letters");

const headerWeekday = String(state.today ?? "").split(",")[0]?.trim();
if (headerWeekday !== letters.now.weekday) {
  fail(`/state.today weekday "${headerWeekday}" != /letters.now.weekday "${letters.now.weekday}"`);
} else {
  ok(`weekday agrees at the same instant: ${headerWeekday} (day=${letters.now.day} ${letters.now.time})`);
}

const next = letters.nextDelivery;
const labelWeekday = String(next.label ?? "").split(",")[0]?.trim();
const nowIndex = WEEKDAYS.indexOf(letters.now.weekday);
if (nowIndex < 0) {
  fail(`unrecognized current weekday name "${letters.now.weekday}"`);
} else {
  const expected = WEEKDAYS[(((nowIndex + (next.day - letters.now.day)) % 7) + 7) % 7];
  if (labelWeekday !== expected) {
    fail(`nextDelivery.label weekday "${labelWeekday}" != the date-derived "${expected}" (day ${next.day})`);
  } else {
    ok(`next delivery label matches: ${next.label} (day ${next.day} = ${expected})`);
  }
}

if (watch) {
  console.log("[watch] waiting for an in-progress action...");
  let ghost = null;
  const deadline = Date.now() + 5 * 60 * 1000;
  while (Date.now() < deadline && !ghost) {
    const live = await json("/state");
    if (live.activity && typeof live.activity.startMinute === "number") {
      ghost = { verb: live.activity.verb, target: live.activity.target, time: hhmm(live.activity.startMinute) };
      console.log(`[watch] in progress: ${ghost.time} ${ghost.verb} ${ghost.target}`);
    } else {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  if (!ghost) {
    fail("no in-progress action appeared");
  } else {
    let rowTime = null;
    while (Date.now() < deadline && rowTime === null) {
      const rows = await json("/journal");
      const match = rows.find((row) => row.time === ghost.time && row.sentence.includes(ghost.verb.toLowerCase()));
      if (match) rowTime = match.time;
      else await new Promise((resolve) => setTimeout(resolve, 300));
    }
    if (rowTime === null) {
      fail(`${ghost.verb} never became a journal row`);
    } else if (rowTime !== ghost.time) {
      fail(`ghost row time ${ghost.time} != journal row time ${rowTime}`);
    } else {
      ok(`ghost row time matches journal row: ${ghost.time} (${ghost.verb})`);
    }
  }
}

if (failures.length > 0) {
  console.error(`[consistency] FAILED with ${failures.length} problem(s)`);
  process.exit(1);
}
console.log("[consistency] OK");
