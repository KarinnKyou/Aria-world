
import type { WorldData } from "../src/world/types";
import type { ActionSpec } from "./actions";
import { availableActions } from "./actions";
import { findBannedIn } from "./banned";
import type { ChatMessage, LlamaClient, LlmResult } from "./llm";
import { LlmUnavailable } from "./llm";
import type { Needs } from "./needs";
import { describeNeeds } from "./needs";
import { phaseAt } from "./schedule";
import type { JournalEntry } from "./journal";

export interface Decision {
  readonly verb: string;
  readonly target: string;
  readonly why: string;
}

export interface CallRecord {
  readonly at: string;
  readonly purpose: string;
  readonly ok: boolean;
  readonly degraded: boolean;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly latencyMs: number;
  readonly banned?: string[];
  readonly error?: string;
}

export interface RejectedAttempt {
  readonly attempt: number;
  readonly reason: string;
  readonly raw: string;
}

export interface DecideOutcome {
  readonly task: { verb: string; target: string; why: string; source: "model" | "fallback" };
  readonly attempts: number;
  readonly degraded: boolean;
  readonly calls: CallRecord[];
  readonly rejected: RejectedAttempt[];
  readonly lastRaw: string;
}

const VERB_PHRASE: Record<string, string> = {
  SLEEP: "slept",
  BATHE: "washed",
  COOK: "cooked",
  EAT: "ate",
  "WASH UP": "washed up",
  SIT: "sat down",
  WATCH: "watched television",
  FISH: "fished",
  TEND: "tended the garden",
  "LOOK OUT": "looked out of the window",
  STROLL: "walked down to the pond",
  PASS: "walked through",
  "CHECK MAIL": "checked the mailbox",
  "READ MAIL": "read a letter",
  "WRITE LETTER": "wrote a letter",
};

export function phraseFor(verb: string): string {
  return VERB_PHRASE[verb] ?? verb.toLowerCase();
}

const GERUND: Record<string, string> = {
  SLEEP: "sleeping",
  BATHE: "washing",
  COOK: "cooking",
  EAT: "eating",
  "WASH UP": "washing up",
  SIT: "sitting",
  WATCH: "watching television",
  FISH: "fishing",
  TEND: "tending the garden",
  "LOOK OUT": "looking out of the window",
  STROLL: "walking down to the pond",
  PASS: "walking through",
  "CHECK MAIL": "looking in the mailbox",
  "READ MAIL": "reading a letter",
  "WRITE LETTER": "writing a letter",
};

export function gerundFor(verb: string): string {
  return GERUND[verb] ?? `${verb.toLowerCase()}ing`;
}

export function objectLabel(world: WorldData, id: string): string {
  return world.objects.find((object) => object.id === id)?.label ?? id;
}

export function timeOfDayPhrase(minuteOfDay: number): string {
  if (minuteOfDay < 420) return "It is early morning";
  if (minuteOfDay < 600) return "It is mid-morning";
  if (minuteOfDay < 780) return "It is around noon";
  if (minuteOfDay < 1020) return "It is the middle of the afternoon";
  if (minuteOfDay < 1260) return "It is evening";
  return "It is late evening";
}

export function locationPhrase(world: WorldData, x: number, y: number): string {
  for (const room of world.rooms) {
    const { rect } = room;
    if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
      return `You are in the ${room.id === "living" ? "living room" : room.id}.`;
    }
  }
  return "You are outside in the yard.";
}

export function candidates(needs: Needs, minuteOfDay: number): ActionSpec[] {
  const phase = phaseAt(minuteOfDay);
  return availableActions(needs).filter((action) => phase.allowed.includes(action.verb));
}

export function parseDecision(raw: string): Decision | null {
  const text = raw.trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1]! : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  const verb = typeof record.verb === "string" ? record.verb.trim().toUpperCase() : "";
  const target = typeof record.target === "string" ? record.target.trim().toLowerCase() : "";
  const why = typeof record.why === "string" ? record.why.trim() : "";
  if (!verb || !target) return null;
  return { verb, target, why };
}

export function normalizeWhy(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
}

export function isRepeatedWhy(why: string, previous: readonly string[]): boolean {
  const normalized = normalizeWhy(why);
  if (normalized.length === 0) return false;
  return previous.some((item) => normalizeWhy(item) === normalized);
}

export function validateDecision(
  decision: Decision,
  allowed: readonly ActionSpec[],
  world: WorldData,
): { ok: boolean; reason?: string } {
  const object = world.objects.find((entry) => entry.id === decision.target);
  if (!object) return { ok: false, reason: `unknown object "${decision.target}"` };
  if (!object.verbs.includes(decision.verb)) {
    return { ok: false, reason: `${decision.verb} is not something you can do at ${decision.target}` };
  }
  if (!allowed.some((spec) => spec.verb === decision.verb && spec.target === decision.target)) {
    return { ok: false, reason: `${decision.verb} at ${decision.target} is not possible right now` };
  }
  return { ok: true };
}

export interface PromptContext {
  readonly minuteOfDay: number;
  readonly world: WorldData;
  readonly needs: Needs;
  readonly pos: { x: number; y: number };
  readonly recent: readonly JournalEntry[];
  readonly options: readonly ActionSpec[];
  readonly television?: readonly string[];
  readonly memory?: string;
}

