
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { findBannedIn } from "./banned";
import { dayIndexOfDate, shortDateLabel } from "./dates";
import { isBoundaryVerb, type JournalEntry } from "./journal";
import type { Letter } from "./letters";
import { TV_SLOTS, type SlotId, type TvDay } from "./tv";

export const DIGEST_DIR = join("var", "memory");
export const DIGEST_FILE = join(DIGEST_DIR, "digest.jsonl");

export interface DigestLetterIn {
  readonly from: string;
  readonly gist: string;
}

export interface Digest {
  readonly date: string;
  readonly actions: Readonly<Record<string, number>>;
  readonly outcomes: readonly string[];
  readonly tv: Partial<Record<SlotId, string>>;
  readonly letters: {
    readonly in: readonly DigestLetterIn[];
    readonly out: number;
    readonly unanswered: number;
  };
  readonly unresolved: readonly string[];
}

export const GIST_LIMIT = 80;

const LEDGER_VERB: Readonly<Record<string, string>> = {
  SLEEP: "slept",
  BATHE: "washed",
  COOK: "cooked",
  EAT: "ate",
  "WASH UP": "washed up",
  SIT: "sat down",
  WATCH: "watched television",
  FISH: "fished",
  TEND: "tended the garden",
  "CHECK MAIL": "checked the mailbox",
  "READ MAIL": "read a letter",
  "WRITE LETTER": "wrote a letter",
  PASS: "walked through",
};

export function ledgerVerb(verb: string): string {
  return LEDGER_VERB[verb] ?? verb.toLowerCase();
}

export function firstSentence(text: string): string {
  const clean = text.trim();
  if (clean.length === 0) return "";
  const match = clean.match(/^[\s\S]*?[.!?](?=\s+[A-Z])/);
  return (match ? match[0] : clean).trim();
}

export function gistOf(body: string): string {
  const first = firstSentence(body);
  return first.length <= GIST_LIMIT ? first : first.slice(0, GIST_LIMIT).trimEnd();
}

function abnormalOutcome(verb: string, facts: readonly string[]): string[] {
  const phrase = ledgerVerb(verb);
  const out: string[] = [];
  for (const fact of facts) {
    if (/^caught nothing$/.test(fact)) out.push(`${phrase} and caught nothing`);
    else if (/^nothing was written$/.test(fact)) out.push(`${phrase}, nothing was written`);
    else if (/^(stopped early|stopped mid-way|the day ended)/.test(fact)) out.push(`${phrase}, stopped early`);
  }
  return out;
}

function tvOfDay(tvDay: TvDay | null): Partial<Record<SlotId, string>> {
  const slots: Partial<Record<SlotId, string>> = {};
  if (!tvDay) return slots;
  for (const slot of TV_SLOTS) {
    const entry = tvDay.slots[slot.id];
    const text = entry?.text ?? "";
    if (text.trim().length === 0) continue;
    slots[slot.id] = firstSentence(text);
  }
  return slots;
}

export interface BuildDigestInput {
  readonly date: string;
  readonly entries: readonly JournalEntry[];
  readonly letters: readonly Letter[];
  readonly tvDay?: TvDay | null;
}

export function buildDigest(input: BuildDigestInput): Digest {
  const { date, entries, letters } = input;
  const dayIndex = dayIndexOfDate(date) ?? entries[0]?.day ?? 0;
  const dayStart = dayIndex * 1440;
  const dayEnd = dayStart + 1440;

  const actions: Record<string, number> = {};
  const outcomes: string[] = [];
  for (const entry of entries) {
    if (isBoundaryVerb(entry.verb) || entry.verb === "SLEEP") continue;
    actions[entry.verb] = (actions[entry.verb] ?? 0) + 1;
    for (const outcome of abnormalOutcome(entry.verb, entry.facts)) {
      if (!outcomes.includes(outcome)) outcomes.push(outcome);
    }
  }

  const inDay = (minute: number | null): boolean =>
    typeof minute === "number" && minute >= dayStart && minute < dayEnd;
  const incoming = letters
    .filter((letter) => letter.direction === "in" && inDay(letter.deliveredAt))
    .map((letter) => ({ from: letter.from, gist: gistOf(letter.body) }));
  const outgoing = letters.filter(
    (letter) => letter.direction === "out" && inDay(letter.writtenAt),
  ).length;
  const awaiting = letters.filter(
    (letter) => letter.direction === "in" && letter.readAt !== null && letter.repliedAt === null,
  );
  const unresolved: string[] =
    awaiting.length === 1
      ? ["read a letter and did not reply"]
      : awaiting.length > 1
        ? [`read ${awaiting.length} letters and did not reply`]
        : [];

  return {
    date,
    actions,
    outcomes,
    tv: tvOfDay(input.tvDay ?? null),
    letters: { in: incoming, out: outgoing, unanswered: awaiting.length },
    unresolved,
  };
}


