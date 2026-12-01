#!/usr/bin/env node

import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { WORLD } = require("../var/sim-build/src/world/world-data.js");
const { NavGrid } = require("../var/sim-build/sim/move.js");

const TICK_SECONDS = 10;
const MAX_ACTION_DISTANCE = 1.5;

export function parseStamp(stamp) {
  const [hh, mm, ss] = stamp.split(":").map(Number);
  return hh * 3600 + mm * 60 + ss;
}

function absoluteSeconds(record) {
  const day = typeof record.day === "number" ? record.day : 0;
  return day * 86400 + parseStamp(record.t);
}

function absoluteMinutes(record) {
  return absoluteSeconds(record) / 60;
}

function readJsonl(file) {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        throw new Error(`${file}:${index + 1} is not valid JSON: ${error.message}`);
      }
    });
}

function countSentences(text) {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0).length;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index];
}

export function validateRun(dir, options = {}) {
  const errors = [];
  const stats = {};
  const timelineFile = join(dir, "timeline.jsonl");
  const journalFile = join(dir, "journal.jsonl");
  const callsFile = join(dir, "calls.jsonl");
  const diaryFile = join(dir, "diary.md");

  if (!existsSync(timelineFile)) {
    return { ok: false, errors: [`missing ${timelineFile}`], stats };
  }
  const lines = readJsonl(timelineFile);
  stats.timelineLines = lines.length;

  let previous = null;
  for (const [index, line] of lines.entries()) {
    if (typeof line.t !== "string") {
      errors.push(`line ${index + 1}: missing timestamp`);
      continue;
    }
    const stamp = absoluteSeconds(line);
    if (previous !== null) {
      const delta = stamp - previous;
      if (delta <= 0) errors.push(`line ${index + 1}: timestamp ${line.t} is not increasing`);
      if (delta > TICK_SECONDS) {
        if (!line.gap) errors.push(`line ${index + 1}: ${delta}s gap without "gap" marker (${line.t})`);
      } else if (delta !== TICK_SECONDS) {
        errors.push(`line ${index + 1}: step ${delta}s, expected exactly ${TICK_SECONDS}s`);
      }
    }
    previous = stamp;
    if (typeof line.tick !== "number") errors.push(`line ${index + 1}: missing tick`);
  }
  const firstTick = lines[0]?.tick ?? 0;
  const lastTick = lines[lines.length - 1]?.tick ?? 0;
  if (lastTick - firstTick + 1 !== lines.length) {
    errors.push(`tick range ${firstTick}..${lastTick} does not match ${lines.length} lines`);
  }

  const nav = new NavGrid(WORLD);
  const objects = new Map(WORLD.objects.map((object) => [object.id, object]));
  const acts = lines.filter((line) => line.event === "act");
  const isSleepAct = (act) => ((act.activity ?? act.task ?? {}).verb === "SLEEP");
  stats.actions = acts.filter((act) => !isSleepAct(act)).length;
  for (const [index, act] of acts.entries()) {
    const task = act.activity ?? act.task ?? {};
    const object = objects.get(task.target);
    if (!object) {
      errors.push(`act ${index + 1} (${act.t}): unknown target ${task.target}`);
      continue;
    }
    if (!object.verbs.includes(task.verb)) {
      errors.push(`act ${index + 1} (${act.t}): ${task.verb} is not a verb of ${task.target} (${object.verbs.join("/")})`);
    }
    const [x, y] = act.pos ?? [];
    if (typeof x !== "number" || typeof y !== "number") {
      errors.push(`act ${index + 1} (${act.t}): missing position`);
      continue;
    }
    const distance = nav.distanceToObject(task.target, { x, y });
    if (distance > MAX_ACTION_DISTANCE) {
      errors.push(`act ${index + 1} (${act.t}): ${distance.toFixed(2)}u from ${task.target} (> ${MAX_ACTION_DISTANCE})`);
    }
  }

  if (!existsSync(journalFile)) {
    errors.push(`missing ${journalFile}`);
  } else {
    const BOUNDARY = new Set(["WOKE UP", "WENT TO SLEEP"]);
    const entries = readJsonl(journalFile);
    stats.journalLines = entries.length;
    for (const [index, entry] of entries.entries()) {
      for (const key of ["t", "verb", "target"]) {
        if (typeof entry[key] !== "string") errors.push(`journal line ${index + 1}: ${key} must be a string`);
      }
      if (typeof entry.minutes !== "number") errors.push(`journal line ${index + 1}: minutes must be a number`);
      if (!Array.isArray(entry.facts)) errors.push(`journal line ${index + 1}: facts must be an array`);
      if (entry.why !== undefined) errors.push(`journal line ${index + 1}: journal must not carry why`);
    }
    const runJson = existsSync(join(dir, "run.json")) ? JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) : null;
    const endMinute = runJson && typeof runJson.hours === "number" ? 420 + runJson.hours * 60 : null;
    for (const [index, entry] of entries.entries()) {
      const startMinute = absoluteMinutes(entry);
      const next = entries[index + 1];
      const nextMinute = next ? absoluteMinutes(next) : endMinute;
      if (nextMinute !== null && nextMinute !== undefined) {
        const span = nextMinute - startMinute;
        if (entry.minutes - span > 1) {
          errors.push(`journal line ${index + 1}: minutes ${entry.minutes} exceed the ${span.toFixed(1)} min until the next stamp`);
        }
      }
      if (typeof entry.planned_minutes !== "number") {
        errors.push(`journal line ${index + 1}: planned_minutes must be a number`);
      }
      if (entry.facts.some((fact) => /\d+\s*(minute|hour)/i.test(fact))) {
        errors.push(`journal line ${index + 1}: facts must not mention durations`);
      }
    }
    const actionEntries = entries.filter((entry) => !BOUNDARY.has(entry.verb));
    if (actionEntries.length !== stats.actions) {
      errors.push(`journal has ${actionEntries.length} action entries (+${entries.length - actionEntries.length} boundary) but timeline has ${stats.actions} act events`);
    }
  }

  if (!existsSync(diaryFile)) {
    errors.push(`missing ${diaryFile}`);
  } else {
    const diary = readFileSync(diaryFile, "utf8").trim();
    stats.diarySentences = countSentences(diary);
    if (/broadcast said|openweather|wikimedia|serial/i.test(diary)) errors.push("diary carries broadcast text");
    const degradedDiary = /I spent the morning on a few familiar things/.test(diary);
    stats.diaryDegraded = degradedDiary;
    if (!degradedDiary && (stats.diarySentences < 8 || stats.diarySentences > 12)) {
      errors.push(`diary has ${stats.diarySentences} sentences, expected 8..12`);
    }
    if (!/^[A-Za-z]/.test(diary)) errors.push("diary should start with plain prose, not a heading");
    if (/\d{1,2}:\d{2}/.test(diary)) errors.push("diary must not contain a clock time");
    if (/\d+\s*(minute|hour)s?/i.test(diary)) errors.push("diary must not mention durations");
    if (/\b(one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|ninety)[- ]?(one|two|three|four|five|six|seven|eight|nine)?\s*(minute|hour)s?\b/i.test(diary)) {
      errors.push("diary must not spell out durations either");
    }
  }

  if (!existsSync(callsFile)) {
    errors.push(`missing ${callsFile}`);
  } else {
    const calls = readJsonl(callsFile);
    stats.calls = calls.length;
    stats.degradedCalls = calls.filter((call) => call.degraded).length;
    const latencies = calls.filter((call) => call.ok).map((call) => call.latencyMs).sort((a, b) => a - b);
    stats.latencyP50 = percentile(latencies, 0.5);
    stats.latencyP95 = percentile(latencies, 0.95);
    stats.promptTokens = calls.reduce((sum, call) => sum + (call.promptTokens ?? 0), 0);
    stats.completionTokens = calls.reduce((sum, call) => sum + (call.completionTokens ?? 0), 0);
    if (calls.length === 0) errors.push("calls.jsonl is empty");
    for (const [index, call] of calls.entries()) {
      if (typeof call.latencyMs !== "number") errors.push(`call ${index + 1}: missing latencyMs`);
      if (typeof call.promptTokens !== "number") errors.push(`call ${index + 1}: missing promptTokens`);
    }
  }



  const movement = lines.filter((line) => /walk|went to|going to|heading/i.test(line.sentence ?? line.text ?? ""));
  stats.movementRows = movement.length;
  if (movement.length > 0) {
    errors.push(`journal has ${movement.length} movement entries: ${movement.slice(0, 3).map((line) => line.sentence ?? line.text).join(" · ")}`);
  }
  const leftoverFallback = lines.filter((line) => /looked out|strolled/i.test(line.sentence ?? line.text ?? ""));
  if (leftoverFallback.length > 0) errors.push(`journal still has fallback actions: ${leftoverFallback.length}`);
  const sourceWords = /broadcast said|openweather|wikimedia|serial/i;
  const sourceHits = lines.filter((line) => sourceWords.test(line.sentence ?? line.text ?? ""));
  if (sourceHits.length > 0) errors.push(`journal carries broadcast text: ${sourceHits.length}`);

  stats.gapMinutes = 0;
  let prevMinute = null;
  for (const line of lines) {
    if (line.event !== "done" && line.event !== "interrupt") continue;
    const [hh, mm] = String(line.t).split(":").map(Number);
    const minute = (hh ?? 0) * 60 + (mm ?? 0);
    if (prevMinute !== null && minute - prevMinute > stats.gapMinutes) stats.gapMinutes = minute - prevMinute;
    prevMinute = minute;
  }

  let idleRun = 0;
  let idleMax = 0;
  for (const line of lines) {
    const busy = (line.activity !== null && line.activity !== undefined) || line.goingTo !== null || line.goingTo !== undefined;
    idleRun = busy ? 0 : idleRun + 1;
    if (idleRun > idleMax) idleMax = idleRun;
  }
  stats.idleMaxTicks = idleMax;


  const decisionsFile = join(dir, "decisions.jsonl");
  if (existsSync(decisionsFile)) {
    const decisions = readJsonl(decisionsFile);
    stats.decisionsTotal = decisions.length;
    const fallbacks = decisions.filter((entry) => entry.source === "fallback");
    stats.fallbacks = fallbacks.length;
    stats.fallbackRate = decisions.length > 0 ? fallbacks.length / decisions.length : 0;
    for (const [index, entry] of fallbacks.entries()) {
      if (typeof entry.reason !== "string" || entry.reason.length === 0) {
        errors.push(`fallback #${index + 1} (tick ${entry.tick}) has no reason`);
      }
      if (typeof entry.raw !== "string") {
        errors.push(`fallback #${index + 1} (tick ${entry.tick}) has no raw reply`);
      }
    }
    if (stats.fallbackRate > 0.1) {
      errors.push(`fallback rate ${(stats.fallbackRate * 100).toFixed(0)}% exceeds 10%`);
    }
    for (let index = 1; index < decisions.length; index += 1) {
      const previous = decisions[index - 1];
      const current = decisions[index];
      if (
        previous.verb === current.verb &&
        previous.target === current.target &&
        previous.trigger === current.trigger
      ) {
        errors.push(`decisions ${index} and ${index + 1} repeat ${current.verb}@${current.target} from trigger ${current.trigger}`);
      }
    }
    const byVerb = new Map();
    for (const entry of decisions) {
      if (entry.source !== "model") continue;
      const list = byVerb.get(entry.verb) ?? [];
      list.push(String(entry.why ?? ""));
      byVerb.set(entry.verb, list);
    }
    const duplicates = [];
    for (const [verb, whys] of byVerb) {
      const seen = new Map();
      for (const why of whys) {
        const key = why.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
      for (const [key, count] of seen) {
        if (count > 1) duplicates.push(`${verb}: "${key}" x${count}`);
      }
    }
    stats.duplicateWhys = duplicates.length;
    if (duplicates.length > 0) errors.push(`repeated why: ${duplicates.slice(0, 3).join("; ")}`);
  }
  if (stats.fallbackRate !== undefined) stats.fallbackRate = Math.round(stats.fallbackRate * 1000) / 10;

  const runFile = join(dir, "run.json");
  if (existsSync(runFile)) {
    const run = JSON.parse(readFileSync(runFile, "utf8"));
    const quality = !options.expectDegraded && (run.degradedCalls ?? 0) === 0 && (run.hours ?? 0) >= 4;
    stats.decisions = run.decisions;
    stats.distinctVerbs = run.distinctVerbs;
    stats.stateStart = run.stateStart;
    stats.stateEnd = run.stateEnd;
    if (quality && !run.stateStart) {
      errors.push("run.json is missing the state snapshots");
    } else if (run.stateStart && run.stateEnd) {
      for (const key of quality ? ["hunger", "energy", "hygiene"] : []) {
        const values = lines.map((line) => line.needs?.[key]).filter((value) => typeof value === "number");
        const spread = values.length > 0 ? Math.max(...values) - Math.min(...values) : 0;
        if (run.stateStart[key] === run.stateEnd[key] && spread < 5) {
          errors.push(`state.${key} never moved (start ${run.stateStart[key]}, end ${run.stateEnd[key]}, spread ${spread.toFixed(0)})`);
        }
      }
    }
    const limit = Math.max(1, Math.round(run.hours * 5));
    if (!quality) {  }
    if (typeof run.decisions === "number" && run.decisions > limit) {
      errors.push(`decision cap hit: ${run.decisions} decisions exceed ${limit} (5/h for ${run.hours}h)`);
    }
    stats.decisionCap = { perHour: 5, limit, used: run.decisions };
    if (quality && run.hours <= 6 && run.distinctVerbs < 5) {
      errors.push(`only ${run.distinctVerbs} distinct verbs, expected at least 5`);
    }
    for (const row of quality ? run.durationTable ?? [] : []) {
      if (row.verb === "SLEEP") continue;
      const range = row.expectedRange;
      if (!range) continue;
      const [low, high] = range;
      if (low !== high) {
        if (row.min < low || row.max > high) {
          errors.push(`${row.verb} ran ${row.min}..${row.max} min, outside the table range ${low}..${high}`);
        }
        if (row.verb !== "PASS" && row.count >= 2 && row.min === row.max) {
          errors.push(`${row.verb} is a ranged action but always took ${row.min} minutes`);
        }
      } else {
        for (const value of [row.min, row.max]) {
          const error = Math.abs(value - low) / low;
          if (error > 0.1) errors.push(`${row.verb} ran ${value} min, table says ${low} (>10% off)`);
        }
      }
    }
    for (const row of quality ? run.shareTable ?? [] : []) {
      if (row.verb === "SLEEP") continue;
      if (row.share > 0.35) errors.push(`${row.verb} takes ${(row.share * 100).toFixed(0)}% of the day (>35%)`);
    }
    stats.shares = Object.fromEntries(
      (run.shareTable ?? []).filter((row) => row.verb !== "SLEEP").map((row) => [row.verb, Math.round(row.share * 100)]),
    );
    const effects = Object.keys(run.effectCounts ?? {});
    stats.effects = effects.length;
    if (quality && (run.hours ?? 0) >= 12) {
      for (const required of ["cooked a meal", "ate and left a dirty plate", "washed the dishes", "washed properly", "sat down for a while"]) {
        if (!effects.includes(required)) errors.push(`effect "${required}" never fired`);
      }
    } else if (quality && effects.length < 3) {
      errors.push(`only ${effects.length} kinds of effect fired in a short run`);
    }
    if (run.diary && run.diary.ok !== true && !run.diary.degraded) {
      errors.push(`diary was not accepted: ${run.diary.error ?? "unknown"}`);
    }
  }

  if (options.expectDegraded) {
    if ((stats.degradedCalls ?? 0) === 0) errors.push("expected degraded calls, found none");
    const timelineDegraded = lines.filter((line) => line.degraded === true).length;
    stats.degradedTicks = timelineDegraded;
    if (timelineDegraded === 0) errors.push("expected timeline lines marked degraded, found none");
  }

  return { ok: errors.length === 0, errors, stats };
}

