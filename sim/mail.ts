
import type { ActionSpec } from "./actions";
import { READ_MAIL_SPEC, WRITE_LETTER_SPEC } from "./actions";
import type { CallRecord } from "./decide";
import { findBannedIn, findNotificationIn } from "./banned";
import {
  awaitingReply,
  clockLabel,
  dueForCollection,
  dueForPickup,
  inHand,
  nextDeliveryAfter,
  nextPickupAfter,
  scheduledPickup,
  splitMinutes,
  weekdayNameOfDay,
  type Letter,
  type UnverifiableAction,
} from "./letters";
import type { ChatMessage, LlamaClient } from "./llm";
import { dateLabelOfDay } from "./dates";
import { LlmUnavailable } from "./llm";

export const LETTER_TEMPERATURE = 0.7;

// The body appears only in the reply prompt, clipped here; never in daily decisions.
export const LETTER_BODY_LIMIT = 400;
export const RECENT_FACTS_LIMIT = 4;
export const FACT_CANDIDATES = 16;

export function recentDoings(lines: readonly string[]): string[] {
  const kept: string[] = [];
  for (const raw of lines) {
    const line = /^watched television, /.test(raw) ? "watched television" : raw;
    if (/stopped early|stopped mid-way|nothing was written|wrote nothing|the day ended/.test(line)) continue;
    if (/^slept\b/.test(line)) continue;
    if (kept.includes(line)) continue;
    kept.push(line);
  }
  return kept;
}

const FACT_TOPICS: ReadonlyArray<{ id: string; words: readonly string[] }> = [
  {
    id: "garden",
    words: ["garden", "row", "rows", "bean", "beans", "soil", "seed", "seeds", "plant", "plants", "weed", "weeds", "bed", "beds", "grow", "grew", "frost", "wall"],
  },
  { id: "pond", words: ["pond", "fish", "fished", "water", "ice", "shore", "ripple", "net", "nets", "catch", "caught"] },
  {
    id: "kitchen",
    words: ["stove", "cook", "cooked", "meal", "meals", "kitchen", "plate", "plates", "dish", "dishes", "sink", "wash", "washed", "eat", "ate", "bread", "jar", "shelf", "tea"],
  },
  {
    id: "room",
    words: ["sofa", "sit", "sat", "table", "chair", "window", "room", "fire", "lamp", "book", "television", "watched", "evening", "quiet"],
  },
  { id: "mail", words: ["letter", "letters", "mailbox", "envelope", "paper", "wrote", "written", "read", "writing"] },
];

function topicsOf(text: string): Set<string> {
  const words = new Set(text.toLowerCase().match(/[a-z]+/g) ?? []);
  const topics = new Set<string>();
  for (const topic of FACT_TOPICS) {
    if (topic.words.some((word) => words.has(word))) topics.add(topic.id);
  }
  return topics;
}

export function pickFactsForLetter(
  facts: readonly string[],
  letterBody: string,
  limit: number = RECENT_FACTS_LIMIT,
): string[] {
  if (facts.length <= limit) return [...facts];
  const wanted = topicsOf(letterBody);
  const scored = facts.map((fact, index) => {
    const topics = topicsOf(fact);
    let score = 0;
    for (const topic of topics) if (wanted.has(topic)) score += 1;
    return { fact, index, score };
  });
  return [...scored]
    .sort((left, right) => right.score - left.score || right.index - left.index)
    .slice(0, limit)
    .sort((left, right) => left.index - right.index)
    .map((entry) => entry.fact);
}

export type MailEventKind = "queued" | "delivered" | "taken" | "read" | "written" | "replied" | "collected";

export interface MailEvent {
  readonly at: number;
  readonly kind: MailEventKind;
  readonly letterId: string;
  readonly direction: "in" | "out";
  readonly from: string;
  readonly count?: number;
}

