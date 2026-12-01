
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync, closeSync } from "node:fs";
import { dirname, join } from "node:path";

import { loadTvDay, type TvDay, type TvEntry } from "./tv";

export const FETCH_TIMEOUT_MS = 20_000;
export const FETCH_SCRIPT = join("scripts", "tv-fetch.mjs");
export const FETCH_LOG = join("var", "tv", "fetch.log");

const NO_SIGNAL: TvEntry = { text: "there is no signal today", source: "no-signal" };
const NOTHING_ON: TvEntry = { text: "", source: "absent" };

export function degradedDay(date: string, reason: string): TvDay & { readonly degraded: true; readonly degradedReason: string } {
  return {
    date,
    generatedAt: new Date().toISOString(),
    degraded: true,
    degradedReason: reason,
    slots: { morning: NO_SIGNAL, noon: NO_SIGNAL, evening: NOTHING_ON },
  };
}

export interface FetchDeps {
  readonly exists: (file: string) => boolean;
  readonly write: (file: string, text: string) => void;
  readonly log: (line: string) => void;
  readonly run: (args: readonly string[], logFile: string, timeoutMs: number) => Promise<{ code: number | null; timedOut: boolean }>;
  readonly now?: () => Date;
}

export interface EnsureResult {
  readonly day: TvDay;
  readonly fetched: boolean;
  readonly error?: string;
}

export async function ensureTvDay(
  date: string,
  deps: FetchDeps,
  options: { readonly dir: string; readonly timeoutMs?: number; readonly scriptPath?: string } = { dir: "var/tv" },
): Promise<EnsureResult> {
  const existing = loadTvDay(options.dir, date);
  if (existing) return { day: existing, fetched: false };

  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  const file = join(options.dir, `${date}.json`);
  mkdirSync(options.dir, { recursive: true });
  const logFile = FETCH_LOG;
  mkdirSync(dirname(logFile), { recursive: true });

  const started = { code: null as number | null, timedOut: false };
  const args = [options.scriptPath ?? FETCH_SCRIPT, "--date", date];
  try {
    Object.assign(started, await deps.run(args, logFile, timeoutMs));
  } catch (error) {
    Object.assign(started, { code: null, timedOut: false });
    deps.log(`${new Date().toISOString()} date=${date} spawn failed: ${(error as Error).message}`);
  }

  const fresh = loadTvDay(options.dir, date);
  if (fresh) {
    if (started.timedOut) deps.log(`${new Date().toISOString()} date=${date} timeout after ${timeoutMs}ms but a slate appeared`);
    return { day: fresh, fetched: true };
  }

  const reason = started.timedOut ? `timeout after ${timeoutMs}ms` : `tv-fetch exited with ${started.code ?? "no code"}`;
  deps.log(`${new Date().toISOString()} date=${date} ${reason}: wrote a degraded slate`);
  const fallback = degradedDay(date, reason);
  deps.write(file, JSON.stringify(fallback, null, 2) + "\n");
  return { day: fallback, fetched: true, error: reason };
}

export function runFetchProcess(
  args: readonly string[],
  logFile: string,
  timeoutMs: number,
): Promise<{ code: number | null; timedOut: boolean }> {
  return new Promise((resolve) => {
    const fd = openSync(logFile, "a");
    let settled = false;
    const child = spawn(process.execPath, [...args], { stdio: ["ignore", fd, fd] });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      resolve({ code: null, timedOut: true });
    }, timeoutMs);
    child.on("error", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: null, timedOut: false });
    });
    child.on("exit", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, timedOut: false });
    });
    child.on("close", () => closeSync(fd));
  });
}

export function realFetchDeps(): FetchDeps {
  return {
    exists: (file) => existsSync(file),
    write: (file, text) => writeFileSync(file, text, "utf8"),
    log: (line) => {
      mkdirSync(dirname(FETCH_LOG), { recursive: true });
      appendFileSync(FETCH_LOG, line + "\n", "utf8");
    },
    run: (args, logFile, timeoutMs) => runFetchProcess(args, logFile, timeoutMs),
  };
}

export function readFetchLog(file: string = FETCH_LOG): string {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}