export function eventSequence(dir) {
  const lines = readJsonl(join(dir, "timeline.jsonl"));
  const startTick = lines[0]?.tick ?? 0;
  return lines
    .filter((line) => line.event !== "tick" || line.task)
    .map((line) => ({
      offset: line.tick - startTick,
      event: line.event,
      task: line.task ? `${line.task.verb}@${line.task.target}` : null,
      pos: line.pos,
      degraded: Boolean(line.degraded),
    }));
}

function main(argv) {
  const args = argv.slice(2);
  if (args[0] === "--self-test") {
    const dir = args[1];
    if (!dir) throw new Error("--self-test needs a run dir");
    const result = selfTest(dir);
    console.log(result.output);
    process.exit(result.ok ? 0 : 1);
  }
  if (args[0] === "--compare") {
    const [, a, b] = args;
    if (!a || !b) throw new Error("--compare needs two run dirs");
    const left = eventSequence(a);
    const right = eventSequence(b);
    const same = JSON.stringify(left) === JSON.stringify(right);
    console.log(`[check] events: ${left.length} vs ${right.length}`);
    if (!same) {
      const limit = Math.max(left.length, right.length);
      for (let i = 0; i < limit; i += 1) {
        if (JSON.stringify(left[i]) !== JSON.stringify(right[i])) {
          console.log(`[check] first difference at event ${i}:`);
          console.log(`  ${a}: ${JSON.stringify(left[i])}`);
          console.log(`  ${b}: ${JSON.stringify(right[i])}`);
          break;
        }
      }
    }
    console.log(same ? "[check] normalized event sequences are identical" : "[check] sequences differ");
    process.exit(same ? 0 : 1);
  }

  const dir = args.find((arg) => !arg.startsWith("--"));
  if (!dir) throw new Error("usage: node scripts/sim-check.mjs <runDir> [--expect-degraded]");
  const expectDegraded = args.includes("--expect-degraded");
  const result = validateRun(dir, { expectDegraded });
  console.log(`[check] ${dir}`);
  console.log(`[check] timeline=${result.stats.timelineLines} actions=${result.stats.actions} journal=${result.stats.journalLines ?? 0} calls=${result.stats.calls ?? 0}`);
  console.log(`[check] diary sentences=${result.stats.diarySentences ?? 0} degradedDiary=${Boolean(result.stats.diaryDegraded)}`);
  console.log(`[check] latency p50=${result.stats.latencyP50 ?? 0}ms p95=${result.stats.latencyP95 ?? 0}ms tokens=${result.stats.promptTokens ?? 0}/${result.stats.completionTokens ?? 0}`);
  const shares = Object.entries(result.stats.shares ?? {}).sort((a, b) => b[1] - a[1]).map(([verb, pct]) => `${verb} ${pct}%`).join(" · ");
  const cap = result.stats.decisionCap;
  console.log(`[check] constraints: shares ${shares || "(none)"}`);
  console.log(`[check] constraints: decisions ${cap ? `${cap.used}/${cap.limit}` : "?"} (5/h) · idleMax ${result.stats.idleMaxTicks ?? 0} tick(s)`);
  console.log(
    `[check] constraints: fallback ${result.stats.fallbackCount ?? 0} (${((result.stats.fallbackShare ?? 0) * 100).toFixed(0)}%)` +
      ((result.stats.fallbackList ?? []).length > 0 ? " · " + result.stats.fallbackList.join(" · ") : ""),
  );
  if (result.ok) {
    console.log("[check] OK");
    process.exit(0);
  }
  console.log(`[check] FAILED with ${result.errors.length} error(s):`);
  for (const error of result.errors.slice(0, 20)) console.log(`  - ${error}`);
  process.exit(1);
}