export function mailEventLine(event: MailEvent): Record<string, unknown> {
  const { dayIndex, minuteOfDay } = splitMinutes(event.at);
  return {
    day: dayIndex,
    weekday: weekdayNameOfDay(dayIndex),
    time: clockLabel(event.at),
    kind: event.kind,
    letter: event.letterId,
    direction: event.direction,
    from: event.from,
    ...(event.count === undefined ? {} : { count: event.count }),
    at: event.at,
    minuteOfDay,
  };
}

export class Mailbox {
  private readonly letters: Letter[] = [];
  private nextId = 1;
  private checkedDay: number | null = null;

  constructor(private readonly onEvent: (event: MailEvent) => void = () => {}) {}

  get all(): readonly Letter[] {
    return this.letters;
  }

  private id(): string {
    const id = `L${String(this.nextId).padStart(2, "0")}`;
    this.nextId += 1;
    return id;
  }

  private emit(at: number, kind: MailEventKind, letter: Letter, count?: number): void {
    this.onEvent({
      at,
      kind,
      letterId: letter.id,
      direction: letter.direction,
      from: letter.from,
      ...(count === undefined ? {} : { count }),
    });
  }

  queue(from: string, body: string, writtenAt: number): Letter {
    const letter: Letter = {
      id: this.id(),
      direction: "in",
      from,
      body,
      writtenAt,
      deliveredAt: null,
      pickedUpAt: null,
      readAt: null,
      repliedAt: null,
    };
    this.letters.push(letter);
    this.emit(writtenAt, "queued", letter);
    return letter;
  }

  // deliveredAt is the 09:30 slot itself, not the instant the tick happened to run.
  deliver(atMinute: number): Letter[] {
    const due = this.letters.filter((letter) => letter.direction === "in" && letter.deliveredAt === null);
    for (const letter of due) {
      letter.deliveredAt = atMinute;
      this.emit(atMinute, "delivered", letter);
    }
    return due;
  }

  collect(atMinute: number): Letter[] {
    const due = dueForCollection(this.letters, atMinute);
    for (const letter of due) {
      letter.pickedUpAt = atMinute;
      this.emit(atMinute, "collected", letter);
    }
    return due;
  }

  take(now: number): Letter[] {
    const due = dueForPickup(this.letters, now);
    for (const letter of due) {
      letter.pickedUpAt = now;
      this.emit(now, "taken", letter);
    }
    return due;
  }

  hasChecked(dayIndex: number): boolean {
    return this.checkedDay === dayIndex;
  }

  markChecked(atMinute: number): void {
    this.checkedDay = splitMinutes(atMinute).dayIndex;
  }

  snapshot(): MailboxSnapshot {
    return {
      letters: this.letters.map((letter) => ({ ...letter })),
      nextId: this.nextId,
      checkedDay: this.checkedDay,
    };
  }

  restore(snapshot: MailboxSnapshot): void {
    this.letters.length = 0;
    for (const letter of snapshot.letters) this.letters.push({ ...letter });
    this.nextId = snapshot.nextId;
    this.checkedDay = snapshot.checkedDay;
  }

  read(now: number): Letter | null {
    const waiting = [...inHand(this.letters)].sort((left, right) => (left.pickedUpAt ?? 0) - (right.pickedUpAt ?? 0));
    const letter = waiting[0] ?? null;
    if (!letter) return null;
    letter.readAt = now;
    this.emit(now, "read", letter);
    return letter;
  }

  nextToReply(): Letter | null {
    const waiting = [...awaitingReply(this.letters)].sort(
      (left, right) => (left.readAt ?? 0) - (right.readAt ?? 0),
    );
    return waiting[0] ?? null;
  }

  reply(
    original: Letter,
    now: number,
    body: string,
    unverifiable: readonly UnverifiableAction[] = [],
    style?: {
      ownDoingsMentions: number;
      sequencers: readonly string[];
      styleRetried: number;
      softClaims?: { count: number; verbs: readonly string[] };
    },
  ): Letter {
    original.repliedAt = now;
    this.emit(now, "replied", original);
    const reply: Letter = {
      id: this.id(),
      direction: "out",
      from: "Aria",
      body,
      writtenAt: now,
      deliveredAt: now,
      pickedUpAt: null,
      readAt: null,
      repliedAt: null,
      ...(unverifiable.length > 0 ? { unverifiable } : {}),
      ...(style ? { ownDoingsMentions: style.ownDoingsMentions, sequencers: style.sequencers, styleRetried: style.styleRetried } : {}),
      ...(style?.softClaims ? { softClaims: style.softClaims } : {}),
    };
    this.letters.push(reply);
    this.emit(now, "written", reply);
    return reply;
  }

