#!/usr/bin/env node

import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { renderLedgerLine } = require("../var/sim-build/sim/digest.js");

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  if (index < 0) return fallback;
  const value = argv[index + 1];
  return value && !value.startsWith("--") ? value : fallback;
};

const DIGEST_FILE = option("digest", join("var", "memory", "digest.jsonl"));
const ARCHIVE_DIR = option("archive", join("var", "archive"));
const TV_DIR = option("tv", join("var", "tv"));

function readJson(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

if (!existsSync(DIGEST_FILE)) {
  console.error(`[digest] FAIL: ${DIGEST_FILE} does not exist (no day has closed yet, or this is not the --serve path)`);
  process.exit(1);
}

const lines = readFileSync(DIGEST_FILE, "utf8")
  .split("\n")
  .filter((line) => line.trim().length > 0);
const digests = [];
for (const [index, line] of lines.entries()) {
  try {
    const parsed = JSON.parse(line);
    if (typeof parsed.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(parsed.date)) {
      throw new Error(`date is not YYYY-MM-DD: ${JSON.stringify(parsed.date)}`);
    }
    digests.push(parsed);
  } catch (error) {
    console.error(`[digest] FAIL: line ${index + 1} is not a ledger entry: ${error.message}`);
    process.exit(1);
  }
}
if (digests.length === 0) {
  console.error(`[digest] FAIL: ${DIGEST_FILE} is empty`);
  process.exit(1);
}

const failures = [];
const checked = { days: 0, verbs: 0, gists: 0, tv: 0 };

for (const digest of digests) {
  checked.days += 1;
  console.log(`[digest] ${digest.date}  ${renderLedgerLine(digest) ?? "(empty day, no ledger line)"}`);

  const archive = readJson(join(ARCHIVE_DIR, `${digest.date}.json`));
  if (!archive) {
    failures.push(`${digest.date}: missing ${join(ARCHIVE_DIR, `${digest.date}.json`)}, cannot check that day's journal`);
    continue;
  }

  const journalCount = new Map();
  for (const line of archive.journal ?? []) {
    journalCount.set(line.verb, (journalCount.get(line.verb) ?? 0) + 1);
  }
  for (const [verb, count] of Object.entries(digest.actions ?? {})) {
    checked.verbs += 1;
    const actual = journalCount.get(verb) ?? 0;
    if (!Number.isInteger(count) || count <= 0) {
      failures.push(`${digest.date}: actions.${verb} is not a positive integer (${JSON.stringify(count)})`);
    } else if (count > actual) {
      failures.push(`${digest.date}: actions.${verb} = ${count}, but that day's journal has only ${actual} rows`);
    }
  }

  const bodies = (archive.letters?.in ?? []).map((letter) => ({
    from: letter.from ?? "",
    body: typeof letter.body === "string" ? letter.body : "",
  }));
  for (const letter of digest.letters?.in ?? []) {
    checked.gists += 1;
    const gist = typeof letter.gist === "string" ? letter.gist : "";
    if (gist.length === 0) {
      failures.push(`${digest.date}: a letter gist is empty (from ${JSON.stringify(letter.from)})`);
      continue;
    }
    const match = bodies.find((entry) => entry.from === letter.from && entry.body.startsWith(gist));
    if (!match) {
      failures.push(
        `${digest.date}: gist is not a prefix of any letter body from "${letter.from}": ${JSON.stringify(gist)}`,
      );
    }
  }
  for (const [index, letter] of (digest.letters?.in ?? []).entries()) {
    if (typeof letter.from !== "string" || letter.from.length === 0) {
      failures.push(`${digest.date}: letters.in[${index}].from is missing`);
    }
  }

  const tv = readJson(join(TV_DIR, `${digest.date}.json`));
  for (const [slot, text] of Object.entries(digest.tv ?? {})) {
    checked.tv += 1;
    const source = tv?.slots?.[slot]?.text ?? "";
    if (typeof text !== "string" || text.length === 0) {
      failures.push(`${digest.date}: tv.${slot} is empty`);
    } else if (!source.includes(text)) {
      failures.push(`${digest.date}: tv.${slot} not found in ${join(TV_DIR, `${digest.date}.json`)}`);
    }
  }
}

console.log(
  `[digest] checked ${checked.days} day(s): ${checked.verbs} action count(s), ` +
    `${checked.gists} gist(s), ${checked.tv} tv line(s)`,
);

if (failures.length > 0) {
  console.log(`[digest] FAILED with ${failures.length} problem(s):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log("[digest] OK: every count is inside the day's journal, every gist is a prefix, every tv line is in the day's slate");