function selfTest(dir) {
  const source = validateRun(dir);
  if (!source.ok) {
    return { ok: false, output: `[self-test] source run is already invalid:\n  ${source.errors.join("\n  ")}` };
  }
  const temp = mkdtempSync(join(tmpdir(), "sim-selftest-"));
  for (const name of ["timeline.jsonl", "journal.jsonl", "calls.jsonl", "diary.md"]) {
    copyFileSync(join(dir, name), join(temp, name));
  }
  const lines = readFileSync(join(temp, "timeline.jsonl"), "utf8").split("\n").filter(Boolean);
  const target = lines.findIndex((line) => JSON.parse(line).event === "act");
  if (target < 0) return { ok: false, output: "[self-test] no act line to corrupt" };
  const record = JSON.parse(lines[target]);
  record.activity = { verb: "FLY", target: "bed" };
  record.task = { verb: "FLY", target: "bed", source: "model" };
  lines[target] = JSON.stringify(record);
  writeFileSync(join(temp, "timeline.jsonl"), lines.join("\n") + "\n");
  const corrupted = validateRun(temp);
  if (corrupted.ok) {
    return { ok: false, output: "[self-test] FAILED: the checker accepted an illegal action" };
  }
  return {
    ok: true,
    output: `[self-test] ok: illegal action rejected ->\n  ${corrupted.errors[0]}`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv);
}