  pickupOf(letter: Letter): number | null {
    if (letter.direction !== "out" || letter.deliveredAt === null) return null;
    return scheduledPickup(letter.deliveredAt);
  }
}

export function mailOptions(mailbox: Mailbox): ActionSpec[] {
  const all = mailbox.all;
  const options: ActionSpec[] = [];
  if (inHand(all).length > 0) options.push(READ_MAIL_SPEC);
  if (awaitingReply(all).length > 0) options.push(WRITE_LETTER_SPEC);
  return options;
}

export function composeWriteMessages(
  original: Letter,
  facts: readonly string[] = [],
  limit: number = LETTER_BODY_LIMIT,
): ChatMessage[] {
  const excerpt = original.body.length <= limit ? original.body : original.body.slice(0, limit);
  const system =
    "You are Aria, at home on a small homestead. You are answering a letter that came to your mailbox. " +
    "Write the body of your reply in your own voice: first person, past or present, plain prose, five to eight sentences. " +
    "Do not mention clock times. No headings, no lists, no greeting line. " +
    "Only write about things you have actually done. Anything you say you did must be in the list of what you have done lately, " +
    "if a list is given; if there is no list, do not describe what you have been doing. " +
    "do not claim work, objects, animals or events that are not in that list. " +
    "Do not go through that list or repeat it back. " +
    "Hard rule: mention at most ONE thing you have done in the whole letter; the rest is your answer to her letter or your own thoughts. " +
    "Do not use the words after, before, then, later or afterward at all. " +
    "This is a letter, not a diary: do not walk through your day in order, and do not start three sentences in a row with I. " +
    "Answer in English, plain prose, and nothing else.";
  const done = facts.length > 0
    ? ["A few things you have actually done lately:", ...facts.map((fact) => `- ${fact}`)]
    : [];
  const user = [
    `A letter from ${original.from}:`,
    "",
    excerpt,
    "",
    ...(done.length > 0 ? [...done, ""] : []),
    "Write your reply now. Say what you mean the way you would say it to a friend; do not list what you have done.",
  ].join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}


const IRREGULAR_PAST: Readonly<Record<string, string>> = {
  was: "be", were: "be", been: "be",
  had: "have", did: "do", done: "do",
  went: "go", gone: "go", came: "come", saw: "see", seen: "see", said: "say",
  told: "tell", thought: "think", felt: "feel", heard: "hear", found: "find",
  kept: "keep", left: "leave", made: "make", took: "take", taken: "take",
  gave: "give", given: "give", wrote: "write", written: "write",
  sat: "sit", ate: "eat", eaten: "eat", slept: "sleep", stood: "stand",
  brought: "bring", bought: "buy", caught: "catch", taught: "teach",
  built: "build", sent: "send", spent: "spend", meant: "mean", grew: "grow",
  grown: "grow", knew: "know", known: "know", dug: "dig", fed: "feed",
  swept: "sweep", wept: "weep", held: "hold", hung: "hang", laid: "lay",
  led: "lead", lent: "lend", lit: "light", paid: "pay", rose: "rise",
  ran: "run", shook: "shake", shone: "shine", shot: "shoot", showed: "show",
  sang: "sing", sank: "sink", spoke: "speak", spoken: "speak",
  stole: "steal", stuck: "stick", struck: "strike", swore: "swear",
  swam: "swim", threw: "throw", thrown: "throw", understood: "understand",
  woke: "wake", woken: "wake", wore: "wear", worn: "wear", wound: "wind",
  met: "meet", lost: "lose", won: "win", sold: "sell", drank: "drink",
  fell: "fall", fallen: "fall", forgot: "forget", gotten: "get", got: "get",
};