export function composeDecideMessages(context: PromptContext, retryReason?: string): ChatMessage[] {
  const lines = context.options.map(
    (spec) =>
      `- ${spec.verb} at the ${objectLabel(context.world, spec.target)} [target id: "${spec.target}"] (${specMinutes(spec)} minutes): ${spec.hint}`,
  );
  const recent = context.recent.length
    ? `Lately: ${context.recent.map((entry) => `${phraseFor(entry.verb)} (${entry.minutes} minutes)`).join("; ")}.`
    : "Nothing has happened yet today.";
  const television = context.television && context.television.length > 0
    ? ["From the television today (these are not things you did):", ...context.television.map((line) => `- ${line}`)].join("\n")
    : "";
  const memory = context.memory && context.memory.trim().length > 0 ? context.memory : "";

  const user = [
    ...(memory ? [memory, ""] : []),
    `${timeOfDayPhrase(context.minuteOfDay)}. ${locationPhrase(context.world, context.pos.x, context.pos.y)}`,
    `${capitalise(describeNeeds(context.needs))}.`,
    "You could:",
    ...lines,
    recent,
    ...(television ? [television] : []),
    `Reply with JSON only: {"verb":"<VERB>","target":"<one of ${context.options.map((spec) => spec.target).join("/")}>","why":"<one short sentence>"}`,
  ].join("\n");

  const ids = context.options.map((spec) => `${spec.verb.toLowerCase()} at "${spec.target}"`).join(", ");
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You are Aria, at home on a small homestead. You pick one thing to do next. " +
        "Only pick from the list you are given; never invent objects or verbs. " +
        'The target must be the id written in brackets, not the name on the drawing. ' +
        "What the television says is not your own memory: it happened to other people. " +
        "Answer with JSON only, no other text: " +
        '{"verb":"<VERB>","target":"<target id>","why":"<one short sentence in your own voice>"}.',
    },
    { role: "user", content: user },
  ];
  if (retryReason) {
    messages.push({
      role: "user",
      content: `That one is not possible right now: ${retryReason}. You can only choose one of: ${ids}. Reply with JSON only.`,
    });
  }
  return messages;
}

function specMinutes(spec: ActionSpec): number {
  return Math.round((spec.minutes[0] + spec.minutes[1]) / 2);
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export interface DecideOptions {
  readonly nowIso: () => string;
  readonly maxTokens: number;
  readonly onPrompt?: (messages: readonly ChatMessage[]) => void;
  readonly previousWhys?: Readonly<Record<string, readonly string[]>>;
}

export async function decide(
  llm: LlamaClient | null,
  context: PromptContext,
  options: DecideOptions,
): Promise<DecideOutcome> {
  const fallback: DecideOutcome["task"] = {
    verb: context.options[0]?.verb ?? "SIT",
    target: context.options[0]?.target ?? "sofa",
    why: "did what came next",
    source: "fallback",
  };

  const rejected: RejectedAttempt[] = [];
  if (!llm || context.options.length === 0) {
    return { task: fallback, attempts: 0, degraded: true, calls: [], rejected, lastRaw: "" };
  }

  const calls: CallRecord[] = [];
  const previousWhys = options.previousWhys ?? {};
  let retryReason: string | undefined;
  let lastRaw = "";

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const messages = composeDecideMessages(context, retryReason);
    const promptBanned = findBannedIn(messages.map((message) => message.content));
    options.onPrompt?.(messages);
    if (promptBanned.length > 0) {
      throw new Error(`prompt contains banned words: ${promptBanned.join(", ")}`);
    }

    let result: LlmResult;
    try {
      result = await llm.chat(messages, options.maxTokens);
    } catch (error) {
      const degraded = error instanceof LlmUnavailable;
      calls.push({
        at: options.nowIso(),
        purpose: "decide",
        ok: false,
        degraded,
        promptTokens: 0,
        completionTokens: 0,
        latencyMs: 0,
        error: (error as Error).message,
      });
      if (degraded) {
        return {
          task: { ...fallback, why: "kept to what she was doing", source: "fallback" },
          attempts: attempt,
          degraded: true,
          calls,
          rejected,
          lastRaw,
        };
      }
      retryReason = (error as Error).message;
      rejected.push({ attempt, reason: retryReason, raw: "" });
      continue;
    }

    lastRaw = result.text;
    const outputBanned = findBannedIn([result.text]);
    calls.push({
      at: options.nowIso(),
      purpose: "decide",
      ok: true,
      degraded: false,
      promptTokens: result.usage?.promptTokens ?? 0,
      completionTokens: result.usage?.completionTokens ?? 0,
      latencyMs: result.latencyMs,
      ...(outputBanned.length > 0 ? { banned: outputBanned } : {}),
    });

    if (outputBanned.length > 0) {
      retryReason = "it used words that do not belong in this answer";
      rejected.push({ attempt, reason: retryReason, raw: result.text });
      continue;
    }

    const parsed = parseDecision(result.text);
    if (!parsed) {
      retryReason = "it was not JSON with a verb and a target id";
      rejected.push({ attempt, reason: retryReason, raw: result.text });
      continue;
    }
    const validation = validateDecision(parsed, context.options, context.world);
    if (!validation.ok) {
      retryReason = validation.reason ?? "that is not possible now";
      rejected.push({ attempt, reason: retryReason, raw: result.text });
      continue;
    }
    const why = parsed.why.replace(/"/g, "'");
    if (isRepeatedWhy(why, previousWhys[parsed.verb] ?? [])) {
      retryReason = "you already gave that exact reason today; say something else about why now";
      rejected.push({ attempt, reason: retryReason, raw: result.text });
      continue;
    }
    return {
      task: { verb: parsed.verb, target: parsed.target, why, source: "model" },
      attempts: attempt,
      degraded: false,
      calls,
      rejected,
      lastRaw,
    };
  }

  return { task: fallback, attempts: 3, degraded: false, calls, rejected, lastRaw };
}