const LEDGER_TV_ORDER: readonly SlotId[] = ["noon", "evening", "morning"];

function resultOf(outcome: string): string {
  for (const phrase of Object.values(LEDGER_VERB)) {
    for (const separator of [" and ", ", "]) {
      if (outcome.startsWith(phrase + separator)) return outcome.slice(phrase.length + separator.length);
    }
  }
  return outcome;
}

function actionsClause(digest: Digest): string {
  const counts = Object.entries(digest.actions)
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([verb, count]) => `${ledgerVerb(verb)} x${count}`)
    .join(", ");
  const results = [...new Set(digest.outcomes.map(resultOf))];
  if (results.length === 0) return counts;
  const parenthetical = `(${results.join(", ")})`;
  return counts.length > 0 ? `${counts} ${parenthetical}` : parenthetical;
}

function tvClause(digest: Digest): string {
  for (const slot of LEDGER_TV_ORDER) {
    const text = digest.tv[slot];
    if (!text) continue;
    const name = TV_SLOTS.find((entry) => entry.id === slot)?.name ?? `the ${slot} broadcast`;
    return `${name} said: ${text}`;
  }
  return "";
}

function lettersClause(digest: Digest): string {
  const incoming = digest.letters.in;
  const parts: string[] = [];
  if (incoming.length === 1) {
    parts.push(`one letter from ${incoming[0]!.from} ("${incoming[0]!.gist}")`);
  } else if (incoming.length > 1) {
    const detail = incoming.map((letter) => `${letter.from} ("${letter.gist}")`).join(", ");
    parts.push(`${incoming.length} letters: ${detail}`);
  } else if (digest.letters.out > 0) {
    parts.push(`wrote ${digest.letters.out === 1 ? "one letter" : `${digest.letters.out} letters`}`);
  }
  let text = parts.join("; ");
  if (incoming.length > 0) {
    if (digest.letters.out > 0) text += " — answered";
    else if (digest.letters.unanswered > 0) text += " — unanswered";
  } else if (digest.unresolved.length > 0) {
    text = [text, ...digest.unresolved].filter((part) => part.length > 0).join("; ");
  }
  return text;
}

export function renderLedgerLine(digest: Digest): string | null {
  const parts = [actionsClause(digest), tvClause(digest), lettersClause(digest)].filter(
    (part) => part.length > 0,
  );
  if (parts.length === 0) return null;
  const body = parts.map((part) => part.replace(/\.$/, "")).join("; ");
  return `- ${shortDateLabel(digest.date)}: ${body.endsWith(".") ? body : `${body}.`}`;
}


// Over budget trims 3 days -> 2 -> 1, then shrinks the diary; constant and comment stay paired.
export const MEMORY_BUDGET_TOKENS = 400;
export const DIARY_LIMIT_TOKENS = 300;
export const MEMORY_DAYS = 3;

export const LEDGER_ACTIONS_SHOWN = 4;
export const LEDGER_TV_CHARS = 45;
export const LEDGER_GIST_CHARS = 28;

export function clipWords(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const space = cut.lastIndexOf(" ");
  const body = space > limit * 0.6 ? cut.slice(0, space) : cut;
  return `${body.trimEnd()}…`;
}

function compactActionsClause(digest: Digest): string {
  const counts = Object.entries(digest.actions).sort(
    (left, right) => right[1] - left[1] || left[0].localeCompare(right[0]),
  );
  const shown = counts
    .slice(0, LEDGER_ACTIONS_SHOWN)
    .map(([verb, count]) => `${ledgerVerb(verb)} x${count}`);
  const rest = counts.length - shown.length;
  const actions = shown.length > 0 ? `${shown.join(", ")}${rest > 0 ? `, +${rest} more` : ""}` : "";
  const results = [...new Set(digest.outcomes.map(resultOf))];
  if (results.length === 0) return actions;
  const parenthetical = `(${results.join(", ")})`;
  return actions.length > 0 ? `${actions} ${parenthetical}` : parenthetical;
}

function compactTvClause(digest: Digest): string {
  for (const slot of LEDGER_TV_ORDER) {
    const text = digest.tv[slot];
    if (!text) continue;
    const name = TV_SLOTS.find((entry) => entry.id === slot)?.name ?? `the ${slot} broadcast`;
    return `${name} said: ${clipWords(text, LEDGER_TV_CHARS)}`;
  }
  return "";
}