const AMBIGUOUS_BASE: Readonly<Record<string, string>> = {
  put: "put", cut: "cut", let: "let", set: "set", shut: "shut", read: "read",
  run: "run", hit: "hit", hurt: "hurt", cost: "cost", burst: "burst", spread: "spread",
};

const HER_ACTION_LEMMAS: ReadonlySet<string> = new Set([
  "sleep", "bathe", "cook", "eat", "wash", "sit", "watch", "fish", "tend", "check",
  "read", "write", "look", "stroll", "pass", "walk",
]);

const DAILY_LEMMAS: ReadonlySet<string> = new Set([
  "go", "come", "see", "hear", "feel", "think", "remember", "know", "hope", "keep", "want", "need",
  "like", "love", "miss", "wonder", "wish", "seem", "wait", "stay", "live", "listen", "notice",
  "suppose", "believe", "mean", "try", "thank", "ask", "tell", "say", "speak", "agree", "decide",
  "begin", "start", "finish", "stop", "continue", "find", "get", "take", "bring", "send", "catch",
  "wake", "rest", "enjoy", "share", "sound", "smile", "return", "leave", "turn", "open", "close",
  "arrive", "reach", "answer", "remain", "wait", "care", "mind", "matter", "help", "learn", "teach",
]);

const GRAMMAR_LEMMAS: ReadonlySet<string> = new Set(["be", "have", "do"]);

type VerbForm = "base" | "s" | "ing" | "past";

export interface VerbAnalysis {
  readonly lemma: string;
  readonly form: VerbForm;
}

export function analyseVerb(word: string): VerbAnalysis {
  const lower = word.toLowerCase();
  if (IRREGULAR_PAST[lower]) return { lemma: IRREGULAR_PAST[lower]!, form: "past" };
  if (AMBIGUOUS_BASE[lower]) return { lemma: AMBIGUOUS_BASE[lower]!, form: "base" };
  if (lower.endsWith("ing") && lower.length > 4) {
    let base = lower.slice(0, -3);
    if (/(.)\1$/.test(base)) base = base.slice(0, -1);
    return { lemma: base, form: "ing" };
  }
  if (lower.endsWith("ied") && lower.length > 4) return { lemma: lower.slice(0, -3) + "y", form: "past" };
  if (lower.endsWith("ed") && lower.length > 3) {
    const base = lower.slice(0, -2);
    const withE = lower.slice(0, -1);
    const known = (stem: string): boolean => HER_ACTION_LEMMAS.has(stem) || DAILY_LEMMAS.has(stem);
    if (known(base)) return { lemma: base, form: "past" };
    if (known(withE)) return { lemma: withE, form: "past" };
    return { lemma: base, form: "past" };
  }
  if (lower.endsWith("es") && lower.length > 3) return { lemma: lower.slice(0, -2), form: "s" };
  if (lower.endsWith("s") && lower.length > 2) return { lemma: lower.slice(0, -1), form: "s" };
  return { lemma: lower, form: "base" };
}

export function isAllowedVerb(analysis: VerbAnalysis): boolean {
  if (GRAMMAR_LEMMAS.has(analysis.lemma)) return true;
  if (HER_ACTION_LEMMAS.has(analysis.lemma)) return true;
  if (DAILY_LEMMAS.has(analysis.lemma)) return analysis.form !== "past";
  return false;
}

const FIRST_PERSON_VERB = /\bI(?:'ve|'d|\s+have|\s+had|\s+was|\s+were|\s+am|\s+did)?\s+([a-z]+)\b/gi;
const COPULA_VERB = /\bI\s+(?:was|am|were)\s+([a-z]+ing)\b/gi;
const COORDINATED_VERB = /\b(?:and|but|then|so)\s+([a-z]+)\b/gi;

