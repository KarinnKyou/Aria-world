#!/usr/bin/env node

import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const { journalSentence, liveSentence, todaySentence } = require("../var/sim-build/sim/phrase.js");
const { weatherLabel } = require("../var/sim-build/sim/weather.js");

const args = process.argv.slice(2);
const runDir = args.find((arg) => !arg.startsWith("--"));
const outIndex = args.indexOf("--out");
const outFile = outIndex >= 0 ? args[outIndex + 1] : join("public", "feed.json");
if (!runDir) {
  console.error("usage: node scripts/ui-feed.mjs <runDir> [--out public/feed.json]");
  process.exit(1);
}

const readJsonl = (file) =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line))
    : [];

const run = JSON.parse(readFileSync(join(runDir, "run.json"), "utf8"));
const timeline = readJsonl(join(runDir, "timeline.jsonl"));
const journal = readJsonl(join(runDir, "journal.jsonl"));
const diary = existsSync(join(runDir, "diary.md")) ? readFileSync(join(runDir, "diary.md"), "utf8").trim() : "";

const last = timeline[timeline.length - 1] ?? {};
const live = last.goingTo
  ? liveSentence({ goingTo: last.goingTo })
  : last.activity
    ? liveSentence({ verb: last.activity.verb, target: last.activity.target })
    : null;
const moving = last.goingTo ?? null;

const clock = typeof last.t === "string" ? last.t.slice(0, 5) : "--:--";
const weather = weatherLabel(run.weatherSeen?.[0] ?? "");

const rows = journal.map((entry) => ({
  time: String(entry.t).slice(0, 5),
  sentence: journalSentence(entry.verb, entry.target, entry.facts),
}));

const feed = {
  today: todaySentence(new Date(2026, 10, 24), weather),
  live: { sentence: live ?? "Aria is resting.", time: clock },
  journal: rows,
  diary,
  source: { run: run.run, hours: run.hours, seed: run.seed, moving },
};

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(feed, null, 2) + "\n", "utf8");
console.log(`[feed] ${outFile}  today="${feed.today}"  live="${feed.live.sentence}"  rows=${rows.length}`);
