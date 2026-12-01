#!/usr/bin/env node

import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { findBannedIn, findNotificationIn } = require("../var/sim-build/sim/banned.js");
const { composeDecideMessages } = require("../var/sim-build/sim/decide.js");
const { composeDiaryMessages } = require("../var/sim-build/sim/diary.js");
const { composeWriteMessages, mailOptions, Mailbox } = require("../var/sim-build/sim/mail.js");
const { WORLD } = require("../var/sim-build/src/world/world-data.js");
const { INITIAL_NEEDS } = require("../var/sim-build/sim/needs.js");
const { availableActions } = require("../var/sim-build/sim/actions.js");

const failures = [];

function check(label, text) {
  const hits = findBannedIn([text]);
  if (hits.length > 0) failures.push(`${label}: ${hits.join(", ")}`);
  const notified = findNotificationIn([text]);
  if (notified.length > 0) failures.push(`${label}: notification ${notified.join(", ")}`);
}

function checkUserText(label, text) {
  const notified = findNotificationIn([text]);
  if (notified.length > 0) failures.push(`${label}: notification ${notified.join(", ")}`);
}

{
  const decide = composeDecideMessages({
    minuteOfDay: 420,
    world: WORLD,
    needs: { ...INITIAL_NEEDS },
    pos: { x: 8, y: 20 },
    recent: [],
    options: availableActions(INITIAL_NEEDS),
  });
  for (const message of decide) check(`template/decide/${message.role}`, message.content);

  const box = new Mailbox();
  const sample = box.queue("Master", "I kept the door shut and thought of the garden.", 400);
  box.deliver(570);
  box.take(600);
  box.read(660);
  const withMail = composeDecideMessages({
    minuteOfDay: 700,
    world: WORLD,
    needs: { ...INITIAL_NEEDS },
    pos: { x: 8, y: 20 },
    recent: [],
    options: mailOptions(box),
  });
  for (const message of withMail) check(`template/decide-mail/${message.role}`, message.content);
  const write = composeWriteMessages(sample);
  check("template/write-letter/system", write[0].content);
  checkUserText("template/write-letter/user", write[1].content);

  const diary = composeDiaryMessages(
    [{ t: "07:00:00", verb: "BATHE", target: "bathtub", minutes: 20, facts: ["washed properly"], state_after: {} }],
    ["a cool mist over the yard"],
  );
  for (const message of diary) check(`template/diary/${message.role}`, message.content);
}

const targets = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const runs = targets.length > 0 ? targets : readdirSync("var/sim", { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => join("var/sim", entry.name));

let scannedRuns = 0;
for (const dir of runs) {
  const prompts = join(dir, "prompts.jsonl");
  if (existsSync(prompts)) {
    scannedRuns += 1;
    for (const [index, line] of readFileSync(prompts, "utf8").split("\n").entries()) {
      if (!line.trim()) continue;
      const record = JSON.parse(line);
      const label = `${dir}/prompts.jsonl:${index + 1}`;
      if (record.trigger === "write-letter") {
        check(label, record.messages[0].content);
        checkUserText(label, record.messages.map((message) => message.content).join("\n"));
      } else {
        check(label, record.messages.map((message) => message.content).join("\n"));
      }
    }
  }
  const decisions = join(dir, "decisions.jsonl");
  if (existsSync(decisions)) {
    for (const [index, line] of readFileSync(decisions, "utf8").split("\n").entries()) {
      if (!line.trim()) continue;
      const record = JSON.parse(line);
      check(`${dir}/decisions.jsonl:${index + 1}`, String(record.why ?? ""));
    }
  }
  const diary = join(dir, "diary.md");
  if (existsSync(diary)) check(`${dir}/diary.md`, readFileSync(diary, "utf8"));
  const letters = join(dir, "letters.jsonl");
  if (existsSync(letters)) {
    for (const [index, line] of readFileSync(letters, "utf8").split("\n").entries()) {
      if (!line.trim()) continue;
      const record = JSON.parse(line);
      check(`${dir}/letters.jsonl:${index + 1} (${record.direction})`, String(record.body ?? ""));
    }
  }
}

console.log(`[banned] templates: ok ${failures.length === 0 ? "(no hit)" : ""}`);
console.log(`[banned] runs scanned: ${scannedRuns}`);
if (failures.length > 0) {
  console.log(`[banned] FAILED with ${failures.length} hit(s):`);
  for (const failure of failures.slice(0, 20)) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log("[banned] OK: no banned word in prompts, decisions, diaries or letters");