function looksLikeVerb(word: string): boolean {
  const lower = word.toLowerCase();
  return /(?:ed|ing|en)$/i.test(lower) || IRREGULAR_PAST[lower] !== undefined || AMBIGUOUS_BASE[lower] !== undefined;
}
const HARD_LABOR_LEMMAS: ReadonlySet<string> = new Set([
  "cover", "sweep", "gather", "plant", "weed", "mend", "build", "dig", "chop", "carry",
  "paint", "repair", "sew", "knit", "hammer", "nail", "scrub", "feed", "stack", "prune",
  "plough", "plow", "rake", "haul", "lift", "tie", "wrap", "pickle", "smoke", "shear",
  "churn", "butcher", "milk", "fix", "patch", "stitch", "weld", "saw", "sand", "polish",
]);

export interface LetterClaims {
  readonly unverifiable: UnverifiableAction[];
  readonly soft: { readonly count: number; readonly verbs: string[] };
}

export function scanClaims(text: string): LetterClaims {
  const hard: UnverifiableAction[] = [];
  const softVerbs: string[] = [];
  let softCount = 0;
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
  for (const sentence of sentences) {
    const hardHere: string[] = [];
    const softHere: string[] = [];
    const patterns = [FIRST_PERSON_VERB, COPULA_VERB];
    if (/\bI\b/.test(sentence)) patterns.push(COORDINATED_VERB);
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(sentence)) !== null) {
        const raw = match[1]!;
        const analysis = analyseVerb(raw);
        if (!looksLikeVerb(raw) && !isAllowedVerb(analysis)) continue;
        if (isAllowedVerb(analysis)) continue;
        const isHard =
          HARD_LABOR_LEMMAS.has(analysis.lemma) || (analysis.lemma === "keep" && analysis.form === "past");
        if (isHard) {
          if (!hardHere.includes(analysis.lemma)) hardHere.push(analysis.lemma);
        } else if (!softHere.includes(analysis.lemma)) {
          softHere.push(analysis.lemma);
        }
      }
    }
    for (const verb of hardHere) hard.push({ verb, sentence });
    softCount += softHere.length;
    for (const verb of softHere) if (!softVerbs.includes(verb)) softVerbs.push(verb);
  }
  return { unverifiable: hard, soft: { count: softCount, verbs: softVerbs } };
}

export function findUnverifiableActions(text: string): UnverifiableAction[] {
  return scanClaims(text).unverifiable;
}
export interface DraftResult {
  readonly ok: boolean;
  readonly text: string;
  readonly calls: CallRecord[];
  readonly error?: string;
  readonly degraded: boolean;
  readonly bodyChars: number;
  readonly truncated: boolean;
  readonly unverifiable: readonly UnverifiableAction[];
  readonly softClaims: { readonly count: number; readonly verbs: readonly string[] };
  readonly ownDoingsMentions: number;
  readonly sequencers: readonly string[];
  readonly styleRetried: number;
}

const OWN_DOING_PATTERNS: readonly RegExp[] = [
  /\b(?:slept|sleeping)\b/i,
  /\b(?:bathed|bathing)\b/i,
  /\b(?:cooked|cooking)\b/i,
  /\b(?:ate|eating)\b/i,
  /\b(?:washed up|washing up|washed the dishes)\b/i,
  /\b(?:sat|sitting)\b/i,
  /\b(?:watched|watching)\b/i,
  /\b(?:fished|fishing)\b/i,
  /\b(?:tended|tending)\b/i,
];

const SEQUENCER_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: "after", re: /\bafter\b/gi },
  { label: "before that", re: /\bbefore that\b/gi },
  { label: "then", re: /\bthen\b/gi },
  { label: "later I", re: /\blater,?\s+i\b/gi },
  { label: "afterward I", re: /\bafterwards?,?\s+i\b/gi },
];

export interface ReplyStyle {
  readonly ownDoingsMentions: number;
  readonly ownSentences: string[];
  readonly sequencers: string[];
  readonly ok: boolean;
}

