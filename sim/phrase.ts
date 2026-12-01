// One template layer only, no middot field chains; assertions pin ^[A-Z].+\.$ and no names.
export interface ActivityPhrase {
  readonly verb: string;
  readonly target: string;
  readonly phrase: string;
}

export const ACTIVITY_PHRASES: readonly ActivityPhrase[] = [
  { verb: "SLEEP", target: "bed", phrase: "asleep in bed" },
  { verb: "BATHE", target: "bathtub", phrase: "bathing in the bathtub" },
  { verb: "COOK", target: "stove", phrase: "cooking at the stove" },
  { verb: "EAT", target: "low-table", phrase: "eating at the low table" },
  { verb: "WASH UP", target: "sink", phrase: "washing up at the sink" },
  { verb: "SIT", target: "sofa", phrase: "sitting on the sofa" },
  { verb: "WATCH", target: "tv", phrase: "watching television" },
  { verb: "FISH", target: "pond", phrase: "fishing at the pond" },
  { verb: "TEND", target: "garden", phrase: "tending the garden" },
  { verb: "LOOK OUT", target: "window", phrase: "looking out of the window" },
  { verb: "STROLL", target: "pond", phrase: "walking down to the pond" },
  { verb: "CHECK MAIL", target: "mailbox", phrase: "looking in the mailbox" },
  { verb: "READ MAIL", target: "sofa", phrase: "reading a letter on the sofa" },
  { verb: "WRITE LETTER", target: "desk", phrase: "writing a letter at the desk" },
  { verb: "PASS", target: "door:out", phrase: "going out" },
  { verb: "PASS", target: "door:in", phrase: "coming in" },
];

export const PLACES: Readonly<Record<string, string>> = {
  bed: "the bedroom",
  desk: "the bedroom",
  bathtub: "the bathroom",
  stove: "the kitchen",
  sink: "the kitchen",
  "low-table": "the living room",
  sofa: "the living room",
  tv: "the living room",
  garden: "the garden",
  pond: "the pond",
  window: "the window",
  mailbox: "the mailbox",
  door: "the door",
};

export const LIVE_TEMPLATE = "{phrase}.";

function phraseForActivity(verb: string, target: string): string | null {
  const entry = ACTIVITY_PHRASES.find((item) => item.verb === verb && item.target === target);
  return entry ? entry.phrase : null;
}

export interface LiveInput {
  readonly goingTo?: string | null;
  readonly verb?: string | null;
  readonly target?: string | null;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function liveSentence(input: LiveInput): string | null {
  if (input.goingTo) {
    const place = PLACES[input.goingTo];
    return place ? LIVE_TEMPLATE.replace("{phrase}", capitalise(`going to ${place}`)) : null;
  }
  if (input.verb && input.target) {
    const phrase = phraseForActivity(input.verb, input.target);
    return phrase ? LIVE_TEMPLATE.replace("{phrase}", capitalise(phrase)) : null;
  }
  return null;
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function todaySentence(date: Date, weather: string): string {
  const weekday = WEEKDAYS[(date.getDay() + 6) % 7]!;
  const day = date.getDate();
  const month = MONTHS[date.getMonth()]!;
  return `${weekday}, ${day} ${month}. ${weather}.`;
}

export interface SentenceIssues {
  readonly ok: boolean;
  readonly issues: string[];
}

export function inspectSentence(sentence: string): SentenceIssues {
  const issues: string[] = [];
  if (!/^[A-Z].+\.$/.test(sentence)) issues.push("must match ^[A-Z].+\\.$");
  if (sentence.includes("·")) issues.push("must not contain a middot");
  if (sentence.includes("|")) issues.push("must not contain a pipe");
  if (/ {2,}/.test(sentence)) issues.push("must not contain double spaces");
  if (/aria/i.test(sentence)) issues.push("the name must not appear in the live sentence");
  return { ok: issues.length === 0, issues };
}

export function pastPhrase(verb: string, target: string): string | null {
  const table: Record<string, string> = {
    "SLEEP|bed": "slept in bed",
    "BATHE|bathtub": "bathed in the bathtub",
    "COOK|stove": "cooked at the stove",
    "EAT|low-table": "ate at the low table",
    "WASH UP|sink": "washed up at the sink",
    "SIT|sofa": "sat on the sofa",
    "WATCH|tv": "watched television",
    "FISH|pond": "fished at the pond",
    "TEND|garden": "tended the garden",
    "LOOK OUT|window": "looked out of the window",
    "STROLL|pond": "walked down to the pond",
    "CHECK MAIL|mailbox": "checked the mailbox",
    "READ MAIL|sofa": "read a letter",
    "WRITE LETTER|desk": "wrote a letter and left it in the mailbox",
    "PASS|door": "came in",
  };
  return table[`${verb}|${target}`] ?? null;
}

export function allLiveSentences(): string[] {
  const out: string[] = [];
  for (const entry of ACTIVITY_PHRASES) {
    const sentence = liveSentence({ verb: entry.verb, target: entry.target });
    if (sentence) out.push(sentence);
  }
  for (const id of Object.keys(PLACES)) {
    const sentence = liveSentence({ goingTo: id });
    if (sentence) out.push(sentence);
  }
  return out;
}

const STOPPED_BASE: Record<string, string> = {
  "CHECK MAIL": "started towards the mailbox",
  "READ MAIL": "sat down with the letter",
  "WRITE LETTER": "sat down to write",
};

export function stoppedPhrase(verb: string, target: string): string {
  return STOPPED_BASE[verb] ?? pastPhrase(verb, target) ?? verb.toLowerCase();
}

export function journalSentence(verb: string, target: string, facts: readonly string[]): string {
  if (verb === "WOKE UP") return "woke up";
  if (verb === "WENT TO SLEEP") return "went to sleep";
  const base = pastPhrase(verb, target) ?? verb.toLowerCase();
  const narrative = facts.filter((fact) => !/\d+\s*(→|->)\s*\d+/.test(fact));
  if (narrative.includes("nothing was written")) return "sat at the low table but wrote nothing";
  const result = narrative.find((fact) => /^caught\b/.test(fact));
  const stop = narrative.find((fact) => /^(stopped early|woke up|the day ended)/.test(fact));
  // Mail results attach only to the three mail verbs; other facts already stand alone.
  const companion = narrative.find(
    (fact) =>
      /^(from .+|nothing there|nothing was on|picked up \d+ letters?|the (?:morning|noon|evening) broadcast (?:said: .+|had nothing on))$/.test(
        fact,
      ),
  );
  if (result) return `${base} and ${result}`;
  if (stop) return `${STOPPED_BASE[verb] ?? base}, ${stop}`;
  if (companion) return companion.startsWith("from ") ? `${base} ${companion}` : `${base}, ${companion}`;
  return base;
}
