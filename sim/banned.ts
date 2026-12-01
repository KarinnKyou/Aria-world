
const RULES: ReadonlyArray<{ word: string; pattern: string }> = [
  {
    word: "window",
    pattern:
      "(?:the |this )?window (?:ends|ending|closes|closing|is (?:nearly )?over)" +
      "|(?:before|after|until|within|past) the window" +
      "|as the window",
  },
  {
    word: "plan",
    pattern: "as planned|as plan|per the plan|according to the plan|the plan (?:is|says)",
  },
  { word: "schedule", pattern: "schedules?|scheduled|scheduling" },
  { word: "skeleton", pattern: "skeletons?" },
  { word: "tick", pattern: "ticks?" },
  { word: "simulation", pattern: "simulations?" },
  { word: "simulate", pattern: "simulates?|simulated|simulating" },
  { word: "model", pattern: "models?" },
  { word: "agent", pattern: "agents?" },
  { word: "prompt", pattern: "prompts?" },
  { word: "ai", pattern: "ai|ais" },
];

export const BANNED_WORDS: readonly string[] = RULES.map((rule) => rule.word);

const PATTERNS: ReadonlyArray<{ word: string; re: RegExp }> = RULES.map((rule) => ({
  word: rule.word,
  re: new RegExp(`\\b(?:${rule.pattern})\\b`, "i"),
}));

export function findBanned(text: string): string[] {
  const hits: string[] = [];
  for (const pattern of PATTERNS) {
    if (pattern.re.test(text)) hits.push(pattern.word);
  }
  return hits;
}

export function findBannedIn(texts: readonly string[]): string[] {
  const hits = new Set<string>();
  for (const text of texts) {
    for (const hit of findBanned(text)) hits.add(hit);
  }
  return [...hits];
}

const NOTIFICATION_PATTERNS: ReadonlyArray<{ word: string; re: RegExp }> = [
  { word: "you have mail", re: /\byou have mail\b/i },
  { word: "new letter", re: /\bnew letters?\b/i },
  { word: "unread", re: /\bunread\b/i },
];

export function findNotification(text: string): string[] {
  return NOTIFICATION_PATTERNS.filter((pattern) => pattern.re.test(text)).map((pattern) => pattern.word);
}

export function findNotificationIn(texts: readonly string[]): string[] {
  const hits = new Set<string>();
  for (const text of texts) {
    for (const hit of findNotification(text)) hits.add(hit);
  }
  return [...hits];
}