export function checkReplyStyle(text: string): ReplyStyle {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
  const ownSentences: string[] = [];
  for (const sentence of sentences) {
    if (OWN_DOING_PATTERNS.some((pattern) => pattern.test(sentence))) ownSentences.push(sentence);
  }
  const sequencers: string[] = [];
  for (const { label, re } of SEQUENCER_PATTERNS) {
    re.lastIndex = 0;
    for (const _ of text.match(re) ?? []) sequencers.push(label);
  }
  return { ownDoingsMentions: ownSentences.length, ownSentences, sequencers, ok: ownSentences.length <= 1 && sequencers.length === 0 };
}

function styleScore(style: ReplyStyle): number {
  return style.ownDoingsMentions * 10 + style.sequencers.length;
}

export async function draftReply(
  llm: LlamaClient | null,
  original: Letter,
  options: {
    readonly maxTokens: number;
    readonly nowIso: () => string;
    readonly facts?: readonly string[];
    readonly onPrompt?: (messages: readonly ChatMessage[]) => void;
  },
): Promise<DraftResult> {
  const bodyChars = Math.min(original.body.length, LETTER_BODY_LIMIT);
  const truncated = original.body.length > LETTER_BODY_LIMIT;
  const base = { bodyChars, truncated };
  if (!llm) {
    return { ok: false, text: "", calls: [], degraded: true, error: "no model", ...base, unverifiable: [], softClaims: { count: 0, verbs: [] }, ownDoingsMentions: 0, sequencers: [], styleRetried: 0 };
  }

  const calls: CallRecord[] = [];
  const picked = pickFactsForLetter(options.facts ?? [], original.body);
  const candidates: Array<{ text: string; style: ReplyStyle }> = [];
  let feedback: string | undefined;
  let attempts = 0;

  while (attempts < 5) {
    attempts += 1;
    const messages = composeWriteMessages(original, attempts === 1 ? picked : []);
    if (feedback) messages.push({ role: "user", content: feedback });
    options.onPrompt?.(messages);

    let result;
    try {
      result = await llm.chat(messages, options.maxTokens);
    } catch (error) {
      calls.push({
        at: options.nowIso(),
        purpose: "write-letter",
        ok: false,
        degraded: error instanceof LlmUnavailable,
        promptTokens: 0,
        completionTokens: 0,
        latencyMs: 0,
        error: (error as Error).message,
      });
      if (error instanceof LlmUnavailable) {
        return { ok: false, text: "", calls, degraded: true, error: error.message, ...base, unverifiable: [], softClaims: { count: 0, verbs: [] }, ownDoingsMentions: 0, sequencers: [], styleRetried: attempts - 1 };
      }
      feedback = "That did not come through. Write the letter again, plain prose.";
      continue;
    }

    const flagged = [...new Set([...findBannedIn([result.text]), ...findNotificationIn([result.text])])];
    calls.push({
      at: options.nowIso(),
      purpose: "write-letter",
      ok: true,
      degraded: false,
      promptTokens: result.usage?.promptTokens ?? 0,
      completionTokens: result.usage?.completionTokens ?? 0,
      latencyMs: result.latencyMs,
      ...(flagged.length > 0 ? { banned: flagged } : {}),
    });

    const text = result.text.trim();
    if (text.length === 0) {
      feedback = "The page came back blank. Write the letter, plain prose.";
      continue;
    }
    if (flagged.length > 0) {
      feedback = "That used words that do not belong in a letter. Write it again, plain prose.";
      continue;
    }

    const style = checkReplyStyle(text);
    const claims = scanClaims(text);
    candidates.push({ text, style });
    if (style.ok) {
      return {
        ok: true,
        text,
        calls,
        degraded: false,
        ...base,
        unverifiable: claims.unverifiable,
        softClaims: claims.soft,
        ownDoingsMentions: style.ownDoingsMentions,
        sequencers: style.sequencers,
        styleRetried: attempts - 1,
      };
    }
    feedback = [
      style.ownDoingsMentions > 1
        ? `you mentioned ${style.ownDoingsMentions} things you did (${style.ownSentences.map((s) => `"${s}"`).join("; ")}); mention at most one`
        : null,
      style.sequencers.length > 0
        ? `you used ${style.sequencers.map((word) => `"${word}"`).join(" and ")}; do not sequence your day`
        : null,
      "Write the letter again, plain prose, and do not tell her what you have been doing.",
    ]
      .filter((part): part is string => part !== null)
      .join(". ");
  }

  const best = candidates.sort((left, right) => styleScore(left.style) - styleScore(right.style))[0];
  if (best) {
    return {
      ok: true,
      text: best.text,
      calls,
      degraded: false,
      ...base,
      unverifiable: scanClaims(best.text).unverifiable,
      softClaims: scanClaims(best.text).soft,
      ownDoingsMentions: best.style.ownDoingsMentions,
      sequencers: best.style.sequencers,
      styleRetried: attempts - 1,
    };
  }
  return {
    ok: false,
    text: "",
    calls,
    degraded: false,
    error: "no usable reply",
    softClaims: { count: 0, verbs: [] },
    ...base,
    unverifiable: [],
    ownDoingsMentions: 0,
    sequencers: [],
    styleRetried: attempts - 1,
  };
}
export interface MailboxSnapshot {
  readonly letters: readonly Letter[];
  readonly nextId: number;
  readonly checkedDay: number | null;
}

