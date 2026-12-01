import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { addDays, loadTvDay } from "./tv";
import { degradedDay, ensureTvDay, type FetchDeps } from "./tv-fetch";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "aria-tv-"));
}

function deps(overrides: Partial<FetchDeps> & { run: FetchDeps["run"] }): FetchDeps & { lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    exists: () => false,
    write: (file, text) => writeFileSync(file, text, "utf8"),
    log: (line) => lines.push(line),
    ...overrides,
  };
}

test("date math: cross month and cross year both correct", () => {
  assert.equal(addDays("2026-11-25", 1), "2026-11-26");
  assert.equal(addDays("2026-11-30", 1), "2026-12-01");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
});

test("today's slate already exists: no refetch", async () => {
  const dir = tempDir();
  const date = "2026-11-25";
  const day = { date, generatedAt: "t", slots: { noon: { text: "in 1901, a symphony.", source: "wikimedia" } } };
  writeFileSync(join(dir, `${date}.json`), JSON.stringify(day), "utf8");
  let ran = 0;
  const fake = deps({ run: async () => { ran += 1; return { code: 0, timedOut: false }; } });
  const result = await ensureTvDay(date, fake, { dir });
  assert.equal(result.fetched, false);
  assert.equal(ran, 0, "no child process when the file exists");
  assert.equal(result.day.slots.noon?.text, "in 1901, a symphony.");
});

test("the file date is not today: treat it as absent and fetch again", async () => {
  const dir = tempDir();
  writeFileSync(join(dir, "2026-11-25.json"), JSON.stringify({ date: "2026-11-24", generatedAt: "t", slots: {} }), "utf8");
  assert.equal(loadTvDay(dir, "2026-11-25"), null, "a mismatched date does not count");
  const fresh = { date: "2026-11-25", generatedAt: "t", slots: { morning: { text: "six to fourteen degrees", source: "openweather" } } };
  let ran = 0;
  const fake = deps({
    run: async () => {
      ran += 1;
      writeFileSync(join(dir, "2026-11-25.json"), JSON.stringify(fresh), "utf8");
      return { code: 0, timedOut: false };
    },
  });
  const result = await ensureTvDay("2026-11-25", fake, { dir });
  assert.equal(ran, 1);
  assert.equal(result.fetched, true);
  assert.equal(result.day.slots.morning?.source, "openweather");
});

test("fetch failure: write a degraded slate, log it, the world carries on (no throw)", async () => {
  const dir = tempDir();
  const date = "2026-11-25";
  const fake = deps({ run: async () => ({ code: 1, timedOut: false }) });
  const result = await ensureTvDay(date, fake, { dir });
  assert.equal(result.error?.includes("exited with 1"), true);
  assert.equal(result.fetched, true);
  const written = JSON.parse(readFileSync(join(dir, `${date}.json`), "utf8"));
  assert.equal(written.degraded, true);
  assert.equal(written.slots.morning.text, "there is no signal today");
  assert.equal(written.slots.noon.text, "there is no signal today");
  assert.equal(written.slots.evening.text, "");
  assert.equal(fake.lines.some((line) => line.includes("degraded slate")), true, "the log must carry the failure reason");
});

test("fetch timeout: degrade the same way, never block", async () => {
  const dir = tempDir();
  const fake = deps({ run: async () => ({ code: null, timedOut: true }) });
  const result = await ensureTvDay("2026-11-26", fake, { dir, timeoutMs: 5 });
  assert.equal(result.error, "timeout after 5ms");
  const written = JSON.parse(readFileSync(join(dir, "2026-11-26.json"), "utf8"));
  assert.equal(written.degraded, true);
  assert.equal(fake.lines.some((line) => line.includes("timeout after 5ms")), true);
});

test("degraded slate shape: all three slots present and marked degraded", () => {
  const day = degradedDay("2026-11-25", "no network");
  assert.equal(day.degraded, true);
  assert.equal(day.slots.morning?.source, "no-signal");
  assert.equal(day.slots.noon?.source, "no-signal");
  assert.equal(day.slots.evening?.source, "absent");
});