function compactLettersClause(digest: Digest): string {
  const incoming = digest.letters.in;
  const parts: string[] = [];
  if (incoming.length === 1) {
    parts.push(`one letter from ${incoming[0]!.from} ("${clipWords(incoming[0]!.gist, LEDGER_GIST_CHARS)}")`);
  } else if (incoming.length > 1) {
    parts.push(
      `${incoming.length} letters from ${incoming[0]!.from} ("${clipWords(incoming[0]!.gist, LEDGER_GIST_CHARS)}")`,
    );
  } else if (digest.letters.out > 0) {
    parts.push(`wrote ${digest.letters.out === 1 ? "one letter" : `${digest.letters.out} letters`}`);
  }
  let text = parts.join("; ");
  if (incoming.length > 0) {
    if (digest.letters.out > 0) text += " — answered";
    else if (digest.letters.unanswered > 0) text += " — unanswered";
  } else if (digest.unresolved.length > 0) {
    text = [text, ...digest.unresolved].filter((part) => part.length > 0).join("; ");
  }
  return text;
}

export function renderLedgerLineCompact(digest: Digest): string | null {
  const parts = [compactActionsClause(digest), compactTvClause(digest), compactLettersClause(digest)].filter(
    (part) => part.length > 0,
  );
  if (parts.length === 0) return null;
  const body = parts.map((part) => part.replace(/\.$/, "")).join("; ");
  const ends = body.endsWith(".") || body.endsWith("…");
  return `- ${shortDateLabel(digest.date)}: ${ends ? body : `${body}.`}`;
}

// Must stay verbatim: when the diary and the ledger disagree, the ledger wins.
export const DISAGREE_NOTE = "(When your diary and this list disagree, the list is what actually happened.)";

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}

export function clipToTokens(text: string, limit: number): string {
  if (estimateTokens(text) <= limit) return text.trim();
  if (limit <= 0) return "";
  return text.slice(0, Math.floor(limit * 3.5)).trimEnd();
}

export interface MemoryInput {
  readonly diary: string | null;
  readonly digests: readonly Digest[];
}

function assemble(diary: string, ledger: readonly string[]): string | null {
  if (diary.length === 0 && ledger.length === 0) return null;
  const lines: string[] = [];
  if (diary.length > 0) lines.push("Your own diary from yesterday:", `"${diary}"`, "");
  if (ledger.length > 0) lines.push("The last few days:", ...ledger, "");
  lines.push(DISAGREE_NOTE);
  return lines.join("\n");
}

export function composeMemoryBlock(input: MemoryInput): string | null {
  const ledger = [...input.digests]
    .sort((left, right) => left.date.localeCompare(right.date))
    .map((digest) => renderLedgerLineCompact(digest))
    .filter((line): line is string => line !== null);
  const diary = clipToTokens((input.diary ?? "").trim(), DIARY_LIMIT_TOKENS);

  let block: string | null = null;
  const dayCounts = [MEMORY_DAYS, 2, 1].filter((days) => days <= Math.max(ledger.length, 1));
  for (const days of dayCounts) {
    const attempt = assemble(diary, ledger.slice(-days));
    if (attempt !== null && estimateTokens(attempt) <= MEMORY_BUDGET_TOKENS) {
      block = attempt;
      break;
    }
  }

  if (block === null) {
    const lastDay = ledger.slice(-1);
    const base = assemble("", lastDay) ?? "";
    const room = MEMORY_BUDGET_TOKENS - estimateTokens(base) - 4;
    let budget = Math.max(0, room);
    let attempt = assemble(clipToTokens(diary, budget), lastDay);
    while (attempt !== null && estimateTokens(attempt) > MEMORY_BUDGET_TOKENS && budget > 0) {
      budget = Math.floor(budget / 2);
      attempt = assemble(clipToTokens(diary, budget), lastDay);
    }
    block = attempt !== null && estimateTokens(attempt) <= MEMORY_BUDGET_TOKENS ? attempt : assemble("", lastDay);
  }

  if (block === null) return null;
  if (findBannedIn([block]).length === 0) return block;
  const withoutDiary = assemble("", ledger.slice(-MEMORY_DAYS));
  if (withoutDiary !== null && findBannedIn([withoutDiary]).length === 0) return withoutDiary;
  return null;
}


export function appendDigest(file: string, digest: Digest): void {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(digest)}\n`, "utf8");
}

export function readDigests(file: string = DIGEST_FILE): Digest[] {
  if (!existsSync(file)) return [];
  const byDate = new Map<string, Digest>();
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (line.trim().length === 0) continue;
    try {
      const parsed = JSON.parse(line) as Digest;
      if (typeof parsed.date !== "string") continue;
      // Same date twice: the last line wins, so a reopened day leaves no duplicate rows.
      byDate.set(parsed.date, parsed);
    } catch {
    }
  }
  return [...byDate.values()].sort((left, right) => left.date.localeCompare(right.date));
}