export interface CourierState {
  readonly nextDelivery: number;
  readonly nextPickup: number;
}

export function startCourier(now: number): CourierState {
  return {
    nextDelivery: nextDeliveryAfter(now - 1),
    nextPickup: nextPickupAfter(now - 1),
  };
}

export function courierTick(
  mailbox: Mailbox,
  state: CourierState,
  now: number,
): { state: CourierState; delivered: Letter[]; collected: Letter[] } {
  let nextDelivery = state.nextDelivery;
  let nextPickup = state.nextPickup;
  const delivered: Letter[] = [];
  const collected: Letter[] = [];
  let guard = 0;
  // while, not if: a missed tick can cross two slots; guard caps the catch-up.
  while (now >= nextDelivery && guard < 8) {
    delivered.push(...mailbox.deliver(nextDelivery));
    nextDelivery = nextDeliveryAfter(nextDelivery);
    guard += 1;
  }
  while (now >= nextPickup && guard < 8) {
    collected.push(...mailbox.collect(nextPickup));
    nextPickup = nextPickupAfter(nextPickup);
    guard += 1;
  }
  return { state: { nextDelivery, nextPickup }, delivered, collected };
}

export interface LetterView {
  readonly id: string;
  readonly direction: "in" | "out";
  readonly from: string;
  readonly body: string;
  readonly day: number;
  readonly weekday: string;
  readonly dateLabel: string;
  readonly time: string;
  readonly cameAt: number | null;
  readonly readAt: number | null;
  readonly repliedAt: number | null;
  readonly leftAt: number | null;
}

export interface LettersView {
  readonly now: { readonly at: number; readonly day: number; readonly weekday: string; readonly time: string };
  readonly nextDelivery: { readonly at: number; readonly day: number; readonly weekday: string; readonly time: string; readonly label: string };
  readonly letters: readonly LetterView[];
}

function stampOf(absolute: number): { day: number; weekday: string; time: string } {
  const { dayIndex } = splitMinutes(absolute);
  return { day: dayIndex, weekday: weekdayNameOfDay(dayIndex), time: clockLabel(absolute) };
}

export function lettersView(mailbox: Mailbox, now: number, nextDelivery: number): LettersView {
  const letters = [...mailbox.all]
    .sort((left, right) => left.writtenAt - right.writtenAt)
    .map((letter): LetterView => {
      const cameAt = letter.deliveredAt;
      const stamp = stampOf(cameAt ?? letter.writtenAt);
      return {
        id: letter.id,
        direction: letter.direction,
        from: letter.from,
        body: letter.body,
        day: stamp.day,
        dateLabel: dateLabelOfDay(stamp.day),
        weekday: stamp.weekday,
        time: stamp.time,
        cameAt,
        readAt: letter.readAt,
        repliedAt: letter.repliedAt,
        leftAt: letter.direction === "out" ? letter.pickedUpAt : null,
      };
    });
  const deliveryStamp = stampOf(nextDelivery);
  return {
    now: { at: now, ...stampOf(now) },
    nextDelivery: {
      at: nextDelivery,
      ...deliveryStamp,
      label: `${deliveryStamp.weekday}, ${deliveryStamp.time}`,
    },
    letters,
  };
}

