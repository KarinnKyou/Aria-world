
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const TV_DIR = "var/tv";
export const SERIAL_DIR = "var/tv/serial";
export const FILTERED_FILE = "var/tv/filtered.json";

export type SlotId = "morning" | "noon" | "evening";

export interface TvSlot {
  readonly id: SlotId;
  readonly at: number;
  readonly name: string;
  readonly title: string;
}

export const TV_SLOTS: readonly TvSlot[] = [
  { id: "morning", at: 7 * 60, name: "the morning broadcast", title: "weather and the day's work" },
  { id: "noon", at: 12 * 60, name: "the noon broadcast", title: "the world outside" },
  { id: "evening", at: 19 * 60, name: "the evening broadcast", title: "the story" },
];

export function currentSlot(minuteOfDay: number): TvSlot | null {
  let found: TvSlot | null = null;
  for (const slot of TV_SLOTS) {
    if (minuteOfDay >= slot.at) found = slot;
  }
  return found;
}

export interface TvEntry {
  readonly text: string;
  readonly source: string;
}

export interface TvDay {
  readonly date: string;
  readonly generatedAt: string;
  readonly slots: Partial<Record<SlotId, TvEntry>>;
}

export const TV_FACT_LIMIT = 220;
export const TV_PROMPT_LIMIT = 400;

export function clip(text: string, limit: number): string {
  const clean = text.trim().replace(/\s+/g, " ");
  return clean.length <= limit ? clean : `${clean.slice(0, limit - 1).trimEnd()}…`;
}


const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

export function numberWord(value: number): string {
  const n = Math.round(Math.abs(value));
  if (n < 20) return ONES[n]!;
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return ones === 0 ? TENS[tens]! : `${TENS[tens]}-${ONES[ones]}`;
}

export function clockWords(minuteOfDay: number): string {
  const total = Math.round(minuteOfDay) % 1440;
  const hour24 = Math.floor(total / 60);
  const minute = total % 60;
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const suffix = hour24 < 12 ? "in the morning" : "in the evening";
  if (minute === 0) return `${numberWord(hour12)} o'clock ${suffix}`;
  if (minute === 30) return `half past ${numberWord(hour12)} ${suffix}`;
  return `${numberWord(minute)} past ${numberWord(hour12)} ${suffix}`;
}

export interface WeatherReading {
  readonly sky: string;
  readonly minC: number;
  readonly maxC: number;
  readonly sunrise: number;
  readonly sunset: number;
}

export function formatWeather(reading: WeatherReading | null): string {
  if (!reading) return "there is no signal today";
  const sky = reading.sky.trim().toLowerCase();
  return [
    `${sky}, ${numberWord(reading.minC)} to ${numberWord(reading.maxC)} degrees`,
    `sunrise at ${clockWords(reading.sunrise)}`,
    `sunset at ${clockWords(reading.sunset)}`,
  ].join(", ");
}


export const NEWS_BAD: readonly string[] = [
  "war", "wars", "battle", "battles", "siege", "invasion", "invaded", "army", "troops", "soldiers",
  "killed", "kill", "killing", "kills", "dead", "death", "deaths", "died", "dies", "murder", "murdered",
  "assassinated", "assassination", "executed", "execution", "wounded", "casualties", "massacre",
  "genocide", "terrorism", "terrorist", "attack", "attacks", "bombing", "bombed", "bomb", "shooting",
  "shot", "hijack", "hijacked", "crash", "crashed", "disaster", "earthquake", "tsunami", "flood",
  "floods", "famine", "plague", "epidemic", "pandemic", "fire", "fires", "explosion", "accident",
  "collapse", "collapsed", "sank", "sinking", "sunk", "riot", "riots", "protest", "coup", "hostage",
  "refugee", "refugees", "fled", "victims", "tragedy", "tragic", "fatal", "injury", "injured",
];

export const NEWS_GOOD: readonly string[] = [
  "discovered", "discovery", "invented", "invention", "patented", "published", "composed", "composition",
  "premiere", "premiered", "painted", "painting", "sculpture", "novel", "poem", "symphony", "opera",
  "museum", "observatory", "telescope", "comet", "eclipse", "planet", "planets", "star", "stars",
  "moon", "orbit", "astronomy", "astronomer", "species", "fossil", "expedition", "botany", "physics",
  "chemistry", "mathematics", "theory", "experiment", "laboratory", "science", "scientific",
  "art", "artist", "music", "musician", "theatre", "theater", "architecture", "photography", "ballet",
];

export interface NewsItem {
  readonly year: number;
  readonly text: string;
  readonly title?: string;
}

