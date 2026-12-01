
import { createWriteStream, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { WORLD } from "../src/world/world-data";
import { Clock, formatStamp, speedToWaitPerTickMs, TICK_SECONDS, WallClock, type SimClock } from "./clock";
import { availableActions, specFor, seededMinutes, type ActionSpec } from "./actions";
import { parseArgs } from "./args";
import { decide, locationPhrase, type CallRecord } from "./decide";
import { writeDiary } from "./diary";
import { appendDigest, buildDigest, composeMemoryBlock, DIGEST_FILE, MEMORY_DAYS, readDigests } from "./digest";
import { ARCHIVE_DIR, buildArchivedDay, lettersOfDay, readArchive, tvOfDay, writeArchive } from "./archive";
import { BOUNDARY_SLEEP, BOUNDARY_WAKE, isBoundaryVerb, Journal, type JournalEntry } from "./journal";
import { LlamaClient } from "./llm";
import {
  courierTick,
  draftReply,
  FACT_CANDIDATES,
  LETTER_TEMPERATURE,
  letterRecords,
  lettersView,
  mailEventLine,
  mailOptions,
  parseLetterPayload,
  receiveLetter,
  recentDoings,
  startCourier,
  Mailbox,
  type CourierState,
  type MailEvent,
} from "./mail";
import { NavGrid, WALK_SPEED_U_PER_S, pathLength } from "./move";
import { CHECK_MAIL_MINUTE, DAY_START_MINUTE, minutesUntilWake, phaseAt, SLEEP_NODE_MINUTE } from "./schedule";
import { dateOfDay, setCalendarStart } from "./dates";
import { dayFilePath, readDayFile, writeDayFile } from "./day-file";
import { nextTrigger, REMEDY } from "./triggers";
import { journalSentence, liveSentence, stoppedPhrase, todaySentence } from "./phrase";
import { addDays, broadcastPromptLine, currentSlot, entryFor, loadTvDay, todayDate, TV_DIR } from "./tv";
import { ensureTvDay, FETCH_TIMEOUT_MS, realFetchDeps } from "./tv-fetch";
import { createHub, startLiveServer, type JournalEvent, type LiveSnapshot } from "./serve";
import { headerWeatherLabel } from "./weather";
import { bandOf, weatherAt } from "./weather";
import { diffFacts, drift, INITIAL_NEEDS, snapshot, type Needs } from "./needs";
import { actualMinutesFrom, resumedMinutesLeft, type Activity, type SimState, type Vec } from "./state";


interface TimelineLine {
  t: string;
  tick: number;
  day: number;
  pos: [number, number];
  event: "tick" | "decide" | "arrive" | "act" | "done" | "interrupt" | "idle";
  activity: { verb: string; target: string } | null;
  goingTo?: string | null;
  needs: Record<string, number>;
  degraded: boolean;
  decision?: { verb: string; target: string; source: string; attempts: number; why: string };
  note?: string;
  mail?: { delivered: string[]; collected: string[] };
}

interface DecisionRecord {
  tick: number;
  verb: string;
  target: string;
  why: string;
  source: string;
  trigger: string;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function positionAt(path: readonly Vec[], traveledU: number): { pos: Vec; remainingU: number } {
  const total = pathLength(path);
  const traveled = Math.max(0, Math.min(total, traveledU));
  let remaining = traveled;
  let current = path[0]!;
  for (let i = 1; i < path.length; i += 1) {
    const next = path[i]!;
    const segment = Math.hypot(next.x - current.x, next.y - current.y);
    if (segment <= remaining + 1e-9) {
      remaining -= segment;
      current = next;
      continue;
    }
    const ratio = segment === 0 ? 0 : remaining / segment;
    return {
      pos: { x: current.x + (next.x - current.x) * ratio, y: current.y + (next.y - current.y) * ratio },
      remainingU: total - traveled,
    };
  }
  return { pos: current, remainingU: total - traveled };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function stampId(): string {
  const now = new Date();
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

function loadReplay(dir: string): DecisionRecord[] {
  const file = join(dir, "decisions.jsonl");
  if (!existsSync(file)) throw new Error(`replay: ${file} not found`);
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as DecisionRecord);
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index]!;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const nav = new NavGrid(WORLD);
  const startedAt = new Date();
  const startMinuteOfDay = args.now
    ? Number(args.now.split(":")[0]) * 60 + Number(args.now.split(":")[1])
    : startedAt.getHours() * 60 + startedAt.getMinutes() + startedAt.getSeconds() / 60;
  const dateParts = args.date ? args.date.split("-").map(Number) : null;
  const startDate = dateParts
    ? new Date(dateParts[0]!, dateParts[1]! - 1, dateParts[2]!)
    : new Date(startedAt.getFullYear(), startedAt.getMonth(), startedAt.getDate());
  const waitPerTickMs =
    args.noWait
      ? 0
      : args.clock === "wall"
        ? TICK_SECONDS * 1000
        : speedToWaitPerTickMs(args.speed);
  const clock: SimClock =
    args.clock === "wall"
      ? new WallClock({ startedAtMs: Date.now(), startMinute: startMinuteOfDay, waitPerTickMs })
      : new Clock({ startMinute: args.now ? startMinuteOfDay : DAY_START_MINUTE, waitPerTickMs });
  const totalTicks = args.hours === null ? Number.POSITIVE_INFINITY : Math.round((args.hours * 3600) / TICK_SECONDS);
  const rng = mulberry32(args.seed);

  setCalendarStart(startDate);

  const startDayIndex = Math.floor(clock.gameMinute() / 1440);
  const startPhase = phaseAt(clock.gameMinute() - startDayIndex * 1440);
  console.log(
    `[sim] clock: ${args.clock === "wall" ? "wall (1:1)" : `fast (speed ${args.speed})`}` +
      ` system=${startedAt.toLocaleString("sv-SE")} (local timezone) game=${clock.stamp()} phase=${startPhase.id} day=${startDayIndex}` +
      ` hours=${args.hours ?? "unbounded (runs until the process is killed)"}` +
      `${args.now ? ` (--now ${args.now})` : ""}${args.date ? ` (--date ${args.date})` : ""}`,
  );

  const runId = args.out ?? `${stampId()}-seed${args.seed}-speed${args.speed}`;
  const runDir = join("var", "sim", runId);
  mkdirSync(runDir, { recursive: true });

  const timeline = createWriteStream(join(runDir, "timeline.jsonl"), { flags: "w" });
  const journalPath = join(runDir, "journal.jsonl");
  writeFileSync(journalPath, "", "utf8");
  const journal = new Journal(journalPath);
  const calls = createWriteStream(join(runDir, "calls.jsonl"), { flags: "w" });
  const decisionLog = createWriteStream(join(runDir, "decisions.jsonl"), { flags: "w" });
  const promptLog = createWriteStream(join(runDir, "prompts.jsonl"), { flags: "w" });
  const mailLog = createWriteStream(join(runDir, "mailbox.jsonl"), { flags: "w" });
  const mailbox = new Mailbox((event: MailEvent) => {
    mailLog.write(JSON.stringify(mailEventLine(event)) + "\n");
  });
  let courier: CourierState = startCourier(clock.gameMinute());
  let tvDate = todayDate();
  let tvDay = loadTvDay(TV_DIR, tvDate);
  let tvDayIndex = Math.floor(clock.gameMinute() / 1440);
  const tvFetchDeps = realFetchDeps();
  const refreshTvDay = (date: string): void => {
    void ensureTvDay(date, tvFetchDeps, { dir: TV_DIR, timeoutMs: FETCH_TIMEOUT_MS }).then((result) => {
      if (date !== tvDate) return;
      tvDay = result.day;
      if (result.error) console.log(`[sim] tv: ${date} ${result.error} -> degraded slate`);
      else if (result.fetched) console.log(`[sim] tv: ${date} fetched`);
    });
  };
  if (!tvDay) refreshTvDay(tvDate);

  const archiveStartDate = args.date ?? todayDate();
  let archivedThroughDay = -1;
  const archiveDepth = (dayIndex: number, partial: boolean, diaryText: string | null): void => {
    const date = addDays(archiveStartDate, dayIndex);
    const dayStart = dayIndex * 1440;
    const journal = journalEntries
      .filter((entry) => entry.day === dayIndex)
      .map((entry) => {
        const [hour, minute] = entry.t.split(":").map(Number);
        return {
          time: entry.t.slice(0, 5),
          minute: (hour ?? 0) * 60 + (minute ?? 0),
          text: journalSentence(entry.verb, entry.target, entry.facts),
          verb: entry.verb,
        };
      });
    writeArchive(
      ARCHIVE_DIR,
      buildArchivedDay({
        date,
        run: args.out ?? "run",
        dayIndex,
        partial,
        journal,
        diary: diaryText,
        letters: lettersOfDay(mailbox.all, dayStart, dayStart + 1440),
        tv: tvOfDay(TV_DIR, date),
      }),
    );
    archivedThroughDay = dayIndex;
    console.log(`[sim] archive: ${date} (${journal.length} entries${partial ? ", partial" : ""})`);
  };
  const tvSeen: string[] = [];
  if (args.letter) {
    const parsed = parseLetterPayload({ body: args.letter, from: args.letterFrom });
    if (!parsed.ok) throw new Error(`--letter: ${parsed.reason}`);
    mailbox.queue(parsed.value.from, parsed.value.body, clock.gameMinute());
  }
  const writeCalls: Array<{
    letter: string;
    bodyChars: number;
    truncated: boolean;
    promptTokens: number;
    completionTokens: number;
    ok: boolean;
    unverifiable: readonly import("./letters").UnverifiableAction[];
    softClaims: { readonly count: number; readonly verbs: readonly string[] };
    ownDoingsMentions: number;
    sequencers: readonly string[];
    styleRetried: number;
  }> = [];

  const replay = args.replay ? loadReplay(args.replay) : null;
  const rememberDay = (dayIndex: number): void => {
    if (!persistMemory) return;
    const date = addDays(archiveStartDate, dayIndex);
    if (digestedDates.has(date)) return;
    digestedDates.add(date);
    try {
      appendDigest(
        DIGEST_FILE,
        buildDigest({
          date,
          entries: journalEntries.filter((entry) => entry.day === dayIndex),
          letters: mailbox.all,
          tvDay: loadTvDay(TV_DIR, date),
        }),
      );
      console.log(`[sim] memory: ${date} -> ${DIGEST_FILE}`);
    } catch (error) {
      console.log(`[sim] memory: ${date} not written (${(error as Error).message})`);
    }
  };
  const writeDayDiary = async (dayIndex: number, partial: boolean): Promise<string> => {
    const entries = journalEntries.filter((entry) => entry.day === dayIndex && !isBoundaryVerb(entry.verb));
    let text = "";
    try {
      const result = await writeDiary(diaryLlm, entries, [], {
        maxTokens: 420,
        objectLabels: WORLD.objects.map((object) => object.label),
      });
      text = result.text.trim();
    } catch {
      text = "";
    }
    archiveDepth(dayIndex, partial, text.length > 0 ? text : null);
    rememberDay(dayIndex);
    return text;
  };

  const diaryLlm = args.replay || args.noLlm
    ? null
    : new LlamaClient({
        baseUrl: args.llmUrl,
        timeoutMs: args.timeoutMs,
        temperature: args.temperature,
        maxTokens: args.maxTokens,
        seed: args.seed,
      });
  const llm = args.replay || args.noLlm
    ? null
    : new LlamaClient({
        baseUrl: args.llmUrl,
        timeoutMs: args.timeoutMs,
        temperature: args.temperature,
        maxTokens: args.maxTokens,
        seed: args.seed,
      });
  const letterLlm = args.replay || args.noLlm
    ? null
    : new LlamaClient({
        baseUrl: args.llmUrl,
        timeoutMs: args.timeoutMs,
        temperature: LETTER_TEMPERATURE,
        maxTokens: args.maxTokens,
        seed: args.seed,
      });

  const snapshotLive = (): LiveSnapshot => ({
    sentence: (state.activity === null && !(state.move && state.pending) ? "Nothing in particular." : null) ?? (state.move && state.pending
      ? liveSentence({ goingTo: state.pending.target })
      : state.activity
        ? liveSentence({ verb: state.activity.verb, target: state.activity.target })
        : null) ?? "Resting.",
    time: clock.stamp().slice(0, 5),
    gameMinute: clock.gameMinute(),
    speed: args.speed,
    today: todaySentence(
      dateOfDay(Math.floor(clock.gameMinute() / 1440)),
      headerWeatherLabel(clock.gameMinute(), args.seed),
    ),
    needs: snapshot(state.needs) as unknown as Record<string, number>,
    activity: state.activity ? { verb: state.activity.verb, target: state.activity.target, startMinute: activityStartMinute } : null,
    goingTo: state.move && state.pending ? state.pending.target : null,
    degraded,
    pos: [round(state.pos.x), round(state.pos.y)],
    tv: tvDay?.slots ?? null,
    dayClosed,
  });
  let diaryText = "";
  const liveRows: JournalEvent[] = [];
  const hub = createHub(snapshotLive, () => diaryText, () => liveRows, {
    view: () => lettersView(mailbox, clock.gameMinute(), courier.nextDelivery),
    post: (payload) => {
      const result = receiveLetter(mailbox, payload, clock.gameMinute(), courier.nextDelivery);
      saveDay("letter-posted");
      return result;
    },
  });
  if (args.serve) {
    const server = await startLiveServer({ port: args.port, hub, distDir: join("dist") });
    console.log(`[sim] live at http://127.0.0.1:${args.port}/  (/state /stream /diary /letters)`);
    process.on("SIGINT", () => {
      closeWorld("sigint");
      server.close();
      process.exit(0);
    });
    process.on("SIGTERM", () => {
      closeWorld("sigterm");
      process.exit(0);
    });
  }

  const state: SimState = {
    pos: nav.approachPoint("bed"),
    needs: { ...INITIAL_NEEDS },
    activity: null,
    move: null,
    pending: null,
    phaseId: phaseAt(DAY_START_MINUTE).id,
    decisions: 0,
    lastDecisionMinute: DAY_START_MINUTE,
  };
  const startNeeds: Needs = { ...state.needs };

  const journalEntries: JournalEntry[] = [];
  const callRecords: CallRecord[] = [];
  const decisionRecords: DecisionRecord[] = [];
  const weatherSeen: string[] = [];
  const effectSeen = new Map<string, number>();
  let lastWeatherBand = -1;
  let lastHardNeed: string | null = null;
  let replayIndex = 0;
  let previousNeeds: Needs = { ...state.needs };
  let degraded = false;
  let actions = 0;
  let arrivals = 0;
  let deliveredCount = 0;
  let collectedCount = 0;
  let lastDecisionMinute = DAY_START_MINUTE;
  let activityStartMinute = DAY_START_MINUTE;
  let activityStartStamp = "";
  let activityStartDay = 0;
  let lastInterruptMinute = -999;
  let lastCompleted: { verb: string; target: string } | null = null;
  let idleUntil = -1;
  let dayClosed = false;
  const usedToday: Record<string, number> = {};
  const whysByVerb = new Map<string, string[]>();

  const persistDay = args.serve && !args.out;
  const persistMemory = persistDay;
  const digestedDates = new Set<string>();
  const memoryInPrompt = persistMemory && process.env.ARIA_MEMORY !== "0";
  const memoryForDay = (dayIndex: number): string | undefined => {
    if (!memoryInPrompt || dayIndex <= 0) return undefined;
    const yesterday = addDays(archiveStartDate, dayIndex - 1);
    const today = addDays(archiveStartDate, dayIndex);
    const archived = readArchive(ARCHIVE_DIR, yesterday);
    const diary = archived?.diary && archived.diary.trim().length > 0 ? archived.diary : null;
    const digests = readDigests(DIGEST_FILE)
      .filter((digest) => digest.date < today)
      .slice(-MEMORY_DAYS);
    return composeMemoryBlock({ diary, digests }) ?? undefined;
  };
  process.on("exit", () => { if (args.serve && !args.out) { try { saveDay("exit"); } catch {  } } });
  let liveRowStart = 0;
  let lastSaveMs = Date.now();
  const dayIndexNow = (): number => Math.floor(clock.gameMinute() / 1440);
  const saveDay = (reason: string): void => {
    if (!persistDay) return;
    const dayIndex = dayIndexNow();
    const date = addDays(archiveStartDate, dayIndex);
    try {
      writeDayFile({
        version: 1,
        date,
        dayClosed,
        journal: journalEntries.filter((entry) => entry.day === dayIndex),
        liveRows: liveRows.slice(liveRowStart),
        letters: mailbox.snapshot(),
        courier,
        needs: snapshot(state.needs) as unknown as Record<string, number>,
        pos: [state.pos.x, state.pos.y] as const,
        activity: state.activity
          ? {
              verb: state.activity.verb,
              target: state.activity.target,
              minutesLeft: state.activity.minutesLeft,
              totalMinutes: state.activity.totalMinutes,
              startMinute: activityStartMinute,
              startStamp: activityStartStamp,
              startDay: activityStartDay,
            }
          : null,
        lastDecisionMinute,
        idleUntil,
        pending: state.pending ? { ...state.pending } : null,
        savedAt: new Date().toISOString(),
      });
      lastSaveMs = Date.now();
      if (reason !== "periodic") {
        const entries = journalEntries.filter((entry) => entry.day === dayIndex).length;
        console.log(`[sim] day: saved var/day/${date}.json (${entries} entries, ${mailbox.all.length} letters, reason=${reason})`);
      }
    } catch (error) {
      console.log(`[sim] day: save failed (${(error as Error).message})`);
    }
  };

  if (persistDay) {
    const date = addDays(archiveStartDate, dayIndexNow());
    const file = readDayFile(date);
    if (file) {
      mailbox.restore(file.letters);
      courier = file.courier;
      Object.assign(state.needs, file.needs);
      state.pos = { x: file.pos[0], y: file.pos[1] };
      dayClosed = file.dayClosed;
      lastDecisionMinute = file.lastDecisionMinute ?? lastDecisionMinute;
      idleUntil = file.idleUntil ?? idleUntil;
      state.pending = file.pending ? { ...file.pending } : null;
      const fileDayIndex = file.journal.reduce(
        (max, entry) => Math.max(max, entry.day ?? 0),
        file.activity ? file.activity.startDay : 0,
      );
      const dayShift = dayIndexNow() - fileDayIndex;
      for (const entry of file.journal) {
        if (entry.verb === "SLEEP") continue;
        journalEntries.push({ ...entry, day: (entry.day ?? 0) + dayShift });
      }
      for (const row of file.liveRows) {
        if (/^slept\b/.test(row.sentence)) continue;
        liveRows.push(row);
      }
      if (file.activity) {
        const startedAt = file.activity.startMinute + dayShift * 1440;
        const minutesLeft = resumedMinutesLeft(startedAt, file.activity.totalMinutes, clock.gameMinute());
        state.activity = {
          verb: file.activity.verb,
          target: file.activity.target,
          minutesLeft,
          totalMinutes: file.activity.totalMinutes,
        };
        activityStartMinute = startedAt;
        activityStartStamp = file.activity.startStamp;
        activityStartDay = file.activity.startDay + dayShift;
        if (minutesLeft <= 0) {
          console.log(
            `[sim] day: restored activity ${file.activity.verb}@${file.activity.target} was due ` +
              `${Math.round(-minutesLeft)} min before this start -> completing it now`,
          );
        }
      }
      previousNeeds = { ...state.needs };
      console.log(
        `[sim] day: restored ${dayFilePath(date)} (${file.journal.length} journal entries, ` +
          `${file.letters.letters.length} letters, dayClosed=${file.dayClosed})`,
      );
    } else {
      console.log(`[sim] day: no ${dayFilePath(date)} yet, starting a fresh day`);
    }
  }
  const startAsleep =
    args.clock === "wall" && (startMinuteOfDay >= SLEEP_NODE_MINUTE || startMinuteOfDay < DAY_START_MINUTE);
  if (startAsleep) {
    const sleepStart = startMinuteOfDay >= SLEEP_NODE_MINUTE ? SLEEP_NODE_MINUTE : SLEEP_NODE_MINUTE - 1440;
    const wakeAt = DAY_START_MINUTE;
    const wakeAbsolute = startMinuteOfDay >= SLEEP_NODE_MINUTE ? 1440 + wakeAt : wakeAt;
    const minutesLeft = Math.max(1, wakeAbsolute - clock.gameMinute()) + TICK_SECONDS / 60;
    state.activity = {
      verb: "SLEEP",
      target: "bed",
      minutesLeft,
      totalMinutes: Math.max(minutesLeft, wakeAbsolute - sleepStart),
    };
    activityStartMinute = sleepStart;
    activityStartStamp = `${String(Math.floor(((sleepStart % 1440) + 1440) % 1440 / 60)).padStart(2, "0")}:00:00`;
    activityStartDay = Math.floor(sleepStart / 1440);
    if (startMinuteOfDay >= SLEEP_NODE_MINUTE) {
      dayClosed = true;
      archiveDepth(0, true, null);
      console.log(`[sim] start: past bedtime (${args.now ?? "now"}) -> day 0 closed, archived partial`);
    }
  }
  console.log(
    `[sim] start: ${startAsleep ? "asleep (wakes 07:00)" : "awake"} game=${clock.stamp()}` +
      ` phase=${phaseAt(clock.gameMinute() - startDayIndex * 1440).id} day=${startDayIndex} dayClosed=${dayClosed}`,
  );

  const pushCall = (record: CallRecord): void => {
    callRecords.push(record);
    calls.write(JSON.stringify(record) + "\n");
    if (record.degraded) degraded = true;
  };

  const journalLine = (
    day: number,
    startedAt: string,
    activity: Activity,
    actualMinutes: number,
    facts: string[],
    needsAfter: Needs,
  ): void => {
    const entry: JournalEntry = {
      t: startedAt,
      day,
      verb: activity.verb,
      target: activity.target,
      minutes: Math.max(0, Math.round(actualMinutes)),
      planned_minutes: activity.totalMinutes,
      facts,
      state_after: snapshot(needsAfter),
    };
    if (activity.verb === "PASS") return;
    journal.append(entry);
    journalEntries.push(entry);
    const liveEvent = { time: entry.t.slice(0, 5), sentence: journalSentence(entry.verb, entry.target, entry.facts) };
    liveRows.push(liveEvent);
    hub.emitJournal(liveEvent);
    saveDay("journal");
  };

  const hasBoundary = (verb: string, day: number): boolean =>
    journalEntries.some((entry) => entry.day === day && entry.verb === verb);

  const boundaryEntry = (verb: string, day: number, stamp: string): { entry: JournalEntry; live: JournalEvent } => {
    const entry: JournalEntry = {
      t: stamp,
      day,
      verb,
      target: "bed",
      minutes: 0,
      planned_minutes: 0,
      facts: [],
      state_after: snapshot(state.needs),
    };
    return {
      entry,
      live: { time: entry.t.slice(0, 5), sentence: journalSentence(entry.verb, entry.target, entry.facts) },
    };
  };

  const boundaryLine = (verb: string, day: number, stamp: string): void => {
    const { entry, live } = boundaryEntry(verb, day, stamp);
    journal.append(entry);
    journalEntries.push(entry);
    liveRows.push(live);
    hub.emitJournal(live);
    saveDay("boundary");
    console.log(`[sim] boundary: ${verb} day=${day} at ${entry.t}`);
  };

  const insertWakeBefore = (day: number, stamp: string, before: JournalEntry): void => {
    const { entry, live } = boundaryEntry(BOUNDARY_WAKE, day, stamp);
    journal.append(entry);
    const index = journalEntries.indexOf(before);
    if (index >= 0) journalEntries.splice(index, 0, entry);
    else journalEntries.push(entry);
    liveRows.splice(liveRowStart, 0, live);
    hub.emitJournal(live);
    saveDay("boundary");
    console.log(`[sim] boundary: ${BOUNDARY_WAKE} day=${day} at ${entry.t} (backfilled before the day's first line ${before.t})`);
  };

  const oneMinuteBefore = (stamp: string): string => {
    const [hour, minute, second] = stamp.split(":").map(Number);
    const seconds = Math.max(0, (hour ?? 0) * 3600 + (minute ?? 0) * 60 + (second ?? 0) - 60);
    return formatStamp(seconds);
  };

  const wakeDay = Math.floor(clock.gameMinute() / 1440);
  const awakeNow = startMinuteOfDay >= DAY_START_MINUTE && startMinuteOfDay < SLEEP_NODE_MINUTE;
  if (awakeNow && !startAsleep && !hasBoundary(BOUNDARY_WAKE, wakeDay)) {
    const firstToday = journalEntries.find((entry) => entry.day === wakeDay);
    if (firstToday) {
      insertWakeBefore(wakeDay, oneMinuteBefore(firstToday.t), firstToday);
    } else {
      boundaryLine(BOUNDARY_WAKE, wakeDay, formatStamp(DAY_START_MINUTE * 60));
    }
  }

  const closeWorld = (reason: string): void => {
    if (state.activity) {
      const stopped = state.activity;
      journalLine(
        activityStartDay,
        activityStartStamp,
        stopped,
        actualMinutesFrom(activityStartMinute, clock.gameMinute()),
        [stoppedPhrase(stopped.verb, stopped.target), "stopped early: the world was closed"],
        state.needs,
      );
      state.activity = null;
    }
    saveDay(reason);
    console.log(`[sim] world closed (${reason}) game=${clock.stamp()}`);
  };

  for (let tick = 0; tick < totalTicks; tick += 1) {
    const absoluteMinute = clock.gameMinute();
    const dayIndex = Math.floor(absoluteMinute / 1440);
    const minuteOfDay = absoluteMinute - dayIndex * 1440;


    if (dayIndex !== tvDayIndex) {
      void writeDayDiary(dayIndex - 1, false);
      tvDate = addDays(tvDate, dayIndex - tvDayIndex);
      tvDayIndex = dayIndex;
      tvDay = null;
      console.log(`[sim] tv: new day ${tvDate}, fetching`);
      refreshTvDay(tvDate);
      liveRowStart = liveRows.length;
      for (const verb of Object.keys(usedToday)) delete usedToday[verb];
    }
    const stamp = clock.stamp();
    const asleep = state.activity?.verb === "SLEEP";
    state.needs = drift(state.needs, TICK_SECONDS / 3600, asleep);

    const band = bandOf(minuteOfDay);
    if (band !== lastWeatherBand) {
      lastWeatherBand = band;
      weatherSeen.push(weatherAt(minuteOfDay, args.seed));
    }

    let event: TimelineLine["event"] = "tick";
    let note: string | undefined;
    let decisionLine: TimelineLine["decision"];

    const courierRun = courierTick(mailbox, courier, absoluteMinute);
    courier = courierRun.state;
    if (courierRun.delivered.length > 0 || courierRun.collected.length > 0) saveDay("mail");
    let mailNote: TimelineLine["mail"];
    if (courierRun.delivered.length > 0 || courierRun.collected.length > 0) {
      deliveredCount += courierRun.delivered.length;
      collectedCount += courierRun.collected.length;
      mailNote = {
        delivered: courierRun.delivered.map((letter) => letter.id),
        collected: courierRun.collected.map((letter) => letter.id),
      };
    }

    if (state.move) {
      const step = WALK_SPEED_U_PER_S * TICK_SECONDS;
      state.move.traveledU = Math.min(state.move.lengthU, state.move.traveledU + step);
      const { pos, remainingU } = positionAt(state.move.path, state.move.traveledU);
      state.pos = pos;
      if (remainingU <= 1e-6) {
        state.move = null;
        event = "arrive";
        arrivals += 1;
      }
    }

    if (!state.move && state.pending && state.activity === null) {
      if (nav.distanceToObject(state.pending.target, state.pos) <= 1.5) {
        const spec = specFor(state.pending.verb, state.pending.target);
        if (spec) {
          const minutes = spec.verb === "SLEEP" ? minutesUntilWake(minuteOfDay) + TICK_SECONDS / 60 : seededMinutes(spec, rng);
          state.activity = { verb: spec.verb, target: spec.target, minutesLeft: minutes, totalMinutes: minutes };
          activityStartMinute = clock.gameMinute();
          activityStartStamp = stamp;
          activityStartDay = dayIndex;
          if (spec.verb === "SLEEP" && !dayClosed && minuteOfDay >= SLEEP_NODE_MINUTE) {
            dayClosed = true;
            if (!hasBoundary(BOUNDARY_SLEEP, dayIndex)) boundaryLine(BOUNDARY_SLEEP, dayIndex, stamp);
            console.log(`[sim] sleep at ${stamp}: closing day ${dayIndex}, writing the diary`);
            void writeDayDiary(dayIndex, false);
          }
          event = "act";
          note = state.pending.why;
          if (spec.verb !== "SLEEP") actions += 1;
          previousNeeds = { ...state.needs };
          state.pending = null;
        }
      } else {
        const path = nav.findPath(state.pos, nav.approachPoint(state.pending.target)) ?? [state.pos];
        state.move = { path, traveledU: 0, lengthU: pathLength(path) };
      }
    }

    if (state.activity) {
      state.activity.minutesLeft -= TICK_SECONDS / 60;
      if (state.activity.minutesLeft <= 1e-9) {
        const done = state.activity;
        const spec = specFor(done.verb, done.target);
        const finishedMinute = clock.gameMinute();
        const actualMinutes = actualMinutesFrom(activityStartMinute, finishedMinute);
        const facts: string[] = [];
        let applied = state.needs;
        if (spec) {
          const outcome = spec.effect(state.needs, rng);
          applied = outcome.needs;
          facts.push(...outcome.facts);
          for (const fact of outcome.facts) effectSeen.set(fact, (effectSeen.get(fact) ?? 0) + 1);
        }
        if (done.verb === "CHECK MAIL") {
          const taken = mailbox.take(finishedMinute);
          facts.push(
            taken.length === 0
              ? "nothing there"
              : taken.length === 1
                ? "picked up 1 letter"
                : `picked up ${taken.length} letters`,
          );
        } else if (done.verb === "READ MAIL") {
          const read = mailbox.read(finishedMinute);
          if (read) facts.push(`from ${read.from}`);
        } else if (done.verb === "WATCH") {
          const minuteOfDayStart = activityStartMinute - activityStartDay * 1440;
          const slot = currentSlot(minuteOfDayStart);
          if (slot) {
            const entry = entryFor(tvDay, slot);
            tvSeen.push(broadcastPromptLine(slot, entry));
            while (tvSeen.length > 2) tvSeen.shift();
          } else {
            facts.push("nothing was on");
          }
        } else if (done.verb === "WRITE LETTER") {
          const original = mailbox.nextToReply();
          if (original) {
            const factPool = recentDoings(
              journalEntries
                .slice(-FACT_CANDIDATES)
                .map((entry) => journalSentence(entry.verb, entry.target, entry.facts)),
            );
            const draft = await draftReply(letterLlm, original, {
              maxTokens: args.letterTokens,
              nowIso: () => new Date().toISOString(),
              facts: factPool,
              onPrompt: (messages) => {
                promptLog.write(
                  JSON.stringify({ t: stamp, trigger: "write-letter", letter: original.id, messages }) + "\n",
                );
              },
            });
            for (const call of draft.calls) pushCall(call);
            if (draft.ok) {
              mailbox.reply(original, finishedMinute, draft.text, draft.unverifiable, {
                ownDoingsMentions: draft.ownDoingsMentions,
                sequencers: draft.sequencers,
                styleRetried: draft.styleRetried,
                softClaims: draft.softClaims,
              });
              facts.push(`a reply for ${original.from}`);
            } else {
              facts.push("nothing was written");
            }
            const lastCall = draft.calls.at(-1);
            writeCalls.push({
              letter: original.id,
              bodyChars: draft.bodyChars,
              truncated: draft.truncated,
              promptTokens: lastCall?.promptTokens ?? 0,
              completionTokens: lastCall?.completionTokens ?? 0,
              ok: draft.ok,
              unverifiable: draft.unverifiable,
              softClaims: draft.softClaims,
              ownDoingsMentions: draft.ownDoingsMentions,
              sequencers: draft.sequencers,
              styleRetried: draft.styleRetried,
            });
          }
        }
        const changes = diffFacts(previousNeeds, applied);
        facts.push(...changes);
        state.needs = applied;
        if (done.verb === "SLEEP") {
          dayClosed = false;
          if (!hasBoundary(BOUNDARY_WAKE, dayIndex)) {
            boundaryLine(BOUNDARY_WAKE, dayIndex, stamp);
          }
        } else {
          usedToday[done.verb] = (usedToday[done.verb] ?? 0) + 1;
          journalLine(activityStartDay, activityStartStamp, done, actualMinutes, facts, applied);
          lastCompleted = { verb: done.verb, target: done.target };
        }
        state.activity = null;
        event = "done";
        lastDecisionMinute = absoluteMinute;
      }
    }

    let skeletonWork = false;
    if (
      !state.move &&
      state.activity === null &&
      state.pending === null &&
      minuteOfDay >= CHECK_MAIL_MINUTE &&
      !mailbox.hasChecked(dayIndex) &&
      phaseAt(minuteOfDay).id !== "night"
    ) {
      state.pending = {
        verb: "CHECK MAIL",
        target: "mailbox",
        why: "it is a quarter to ten and the post has come",
        source: "skeleton",
      };
      mailbox.markChecked(absoluteMinute);
      skeletonWork = true;
      event = "decide";
      note = "skeleton: the 09:45 mailbox check";
      decisionLine = {
        verb: "CHECK MAIL",
        target: "mailbox",
        source: "skeleton",
        attempts: 0,
        why: "it is a quarter to ten and the post has come",
      };
      decisionLog.write(
        JSON.stringify({
          tick,
          verb: "CHECK MAIL",
          target: "mailbox",
          why: "it is a quarter to ten and the post has come",
          source: "skeleton",
          trigger: "skeleton",
          attempts: 0,
        }) + "\n",
      );
    }

    const decided = nextTrigger({
      needs: state.needs,
      hasActivity: state.activity !== null,
      hasMove: state.move !== null,
      hasPending: state.pending !== null,
      currentVerb: state.activity?.verb ?? null,
      pendingVerb: state.pending?.verb ?? null,
      lastInterruptMinute,
      minuteOfDay,
      absoluteMinute,
      lastDecisionMinute,
      lastHardNeed,
    });
    lastHardNeed = decided.hardNeedNow;
    let trigger = decided.trigger;
    if (!trigger && idleUntil > 0 && absoluteMinute >= idleUntil) trigger = "idle";
    if (decided.interrupt) {
      const stopped = state.activity!;
      journalLine(
        activityStartDay,
        activityStartStamp,
        stopped,
        actualMinutesFrom(activityStartMinute, clock.gameMinute()),
        [
          stoppedPhrase(stopped.verb, stopped.target),
          stopped.verb === "SLEEP" ? "stopped early: something woke her" : "stopped early: something needed her first",
        ],
        state.needs,
      );
      state.activity = null;
      lastInterruptMinute = absoluteMinute;
      event = "interrupt";
      note = "hard need";
    }
    if (trigger === "idle" && event === "done") trigger = "done";

    if (trigger && !skeletonWork) {
      const phase = phaseAt(minuteOfDay);
      const recent = journalEntries.slice(-3);
      const allowedSet = new Set(phase.allowed);
      const mailNow = mailOptions(mailbox).filter((spec) => allowedSet.has(spec.verb));
      const isJustDone = (spec: ActionSpec): boolean =>
        lastCompleted !== null && spec.verb === lastCompleted.verb && spec.target === lastCompleted.target;
      const cappedOut = (spec: ActionSpec): boolean =>
        spec.maxPerDay !== undefined && (usedToday[spec.verb] ?? 0) >= spec.maxPerDay;

      const inPhaseAll = [...availableActions(state.needs).filter((spec) => allowedSet.has(spec.verb)), ...mailNow];
      const usable = inPhaseAll.filter((spec) => !cappedOut(spec));
      const fresh = usable.filter((spec) => !isJustDone(spec));
      const pool = fresh;

      const hardNow = decided.hardNeedNow;
      const remedyVerbs = hardNow ? (REMEDY[hardNow] ?? []) : [];
      const candidates = [...pool].sort(
        (left, right) => Number(remedyVerbs.includes(right.verb)) - Number(remedyVerbs.includes(left.verb)),
      );

      if (candidates.length > 0) {
        const memory = memoryForDay(dayIndex);
        const replayed = replay && replayIndex < replay.length ? replay[replayIndex++]! : null;
        let task: { verb: string; target: string; why: string; source: string };
        let attempts = 1;
        let outcome: Awaited<ReturnType<typeof decide>> | null = null;
        if (replayed) {
          task = { verb: replayed.verb, target: replayed.target, why: replayed.why, source: "model" };
        } else {
          outcome = await decide(llm, {
            minuteOfDay,
            world: WORLD,
            needs: state.needs,
            pos: state.pos,
            recent,
            options: candidates,
            ...(tvSeen.length > 0 ? { television: [...tvSeen] } : {}),
            ...(memory ? { memory } : {}),
          }, {
            nowIso: () => new Date().toISOString(),
            maxTokens: args.maxTokens,
            onPrompt: (messages) => {
              promptLog.write(JSON.stringify({ t: stamp, trigger, messages }) + "\n");
            },
            previousWhys: Object.fromEntries(whysByVerb),
          });
          task = outcome.task;
          attempts = outcome.attempts;
          for (const call of outcome.calls) pushCall(call);
        }
        state.decisions += 1;
        lastDecisionMinute = minuteOfDay;
        decisionLine = { verb: task.verb, target: task.target, source: task.source, attempts, why: task.why };
        const record = {
          tick,
          verb: task.verb,
          target: task.target,
          why: task.why,
          source: task.source,
          trigger,
          attempts,
          ...(task.source === "fallback"
            ? { reason: outcome?.rejected.at(-1)?.reason ?? "no valid reply", raw: outcome?.lastRaw ?? "", rejected: outcome?.rejected ?? [] }
            : {}),
        };
        decisionRecords.push(record);
        decisionLog.write(JSON.stringify(record) + "\n");
        if (task.source === "model") {
          const list = whysByVerb.get(task.verb) ?? [];
          list.push(task.why);
          whysByVerb.set(task.verb, list);
        }
        state.pending = { verb: task.verb, target: task.target, why: task.why, source: task.source };
        if (event === "tick") event = "decide";
        idleUntil = -1;
      } else {
        state.activity = null;
        idleUntil = absoluteMinute + 120;
        if (event === "tick") event = "idle";
        note = "idle";
      }
    }

    if (!dayClosed && minuteOfDay >= SLEEP_NODE_MINUTE) {
      dayClosed = true;
      if (!hasBoundary(BOUNDARY_SLEEP, dayIndex)) boundaryLine(BOUNDARY_SLEEP, dayIndex, stamp);
      console.log(`[sim] bedtime at ${clock.stamp()}: closing day ${dayIndex}, writing the diary`);
      void writeDayDiary(dayIndex, false);
    }

    const line: TimelineLine = {
      t: stamp,
      tick,
      day: dayIndex,
      pos: [round(state.pos.x), round(state.pos.y)],
      event,
      activity: state.activity ? { verb: state.activity.verb, target: state.activity.target } : null,
      goingTo: state.move && state.pending ? state.pending.target : null,
      needs: snapshot(state.needs),
      degraded,
      ...(decisionLine ? { decision: decisionLine } : {}),
      ...(note ? { note } : {}),
      ...(mailNote ? { mail: mailNote } : {}),
    };
    timeline.write(JSON.stringify(line) + "\n");
    if (args.serve && (event === "act" || event === "decide" || event === "arrive" || event === "done" || event === "interrupt")) {
      hub.emitState();
    }

    if (persistDay && Date.now() - lastSaveMs >= 10_000) saveDay("periodic");
    clock.advance();
    if (waitPerTickMs > 0) await clock.wait();
  }

  saveDay("end");
  timeline.end();
  calls.end();
  decisionLog.end();
  promptLog.end();

  if (state.activity) {
    const cut = state.activity;
    const actualMinutes = actualMinutesFrom(activityStartMinute, clock.gameMinute());
    const facts = cut.verb === "SLEEP"
      ? ["slept until the day closed", `energy ${snapshot(previousNeeds).energy} → ${snapshot(state.needs).energy}`]
      : [
          stoppedPhrase(cut.verb, cut.target),
          clock.gameMinute() >= 1440 ? "stopped early: the day ended before this finished" : "stopped mid-way",
        ];
    journalLine(activityStartDay, activityStartStamp, cut, actualMinutes, facts, state.needs);
    if (cut.verb === "SLEEP") effectSeen.set("slept it off", (effectSeen.get("slept it off") ?? 0) + 1);
  }

  const lastDay = Math.floor(clock.gameMinute() / 1440);
  const diary = await writeDiary(diaryLlm, journalEntries.filter((entry) => entry.day === lastDay && !isBoundaryVerb(entry.verb)), [], {
    maxTokens: 420,
    objectLabels: WORLD.objects.map((object) => object.label),
  });
  const diaryBanned = diary.issues.banned;
  diaryText = diary.text.trim();
  writeFileSync(join(runDir, "diary.md"), diaryText + "\n", "utf8");
  if (lastDay > archivedThroughDay) archiveDepth(lastDay, true, diaryText || null);

  const interrupted = (entry: JournalEntry): boolean =>
    entry.facts.some((fact) => /left it half done|woke up|the day ended|stopped mid-way|stopped early/.test(fact));
  const grouped = journalEntries
    .filter((entry) => !isBoundaryVerb(entry.verb))
    .reduce((map, entry) => {
    const bucket = map.get(entry.verb) ?? { all: 0, completed: [] as number[], interrupted: 0 };
    bucket.all += 1;
    if (interrupted(entry)) bucket.interrupted += 1;
    else bucket.completed.push(entry.minutes);
    map.set(entry.verb, bucket);
    return map;
  }, new Map<string, { all: number; completed: number[]; interrupted: number }>());
  const durationTable = [...grouped.entries()].map(([verb, bucket]) => {
    const list = bucket.completed.length > 0 ? bucket.completed : [0];
    const spec = [...new Set(WORLD.objects.flatMap((o) => (o.verbs.includes(verb) ? [specFor(verb, o.id)] : [])))].find(
      (entry): entry is ActionSpec => entry !== null && entry !== undefined,
    );
    const total = list.reduce((sum, value) => sum + value, 0);
    return {
      verb,
      count: bucket.all,
      completed: bucket.completed.length,
      interrupted: bucket.interrupted,
      totalMinutes: total,
      averageMinutes: round(total / list.length),
      expectedMinutes: spec ? round((spec.minutes[0] + spec.minutes[1]) / 2) : null,
      expectedRange: spec ? [spec.minutes[0], spec.minutes[1]] : null,
      min: Math.min(...list),
      max: Math.max(...list),
    };
  });
  const grandTotal = durationTable.reduce((sum, row) => sum + row.totalMinutes, 0);
  const shareTable = durationTable
    .map((row) => ({ verb: row.verb, minutes: row.totalMinutes, share: grandTotal > 0 ? round(row.totalMinutes / grandTotal) : 0 }))
    .sort((a, b) => b.share - a.share);

  const latencies = callRecords.filter((call) => call.ok).map((call) => call.latencyMs).sort((a, b) => a - b);
  const mailLetters = letterRecords(mailbox);
  writeFileSync(
    join(runDir, "letters.jsonl"),
    mailLetters.map((letter) => JSON.stringify(letter)).join("\n") + (mailLetters.length > 0 ? "\n" : ""),
    "utf8",
  );
  const mailSummary = {
    counts: {
      in: mailLetters.filter((letter) => letter.direction === "in").length,
      out: mailLetters.filter((letter) => letter.direction === "out").length,
      waiting: mailbox.all.filter(
        (letter) => letter.direction === "in" && letter.readAt !== null && letter.repliedAt === null,
      ).length,
    },
    delivered: deliveredCount,
    collected: collectedCount,
    checks: journalEntries.filter((entry) => entry.verb === "CHECK MAIL").length,
    reads: journalEntries.filter((entry) => entry.verb === "READ MAIL").length,
    writes: mailLetters.filter((letter) => letter.direction === "out").length,
    flagged: mailLetters.filter((letter) => (letter.unverifiable ?? []).length > 0).length,
    writeAttempts: journalEntries.filter((entry) => entry.verb === "WRITE LETTER").length,
    nextDelivery: courier.nextDelivery,
    nextPickup: courier.nextPickup,
    writeCalls,
    letters: mailLetters,
  };
  const summary = {
    run: runId,
    seed: args.seed,
    speed: args.speed,
    waitPerTickMs,
    hours: args.hours,
    ticks: totalTicks,
    startMinute: DAY_START_MINUTE,
    llmUrl: args.llmUrl,
    decisions: state.decisions,
    actions,
    arrivals,
    modelCalls: callRecords.length,
    degradedCalls: callRecords.filter((call) => call.degraded).length,
    latencyP50: percentile(latencies, 0.5),
    latencyP95: percentile(latencies, 0.95),
    promptTokens: callRecords.reduce((sum, call) => sum + call.promptTokens, 0),
    completionTokens: callRecords.reduce((sum, call) => sum + call.completionTokens, 0),
    stateStart: snapshot(startNeeds),
    stateEnd: snapshot(state.needs),
    durationTable,
    shareTable,
    distinctVerbs: durationTable.length,
    effectCounts: Object.fromEntries(effectSeen),
    weatherSeen,
    mail: mailSummary,
    diary: {
      ok: diary.ok,
      degraded: diary.degraded,
      sentences: diary.issues.sentences,
      hasClockTime: diary.issues.hasClockTime,
      reflective: diary.issues.reflective,
      banned: diaryBanned,
      attempts: diary.attempts,
      error: diary.error ?? null,
    },
    finalPos: [round(state.pos.x), round(state.pos.y)],
    finalLocation: locationPhrase(WORLD, state.pos.x, state.pos.y),
  };
  writeFileSync(join(runDir, "run.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");
  writeFileSync(
    join(runDir, "state.json"),
    JSON.stringify({ pos: state.pos, needs: state.needs, phase: phaseAt(clock.gameMinute() % 1440).id }, null, 2) + "\n",
    "utf8",
  );
  mailLog.end();

  console.log(`[sim] ${runDir}`);
  console.log(`[sim] decisions=${state.decisions} actions=${actions} calls=${callRecords.length} degradedCalls=${summary.degradedCalls}`);
  console.log(`[sim] state ${JSON.stringify(summary.stateStart)} -> ${JSON.stringify(summary.stateEnd)}`);
  console.log(`[sim] verbs ${summary.distinctVerbs}: ${durationTable.map((row) => `${row.verb}x${row.count}(${row.averageMinutes}m)`).join(" ")}`);
  console.log(
    `[sim] mail in=${mailSummary.counts.in} out=${mailSummary.counts.out} waiting=${mailSummary.counts.waiting} ` +
      `delivered=${mailSummary.delivered} collected=${mailSummary.collected} ` +
      `checks=${mailSummary.checks} reads=${mailSummary.reads} writes=${mailSummary.writes} attempts=${mailSummary.writeAttempts} ` +
      `flagged=${mailSummary.flagged}`,
  );
  console.log(`[sim] diary ok=${diary.ok} sentences=${diary.issues.sentences} clock=${diary.issues.hasClockTime} banned=${diaryBanned.join(",") || "-"}`);
  if (state.decisions === 0) {
    console.error("[sim] no decision was made");
    process.exit(1);
  }
  if (args.serve) {
    console.log("[sim] run finished; keeping the live service up (Ctrl+C to stop)");
    await new Promise<void>(() => {});
  }
}

void main().catch((error) => {
  console.error("[sim] failed:", error);
  process.exit(1);
});