export interface LetterRecord {
  readonly id: string;
  readonly direction: "in" | "out";
  readonly from: string;
  readonly body: string;
  readonly bodyChars: number;
  readonly unverifiable: readonly UnverifiableAction[];
  readonly softClaims: { readonly count: number; readonly verbs: readonly string[] };
  readonly ownDoingsMentions: number;
  readonly sequencers: readonly string[];
  readonly styleRetried: number;
  readonly day: number;
  readonly weekday: string;
  readonly time: string;
  readonly writtenAt: number;
  readonly deliveredAt: number | null;
  readonly pickedUpAt: number | null;
  readonly readAt: number | null;
  readonly repliedAt: number | null;
  readonly scheduledPickup: number | null;
}

export function letterRecords(mailbox: Mailbox): LetterRecord[] {
  return [...mailbox.all]
    .sort((left, right) => left.writtenAt - right.writtenAt)
    .map((letter) => {
      const anchor = letter.deliveredAt ?? letter.writtenAt;
      const { dayIndex } = splitMinutes(anchor);
      return {
        id: letter.id,
        direction: letter.direction,
        from: letter.from,
        body: letter.body,
        bodyChars: letter.body.length,
        unverifiable: letter.unverifiable ?? [],
    softClaims: letter.softClaims ?? { count: 0, verbs: [] },
        ownDoingsMentions: letter.ownDoingsMentions ?? 0,
        sequencers: letter.sequencers ?? [],
        styleRetried: letter.styleRetried ?? 0,
        day: dayIndex,
        weekday: weekdayNameOfDay(dayIndex),
        time: clockLabel(anchor),
        writtenAt: letter.writtenAt,
        deliveredAt: letter.deliveredAt,
        pickedUpAt: letter.pickedUpAt,
        readAt: letter.readAt,
        repliedAt: letter.repliedAt,
        scheduledPickup: mailbox.pickupOf(letter),
      };
    });
}

export type LetterPostResult =
  | { readonly ok: true; readonly letter: LetterRecord; readonly view: LettersView }
  | { readonly ok: false; readonly status: number; readonly reason: string };

export function receiveLetter(
  mailbox: Mailbox,
  payload: unknown,
  now: number,
  nextDelivery: number,
): LetterPostResult {
  const parsed = parseLetterPayload(payload);
  if (!parsed.ok) return { ok: false, status: 400, reason: parsed.reason };
  const queued = mailbox.queue(parsed.value.from, parsed.value.body, now);
  const record = letterRecords(mailbox).find((letter) => letter.id === queued.id);
  if (!record) return { ok: false, status: 500, reason: "letter was queued but not recorded" };
  return { ok: true, letter: record, view: lettersView(mailbox, now, nextDelivery) };
}

export interface LetterPayload {
  readonly from: string;
  readonly body: string;
}

export const DEFAULT_LETTER_FROM = "Master";
export const MAX_LETTER_BODY = 4000;

export function parseLetterPayload(payload: unknown): { ok: true; value: LetterPayload } | { ok: false; reason: string } {
  if (typeof payload !== "object" || payload === null) return { ok: false, reason: "body must be a JSON object" };
  const record = payload as Record<string, unknown>;
  const body = typeof record.body === "string" ? record.body.trim() : "";
  if (body.length === 0) return { ok: false, reason: "body must be a non-empty string" };
  if (body.length > MAX_LETTER_BODY) return { ok: false, reason: `body must be at most ${MAX_LETTER_BODY} characters` };
  const fromRaw = typeof record.from === "string" ? record.from.trim() : "";
  const from = fromRaw.length > 0 ? fromRaw : DEFAULT_LETTER_FROM;
  if (from.length > 60) return { ok: false, reason: "from must be at most 60 characters" };
  return { ok: true, value: { from, body } };
}