export interface NewsFilterResult {
  readonly kept: NewsItem[];
  readonly dropped: Array<NewsItem & { hits: string[] }>;
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[a-z']+/g) ?? [];
}

export function filterNews(items: readonly NewsItem[]): NewsFilterResult {
  const kept: NewsItem[] = [];
  const dropped: Array<NewsItem & { hits: string[] }> = [];
  const bad = new Set(NEWS_BAD);
  for (const item of items) {
    const hits = [...new Set(wordsOf(`${item.title ?? ""} ${item.text}`).filter((word) => bad.has(word)))];
    if (hits.length > 0) {
      dropped.push({ ...item, hits });
      continue;
    }
    kept.push(item);
  }
  return { kept, dropped };
}

export function rankNews(items: readonly NewsItem[]): NewsItem[] {
  const good = new Set(NEWS_GOOD);
  const score = (item: NewsItem): number =>
    new Set(wordsOf(`${item.title ?? ""} ${item.text}`).filter((word) => good.has(word))).size;
  return [...items].sort((left, right) => score(right) - score(left) || right.year - left.year);
}

export function formatNews(item: NewsItem | null): string {
  if (!item) return "there is no signal today";
  const text = item.text.trim().replace(/\s+/g, " ");
  return `in ${item.year}, ${text}`;
}


export const SERIAL_MIN_CHARS = 200;
export const SERIAL_MAX_CHARS = 300;

export function serialSeed(date: string): number {
  let hash = 2166136261;
  for (const char of date) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash % 100000;
}

export interface SerialEpisode {
  readonly date: string;
  readonly episode: number;
  readonly title: string;
  readonly body: string;
  readonly seed: number;
  readonly previous: string;
}

export interface SerialPrompt {
  readonly system: string;
  readonly user: string;
}

export function composeSerialMessages(
  episode: number,
  previous: SerialEpisode | null,
): SerialPrompt {
  const system =
    "You write a gentle serial story for a small evening broadcast. " +
    "The same handful of people every night: a woman who keeps a garden, a neighbour who walks the road with a cart, " +
    "a boy who is learning a trade. Warm, concrete, unhurried. Nothing violent, nothing sad, no disasters. " +
    `Write exactly three sentences, ${SERIAL_MIN_CHARS} to ${SERIAL_MAX_CHARS} characters in total (count them). ` +
    "Plain prose, no headings, no lists, no title line, no quotation marks around the whole thing. " +
    "Never mention clock times, or the way a day is arranged. " +
    "Answer with the episode text only.";
  const user = previous
    ? [
        `Last night's episode was called "${previous.title}":`,
        "",
        clip(previous.body, 400),
        "",
        `Tonight is episode ${episode}. Carry on from where that left off, with the same people.`,
      ].join("\n")
    : [
        `Tonight is episode ${episode}, the first one.`,
        "Begin with the woman in the garden at the end of the day, and let someone come up the road.",
      ].join("\n");
  return { system, user };
}


// The Chinese entries are data, not comments: the ban list is deliberately bilingual.
const FORBIDDEN_BUILTIN: readonly string[] = [
  "china", "中国", "prc", "people's republic of china", "mainland china", "中华人民共和国",
];

export interface ForbiddenNames {
  readonly names?: readonly string[];
}

const COORDINATE_PATTERN = /\b-?\d{1,3}\.\d{2,}\s*(?:[,°/]\s*-?\d{1,3}\.\d{2,})?/;
const LATLON_WORDS = /\b(latitude|longitude|lat|lon|coords?|coordinates?)\b/i;

export function findForbiddenNames(text: string, forbidden: ForbiddenNames = {}): string[] {
  const hits: string[] = [];
  const lower = text.toLowerCase();
  for (const builtin of FORBIDDEN_BUILTIN) {
    if (lower.includes(builtin)) hits.push(builtin);
  }
  for (const name of forbidden.names ?? []) {
    const trimmed = name.trim();
    if (trimmed.length >= 2 && lower.includes(trimmed.toLowerCase())) hits.push(trimmed);
  }
  if (COORDINATE_PATTERN.test(text)) hits.push("coordinates");
  if (LATLON_WORDS.test(text)) hits.push("lat/lon");
  return [...new Set(hits)];
}

export function assertBroadcastClean(day: TvDay, forbidden: ForbiddenNames = {}): string[] {
  const problems: string[] = [];
  for (const slot of TV_SLOTS) {
    const entry = day.slots[slot.id];
    if (!entry || entry.text.length === 0) continue;
    const hits = findForbiddenNames(entry.text, forbidden);
    if (hits.length > 0) problems.push(`${slot.id}: ${hits.join(", ")}`);
  }
  return problems;
}


export function todayDate(now: Date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const stamp = Date.UTC(year!, (month ?? 1) - 1, day ?? 1) + days * 86_400_000;
  const next = new Date(stamp);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

export function loadTvDay(dir: string, date: string): TvDay | null {
  const file = join(dir, `${date}.json`);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as TvDay;
    if (!parsed || typeof parsed !== "object" || parsed.date !== date) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function entryFor(day: TvDay | null, slot: TvSlot): TvEntry | null {
  if (!day) return null;
  const entry = day.slots[slot.id];
  return entry && entry.text.trim().length > 0 ? entry : null;
}

export function broadcastFact(slot: TvSlot, entry: TvEntry | null): string {
  if (!entry) return `${slot.name} had nothing on`;
  return `${slot.name} said: ${clip(entry.text, TV_FACT_LIMIT)}`;
}

export function broadcastPromptLine(slot: TvSlot, entry: TvEntry | null): string {
  if (!entry) return `${slot.name} had nothing on.`;
  return `${slot.name} said: ${clip(entry.text, TV_PROMPT_LIMIT)}`;
}
